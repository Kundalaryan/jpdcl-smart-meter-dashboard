'use strict';

const tariff = require('../public/tariff');
const { round2 } = tariff;

function parseReadingRow(rowHtml) {
  const cells = [];
  const cellRe = /<td[^>]*>([\s\S]*?)<\/td>/gi;
  let cellMatch;
  while ((cellMatch = cellRe.exec(rowHtml)) !== null) {
    cells.push(stripTags(cellMatch[1]).trim());
  }
  if (cells.length < 7) return null;

  const date = cells[0];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;

  const importKwh = Number.parseFloat(cells[1]);
  const exportKwh = Number.parseFloat(cells[2]);
  const netImportKwh = Number.parseFloat(cells[3]);
  const importKvah = Number.parseFloat(cells[4]);
  const exportKvah = Number.parseFloat(cells[5]);
  const netImportKvah = Number.parseFloat(cells[6]);

  if (!Number.isFinite(importKwh) || !Number.isFinite(importKvah)) return null;

  return {
    date,
    importKwh,
    exportKwh: Number.isFinite(exportKwh) ? exportKwh : 0,
    netImportKwh: Number.isFinite(netImportKwh) ? netImportKwh : importKwh,
    importKvah,
    exportKvah: Number.isFinite(exportKvah) ? exportKvah : 0,
    netImportKvah: Number.isFinite(netImportKvah) ? netImportKvah : importKvah,
  };
}

/**
 * Parses consumer metadata and cumulative daily readings from JPDCL's
 * `_getConsumerDetails.php` HTML fragment.
 */
function parseConsumerHtml(html) {
  if (typeof html !== 'string' || !html.includes('readtable1')) {
    throw new Error('Unexpected response from JPDCL portal (missing readings table).');
  }

  const [metaHtml = '', tableHtml = html] = html.split('||||');

  const extractMeta = (label) => {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(
      `<div[^>]*class="col[^"]*"[^>]*>\\s*${escaped}\\s*</div>\\s*<div[^>]*class="col[^"]*"[^>]*>([\\s\\S]*?)</div>`,
      'i'
    );
    const match = metaHtml.match(re);
    return match ? stripTags(match[1]).trim() : '';
  };

  const meterInputMatch = metaHtml.match(/id=["']smartmetersno["'][^>]*value=["']([^"']*)["']/i);
  const netMeterMatch = metaHtml.match(/id=["']flag_nm["'][^>]*>([^<]*)</i);

  const consumer = {
    consumerId: extractMeta('Consumer ID'),
    name: extractMeta('Name') || 'Domestic Consumer',
    smartMeterSno: meterInputMatch ? meterInputMatch[1].trim() : '',
    // Portal misspells "Installation" as "Inatallation".
    installationDate: extractMeta('Inatallation Date') || extractMeta('Installation Date'),
    netMeter: netMeterMatch ? netMeterMatch[1].trim() : extractMeta('Net Meter'),
  };

  const tbodyMatch = tableHtml.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i);
  const bodyContent = tbodyMatch ? tbodyMatch[1] : tableHtml;

  const readings = [];
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch;
  while ((rowMatch = rowRe.exec(bodyContent)) !== null) {
    const parsed = parseReadingRow(rowMatch[1]);
    if (parsed) readings.push(parsed);
  }

  if (readings.length === 0) {
    throw new Error('No meter reading rows found for this consumer code.');
  }

  // Sort chronologically ascending and deduplicate same-date rows (keep latest).
  const byDate = new Map();
  for (const r of readings) {
    byDate.set(r.date, r);
  }
  const sorted = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));

  return { consumer, readings: sorted };
}

function stripTags(str) {
  return str.replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&');
}

function addDaysUtc(isoDate, days) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function diffDaysUtc(fromIso, toIso) {
  const [y1, m1, d1] = fromIso.split('-').map(Number);
  const [y2, m2, d2] = toIso.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86400000);
}

/**
 * Converts cumulative @00:00 Hrs readings into daily usage intervals.
 * Usage for date D is reading(D+1) - reading(D).
 * Multi-day gaps between readings are distributed evenly across each calendar day
 * and flagged `estimated: true` so monthly totals remain accurate without fake spikes.
 */
function computeDailyUsage(readings) {
  if (!Array.isArray(readings) || readings.length < 2) {
    return [];
  }

  const daily = [];
  for (let i = 0; i < readings.length - 1; i++) {
    const curr = readings[i];
    const next = readings[i + 1];
    const spanDays = diffDaysUtc(curr.date, next.date);
    if (spanDays <= 0) continue;

    const rawDeltaKwh = next.importKwh - curr.importKwh;
    const rawDeltaKvah = next.importKvah - curr.importKvah;
    const reset = rawDeltaKwh < 0;
    const deltaKwh = reset ? 0 : rawDeltaKwh;
    const deltaKvah = rawDeltaKvah < 0 ? 0 : rawDeltaKvah;

    const perDayKwh = deltaKwh / spanDays;
    const perDayKvah = deltaKvah / spanDays;
    const estimated = spanDays > 1;

    for (let offset = 0; offset < spanDays; offset++) {
      const date = addDaysUtc(curr.date, offset);
      const kwh = round2(perDayKwh);
      const kvah = round2(perDayKvah);
      const powerFactor = kvah > 0 ? round2(Math.min(1, kwh / kvah)) : null;

      daily.push({
        date,
        kwh,
        kvah,
        powerFactor,
        startReadingKwh: offset === 0 ? curr.importKwh : null,
        endReadingKwh: offset === spanDays - 1 ? next.importKwh : null,
        estimated,
        gapDays: spanDays,
        gapTotalKwh: estimated ? round2(deltaKwh) : kwh,
        reset,
      });
    }
  }

  return daily;
}

module.exports = {
  parseConsumerHtml,
  computeDailyUsage,
  ...tariff,
};
