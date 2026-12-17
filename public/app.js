'use strict';

(() => {
  const els = {
    form: document.getElementById('controls-form'),
    code: document.getElementById('consumer-code'),
    loadBtn: document.getElementById('load-btn'),
    rangePreset: document.getElementById('range-preset'),
    customDates: document.getElementById('custom-dates'),
    dateFrom: document.getElementById('date-from'),
    dateTo: document.getElementById('date-to'),
    granularity: document.getElementById('granularity'),
    cycleMode: document.getElementById('cycle-mode'),
    tariffMode: document.getElementById('tariff-mode'),
    flatRateField: document.getElementById('flat-rate-field'),
    flatRate: document.getElementById('flat-rate'),
    loadKwField: document.getElementById('load-kw-field'),
    sanctionedKw: document.getElementById('sanctioned-kw'),
    dutyPct: document.getElementById('duty-pct'),
    status: document.getElementById('status-banner'),
    metaConsumer: document.getElementById('meta-consumer'),
    metaMeter: document.getElementById('meta-meter'),
    metaReading: document.getElementById('meta-reading'),
    kpiTotalKwh: document.getElementById('kpi-total-kwh'),
    kpiAvgKwh: document.getElementById('kpi-avg-kwh'),
    kpiTotalCost: document.getElementById('kpi-total-cost'),
    kpiAvgCost: document.getElementById('kpi-avg-cost'),
    kpiPeakVal: document.getElementById('kpi-peak-val'),
    kpiPeakDate: document.getElementById('kpi-peak-date'),
    kpiMonthCost: document.getElementById('kpi-month-cost'),
    kpiMonthSlab: document.getElementById('kpi-month-slab'),
    chartTitle: document.getElementById('chart-title'),
    chartSubtitle: document.getElementById('chart-subtitle'),
    badgeExact: document.querySelector('.badge-exact'),
    badgeEst: document.querySelector('.badge-est'),
    tariffNote: document.getElementById('tariff-note'),
    colPeriod: document.getElementById('col-period'),
    tbody: document.getElementById('breakdown-body'),
    canvas: document.getElementById('usage-chart'),
    slabPill: document.getElementById('slab-threshold-pill'),
    slabSummary: document.getElementById('slab-month-summary'),
    slabSeg1: document.getElementById('slab-seg-1'),
    slabSeg2: document.getElementById('slab-seg-2'),
    slabSeg3: document.getElementById('slab-seg-3'),
    slab1Label: document.getElementById('slab-1-label'),
    slab2Label: document.getElementById('slab-2-label'),
    slab3Label: document.getElementById('slab-3-label'),
    slab1Val: document.getElementById('slab-1-val'),
    slab2Val: document.getElementById('slab-2-val'),
    slab3Val: document.getElementById('slab-3-val'),
    pfPill: document.getElementById('pf-pill'),
    pfSummary: document.getElementById('pf-summary'),
    pfKwhVal: document.getElementById('pf-kwh-val'),
    pfKvahVal: document.getElementById('pf-kvah-val'),
    pfBillDiff: document.getElementById('pf-bill-diff'),
    insightsTitle: document.getElementById('insights-chart-title'),
    insightsSubtitle: document.getElementById('insights-chart-subtitle'),
    insightsCanvas: document.getElementById('insights-chart'),
    insightBtns: [...document.querySelectorAll('.seg-btn[data-insight-view]')],
  };

  let rawPayload = null;
  let chartInstance = null;
  let insightsChartInstance = null;
  let activeInsightView = 'yoy';

  const {
    daysInMonth,
    tariffRatesForMonth,
    slabEnergyCharge,
    slabBreakdown,
    computePricedDays,
  } = window.JpdclTariff;

  const inr = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  });

  function readSettings() {
    const mode = els.tariffMode.value;
    const isJpdcl = mode !== 'flat';
    const rebateMul = mode === 'jpdcl-prepaid' ? 0.98 : 1;
    const cycleMode = els.cycleMode.value;
    const flatRate = Math.max(0, Number.parseFloat(els.flatRate.value) || 0);
    const loadKw = Math.max(0, Number.parseFloat(els.sanctionedKw.value) || 0);
    const dutyPct = Math.max(0, Number.parseFloat(els.dutyPct.value) || 0);
    return {
      mode,
      isJpdcl,
      rebateMul,
      cycleMode,
      flatRate,
      loadKw,
      dutyPct,
      dutyMul: 1 + dutyPct / 100,
    };
  }

  function currentSlabLabel(monthUnits) {
    if (monthUnits <= 200) return 'Slab 1 (≤200 u)';
    if (monthUnits <= 400) return 'Slab 2 (201–400 u)';
    return 'Slab 3 (>400 u)';
  }

  function filterByRange(pricedDays) {
    if (pricedDays.length === 0) return [];
    const latestDay = pricedDays[pricedDays.length - 1];
    const latestDate = latestDay.date;
    const preset = els.rangePreset.value;

    if (preset === 'this-month') {
      return pricedDays.filter((d) => d.month === latestDay.month);
    }
    if (preset === 'last-month') {
      const [y, m] = latestDay.month.split('-').map(Number);
      const prevYm = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
      return pricedDays.filter((d) => d.month === prevYm);
    }

    let from = pricedDays[0].date;
    let to = latestDate;

    if (preset === '30' || preset === '90') {
      const n = Number(preset);
      const [y, m, d] = latestDate.split('-').map(Number);
      const start = new Date(Date.UTC(y, m - 1, d - (n - 1)));
      from = start.toISOString().slice(0, 10);
    } else if (preset === 'custom') {
      from = els.dateFrom.value || from;
      to = els.dateTo.value || to;
    }

    return pricedDays.filter((d) => d.date >= from && d.date <= to);
  }

  function groupMonthly(days) {
    const byMonth = new Map();
    for (const d of days) {
      let entry = byMonth.get(d.month);
      if (!entry) {
        entry = {
          date: d.month,
          kwh: 0,
          kvah: 0,
          energyCost: 0,
          totalCost: 0,
          daysCount: 0,
          estimatedDays: 0,
          estimated: false,
          powerFactor: null,
        };
        byMonth.set(d.month, entry);
      }
      entry.kwh += d.kwh;
      entry.kvah += d.kvah || 0;
      entry.energyCost += d.energyCost;
      entry.totalCost += d.totalCost;
      entry.daysCount += 1;
      if (d.estimated) {
        entry.estimatedDays += 1;
        entry.estimated = true;
      }
      entry.powerFactor = entry.kvah > 0 ? Math.min(1, entry.kwh / entry.kvah) : null;
    }
    return [...byMonth.values()];
  }

  function createDiagonalPattern(bgColor, stripeColor) {
    const pCanvas = document.createElement('canvas');
    pCanvas.width = 10;
    pCanvas.height = 10;
    const pCtx = pCanvas.getContext('2d');
    pCtx.fillStyle = bgColor;
    pCtx.fillRect(0, 0, 10, 10);
    pCtx.strokeStyle = stripeColor;
    pCtx.lineWidth = 2;
    pCtx.beginPath();
    pCtx.moveTo(-2, 10);
    pCtx.lineTo(10, -2);
    pCtx.moveTo(0, 12);
    pCtx.lineTo(12, 0);
    pCtx.stroke();
    return pCtx.createPattern(pCanvas, 'repeat');
  }

  function themeColors() {
    const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    return {
      exactBar: dark ? 'rgba(45, 212, 191, 0.85)' : 'rgba(15, 118, 110, 0.85)',
      exactBorder: dark ? '#2dd4bf' : '#0f766e',
      estPattern: createDiagonalPattern(
        dark ? 'rgba(245, 158, 11, 0.28)' : 'rgba(245, 158, 11, 0.3)',
        dark ? 'rgba(251, 191, 36, 0.85)' : 'rgba(180, 83, 9, 0.75)'
      ),
      estBorder: dark ? '#fbbf24' : '#b45309',
      costLine: dark ? '#fbbf24' : '#b45309',
      grid: dark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(100, 116, 139, 0.18)',
      text: dark ? '#e2e8f0' : '#1f2937',
    };
  }

  function renderChart(rows, isMonthly) {
    const colors = themeColors();
    const labels = rows.map((r) => r.date);
    const kwhData = rows.map((r) => Number(r.kwh.toFixed(2)));
    const costData = rows.map((r) => Number(r.totalCost.toFixed(2)));
    const barBg = rows.map((r) => (r.estimated ? colors.estPattern : colors.exactBar));
    const barBorder = rows.map((r) => (r.estimated ? colors.estBorder : colors.exactBorder));

    els.chartTitle.textContent = isMonthly
      ? 'Monthly Usage & Estimated Bill'
      : 'Daily Usage & Estimated Cost';
    els.chartSubtitle.textContent = isMonthly
      ? 'Bars show monthly kWh consumed; line shows estimated monthly bill in ₹'
      : 'Bars show daily kWh consumed (hatched = portal gap average); line shows estimated daily cost in ₹';
    els.badgeExact.textContent = isMonthly ? 'All exact readings' : 'Exact daily reading';
    els.badgeEst.textContent = isMonthly ? 'Includes gap-averaged days' : 'Gap-averaged estimate';

    if (chartInstance) {
      chartInstance.destroy();
    }

    if (typeof Chart !== 'function') {
      setStatus('Chart library failed to load from CDN. Check internet connection.', true);
      return;
    }

    chartInstance = new Chart(els.canvas, {
      data: {
        labels,
        datasets: [
          {
            type: 'bar',
            label: 'Usage (kWh)',
            data: kwhData,
            backgroundColor: barBg,
            borderColor: barBorder,
            borderWidth: 1.5,
            borderRadius: 4,
            yAxisID: 'y',
            order: 2,
          },
          {
            type: 'line',
            label: 'Est. Cost (₹)',
            data: costData,
            borderColor: colors.costLine,
            backgroundColor: colors.costLine,
            borderWidth: 2,
            pointRadius: rows.length > 60 ? 0 : 3,
            pointHoverRadius: 5,
            tension: 0.2,
            yAxisID: 'y1',
            order: 1,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false,
        },
        plugins: {
          legend: {
            labels: {
              color: colors.text,
              generateLabels: (chart) => {
                const items = Chart.defaults.plugins.legend.labels.generateLabels(chart);
                for (const item of items) {
                  if (item.datasetIndex === 0) {
                    item.fillStyle = colors.exactBar;
                    item.strokeStyle = colors.exactBorder;
                  } else if (item.datasetIndex === 1) {
                    item.fillStyle = colors.costLine;
                    item.strokeStyle = colors.costLine;
                  }
                }
                return items;
              },
            },
          },
          tooltip: {
            callbacks: {
              afterBody: (items) => {
                if (!items.length) return '';
                const row = rows[items[0].dataIndex];
                if (!row) return '';
                const lines = [];
                const effRate = row.kwh > 0 ? row.totalCost / row.kwh : 0;
                lines.push(`Effective rate: ${inr.format(effRate)}/kWh`);
                if (!isMonthly && row.powerFactor) {
                  lines.push(`Power factor: ${row.powerFactor.toFixed(2)}`);
                }
                if (isMonthly) {
                  lines.push(`Days covered: ${row.daysCount}${row.estimatedDays ? ` (${row.estimatedDays} gap-avg)` : ''}`);
                } else if (row.estimated) {
                  lines.push(`Gap average across ${row.gapDays} days (total ${row.gapTotalKwh} kWh)`);
                }
                return lines;
              },
              label: (ctx) => {
                const val = ctx.parsed.y;
                if (ctx.dataset.yAxisID === 'y1') {
                  return `${ctx.dataset.label}: ${inr.format(val)}`;
                }
                return `${ctx.dataset.label}: ${val.toFixed(2)} kWh`;
              },
            },
          },
        },
        scales: {
          x: {
            ticks: {
              color: colors.text,
              maxRotation: 45,
              autoSkip: true,
              maxTicksLimit: 16,
            },
            grid: { display: false },
          },
          y: {
            type: 'linear',
            position: 'left',
            beginAtZero: true,
            title: { display: true, text: 'Usage (kWh)', color: colors.text },
            ticks: { color: colors.text },
            grid: { color: colors.grid },
          },
          y1: {
            type: 'linear',
            position: 'right',
            beginAtZero: true,
            title: { display: true, text: 'Estimated Cost (₹)', color: colors.text },
            ticks: {
              color: colors.text,
              callback: (v) => `₹${v}`,
            },
            grid: { drawOnChartArea: false },
          },
        },
      },
    });
  }

  function renderKpis(filteredDaily, allPricedDaily, rows, settings) {
    const totalKwh = filteredDaily.reduce((s, d) => s + d.kwh, 0);
    const totalCost = filteredDaily.reduce((s, d) => s + d.totalCost, 0);
    const nDays = filteredDaily.length || 1;

    els.kpiTotalKwh.textContent = `${totalKwh.toFixed(1)} kWh`;
    els.kpiAvgKwh.textContent = `Avg ${(totalKwh / nDays).toFixed(2)} kWh/day across ${filteredDaily.length} days`;

    els.kpiTotalCost.textContent = inr.format(totalCost);
    const eff = totalKwh > 0 ? totalCost / totalKwh : 0;
    els.kpiAvgCost.textContent = `Avg ${inr.format(totalCost / nDays)}/day (${inr.format(eff)}/kWh)`;

    const peak = rows.reduce((best, r) => (!best || r.kwh > best.kwh ? r : best), null);
    if (peak) {
      els.kpiPeakVal.textContent = `${peak.kwh.toFixed(2)} kWh`;
      els.kpiPeakDate.textContent = `${peak.date} · ${inr.format(peak.totalCost)}${peak.estimated ? ' (avg)' : ''}`;
    } else {
      els.kpiPeakVal.textContent = '—';
      els.kpiPeakDate.textContent = 'No data in range';
    }

    const latestDay = allPricedDaily[allPricedDaily.length - 1];
    if (!latestDay) return;

    const ym = latestDay.month;
    const monthRows = allPricedDaily.filter((d) => d.month === ym);
    const mKwh = monthRows.reduce((s, d) => s + d.kwh, 0);
    const mCost = monthRows.reduce((s, d) => s + d.totalCost, 0);
    const totalMonthDays = daysInMonth(ym);
    const estMonthKwh = (mKwh / monthRows.length) * totalMonthDays;
    const { fixedPerKw } = tariffRatesForMonth(ym);
    const projEnergy = slabEnergyCharge(estMonthKwh, ym);
    const projBill = settings.isJpdcl
      ? (projEnergy * settings.rebateMul + (settings.loadKw * fixedPerKw * totalMonthDays) / 30) * settings.dutyMul
      : estMonthKwh * settings.flatRate * settings.dutyMul;

    els.kpiMonthCost.textContent = `${inr.format(mCost)} (${mKwh.toFixed(1)} u)`;
    els.kpiMonthSlab.textContent = settings.isJpdcl
      ? `${currentSlabLabel(mKwh)} · Proj: ${inr.format(projBill)}`
      : `Cycle ${ym} · Proj: ${inr.format(projBill)}`;
  }

  function renderSlabCard(allPricedDaily, settings) {
    const latestDay = allPricedDaily[allPricedDaily.length - 1];
    if (!latestDay) return;

    const ym = latestDay.month;
    const mKwh = allPricedDaily
      .filter((d) => d.month === ym)
      .reduce((s, d) => s + d.kwh, 0);
    const { r1, r2, r3 } = tariffRatesForMonth(ym);
    const breakdown = slabBreakdown(mKwh, ym);
    const scaleMax = Math.max(mKwh, 450);

    els.slab1Label.textContent = `Slab 1 (0–200 u @ ₹${r1.toFixed(2)})`;
    els.slab2Label.textContent = `Slab 2 (201–400 u @ ₹${r2.toFixed(2)})`;
    els.slab3Label.textContent = `Slab 3 (>400 u @ ₹${r3.toFixed(2)})`;

    els.slabSeg1.style.setProperty('--pct', `${((breakdown.slab1Units / scaleMax) * 100).toFixed(2)}%`);
    els.slabSeg2.style.setProperty('--pct', `${((breakdown.slab2Units / scaleMax) * 100).toFixed(2)}%`);
    els.slabSeg3.style.setProperty('--pct', `${((breakdown.slab3Units / scaleMax) * 100).toFixed(2)}%`);

    els.slab1Val.textContent = `${breakdown.slab1Units.toFixed(1)} u · ${inr.format(breakdown.slab1Cost)}`;
    els.slab2Val.textContent = `${breakdown.slab2Units.toFixed(1)} u · ${inr.format(breakdown.slab2Cost)}`;
    els.slab3Val.textContent = `${breakdown.slab3Units.toFixed(1)} u · ${inr.format(breakdown.slab3Cost)}`;

    if (!settings.isJpdcl) {
      els.slabPill.textContent = 'Flat rate active';
      els.slabSummary.textContent = `${ym}: ${mKwh.toFixed(1)} kWh billed at flat ₹${settings.flatRate.toFixed(2)}/u (reference JPDCL tiers shown below).`;
      return;
    }

    if (breakdown.currentTier === 1) {
      els.slabPill.textContent = 'Slab 1 active';
      els.slabSummary.textContent = `${ym}: ${mKwh.toFixed(1)} kWh used — ${breakdown.unitsToNext.toFixed(1)} u remaining before Slab 2 (₹${r2.toFixed(2)}/u).`;
    } else if (breakdown.currentTier === 2) {
      els.slabPill.textContent = 'Slab 2 active';
      els.slabSummary.textContent = `${ym}: ${mKwh.toFixed(1)} kWh used — ${breakdown.unitsToNext.toFixed(1)} u remaining before Slab 3 (₹${r3.toFixed(2)}/u).`;
    } else {
      els.slabPill.textContent = 'Slab 3 active';
      els.slabSummary.textContent = `${ym}: ${mKwh.toFixed(1)} kWh used — ${breakdown.slab3Units.toFixed(1)} u billed in top slab (₹${r3.toFixed(2)}/u).`;
    }
  }

  function renderPfCard(filteredDaily, settings) {
    const totalKwh = filteredDaily.reduce((s, d) => s + d.kwh, 0);
    const totalKvah = filteredDaily.reduce((s, d) => s + (d.kvah || 0), 0);
    const exactDays = filteredDaily.filter((d) => !d.estimated);
    const exactLowPf = exactDays.filter((d) => d.powerFactor !== null && d.powerFactor < 0.85).length;
    const pf = totalKvah > 0 ? Math.min(1, totalKwh / totalKvah) : null;

    els.pfKwhVal.textContent = `${totalKwh.toFixed(1)} kWh`;
    els.pfKvahVal.textContent = `${totalKvah.toFixed(1)} kVAH`;

    if (pf === null) {
      els.pfPill.textContent = 'PF —';
      els.pfSummary.textContent = 'No kVAH data in selected range.';
      els.pfBillDiff.textContent = '—';
      return;
    }

    els.pfPill.textContent = `Avg PF ${pf.toFixed(3)}`;
    els.pfSummary.textContent = exactDays.length > 0
      ? `${exactLowPf} of ${exactDays.length} exact days in range had PF < 0.85 (reactive standby/motor load).`
      : 'Showing gap-averaged interval power factor.';

    const kwhEnergy = filteredDaily.reduce((s, d) => s + d.energyCost, 0);
    let kvahEnergy = 0;
    if (settings.isJpdcl) {
      const byMonthKvah = new Map();
      for (const d of filteredDaily) {
        byMonthKvah.set(d.month, (byMonthKvah.get(d.month) || 0) + (d.kvah || 0));
      }
      for (const [ym, u] of byMonthKvah.entries()) {
        kvahEnergy += slabEnergyCharge(u, ym);
      }
    } else {
      kvahEnergy = totalKvah * settings.flatRate;
    }

    const diff = (kvahEnergy - kwhEnergy) * settings.rebateMul * settings.dutyMul;
    const pct = kwhEnergy > 0 ? ((kvahEnergy - kwhEnergy) / kwhEnergy) * 100 : 0;
    els.pfBillDiff.textContent = `+${inr.format(Math.max(0, diff))} (+${pct.toFixed(1)}%)`;
  }

  function buildYoyChartConfig(allPricedDaily, colors, palette) {
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const years = [...new Set(allPricedDaily.map((d) => d.month.slice(0, 4)))].sort();
    const map = new Map();

    for (const d of allPricedDaily) {
      const entry = map.get(d.month) || { kwh: 0, cost: 0 };
      entry.kwh += d.kwh;
      entry.cost += d.totalCost;
      map.set(d.month, entry);
    }

    els.insightsTitle.textContent = 'Year-over-Year Monthly Usage';
    els.insightsSubtitle.textContent = `Compare the same calendar month across ${years.join(', ')}`;

    return {
      type: 'bar',
      data: {
        labels: monthNames,
        datasets: years.map((yr, idx) => ({
          label: yr,
          data: monthNames.map((_, mIdx) => {
            const rec = map.get(`${yr}-${String(mIdx + 1).padStart(2, '0')}`);
            return rec ? Number(rec.kwh.toFixed(1)) : null;
          }),
          backgroundColor: palette[idx % palette.length],
          borderRadius: 4,
          _costs: monthNames.map((_, mIdx) => {
            const rec = map.get(`${yr}-${String(mIdx + 1).padStart(2, '0')}`);
            return rec ? rec.cost : null;
          }),
        })),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { labels: { color: colors.text } },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const val = ctx.parsed.y;
                if (val === null) return `${ctx.dataset.label}: No data`;
                return `${ctx.dataset.label}: ${val.toFixed(1)} kWh (${inr.format(ctx.dataset._costs[ctx.dataIndex])})`;
              },
            },
          },
        },
        scales: {
          x: { ticks: { color: colors.text }, grid: { display: false } },
          y: {
            beginAtZero: true,
            title: { display: true, text: 'Monthly kWh', color: colors.text },
            ticks: { color: colors.text },
            grid: { color: colors.grid },
          },
        },
      },
    };
  }

  function buildDowChartConfig(allPricedDaily, filteredDaily, colors) {
    const exactFiltered = filteredDaily.filter((d) => !d.estimated);
    const source = exactFiltered.length >= 28 ? exactFiltered : allPricedDaily.filter((d) => !d.estimated);
    const scopeLabel = exactFiltered.length >= 28 ? 'selected range' : 'all history';
    const dowLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const buckets = Array.from({ length: 7 }, () => ({ kwh: 0, cost: 0, n: 0 }));

    for (const d of source) {
      const idx = new Date(`${d.date}T00:00:00Z`).getUTCDay();
      buckets[idx].kwh += d.kwh;
      buckets[idx].cost += d.totalCost;
      buckets[idx].n += 1;
    }

    const wkndKwh = buckets[0].kwh + buckets[6].kwh;
    const wkndN = buckets[0].n + buckets[6].n;
    const wkdyKwh = buckets.slice(1, 6).reduce((s, b) => s + b.kwh, 0);
    const wkdyN = buckets.slice(1, 6).reduce((s, b) => s + b.n, 0);
    const wkndAvg = wkndN ? wkndKwh / wkndN : 0;
    const wkdyAvg = wkdyN ? wkdyKwh / wkdyN : 0;

    els.insightsTitle.textContent = 'Day-of-Week Average Usage';
    els.insightsSubtitle.textContent = `Based on ${source.length} exact days (${scopeLabel}) · Weekday avg ${wkdyAvg.toFixed(2)} kWh vs Weekend avg ${wkndAvg.toFixed(2)} kWh`;

    return {
      type: 'bar',
      data: {
        labels: dowLabels,
        datasets: [{
          label: 'Avg kWh / day',
          data: buckets.map((b) => (b.n ? Number((b.kwh / b.n).toFixed(2)) : 0)),
          backgroundColor: dowLabels.map((_, i) => (i === 0 || i === 6 ? colors.costLine : colors.exactBar)),
          borderRadius: 5,
          _avgCosts: buckets.map((b) => (b.n ? b.cost / b.n : 0)),
          _counts: buckets.map((b) => b.n),
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const ds = ctx.dataset;
                const i = ctx.dataIndex;
                return `${ctx.parsed.y.toFixed(2)} kWh/day · ${inr.format(ds._avgCosts[i])}/day (${ds._counts[i]} days)`;
              },
            },
          },
        },
        scales: {
          x: { ticks: { color: colors.text }, grid: { display: false } },
          y: {
            beginAtZero: true,
            title: { display: true, text: 'Avg Usage (kWh/day)', color: colors.text },
            ticks: { color: colors.text },
            grid: { color: colors.grid },
          },
        },
      },
    };
  }

  function buildPfChartConfig(filteredDaily, colors) {
    const useMonthly = els.granularity.value === 'monthly' || filteredDaily.length > 90;
    const pfRows = useMonthly ? groupMonthly(filteredDaily) : filteredDaily;

    els.insightsTitle.textContent = useMonthly ? 'Monthly Power Factor Trend' : 'Daily Power Factor Trend';
    els.insightsSubtitle.textContent = 'Ratio of active power (kWh) to apparent power (kVAH); dashed line marks 0.85 threshold';

    return {
      type: 'line',
      data: {
        labels: pfRows.map((r) => r.date),
        datasets: [
          {
            label: 'Power Factor',
            data: pfRows.map((r) => (r.powerFactor !== null ? Number(r.powerFactor.toFixed(3)) : null)),
            borderColor: colors.exactBorder,
            backgroundColor: colors.exactBar,
            borderWidth: 2,
            pointRadius: pfRows.length > 60 ? 0 : 3,
            tension: 0.2,
          },
          {
            label: '0.85 Threshold',
            data: pfRows.map(() => 0.85),
            borderColor: colors.costLine,
            borderDash: [6, 4],
            borderWidth: 1.5,
            pointRadius: 0,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { labels: { color: colors.text } },
        },
        scales: {
          x: {
            ticks: { color: colors.text, maxRotation: 45, autoSkip: true, maxTicksLimit: 16 },
            grid: { display: false },
          },
          y: {
            min: 0.5,
            max: 1.0,
            title: { display: true, text: 'Power Factor', color: colors.text },
            ticks: { color: colors.text },
            grid: { color: colors.grid },
          },
        },
      },
    };
  }

  function renderInsightsChart(allPricedDaily, filteredDaily) {
    if (typeof Chart !== 'function') return;
    if (insightsChartInstance) insightsChartInstance.destroy();

    const colors = themeColors();
    const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const palette = dark
      ? ['#64748b', '#2dd4bf', '#fbbf24', '#f472b6']
      : ['#64748b', '#0f766e', '#d97706', '#be185d'];

    let config;
    if (activeInsightView === 'yoy') {
      config = buildYoyChartConfig(allPricedDaily, colors, palette);
    } else if (activeInsightView === 'dow') {
      config = buildDowChartConfig(allPricedDaily, filteredDaily, colors);
    } else {
      config = buildPfChartConfig(filteredDaily, colors);
    }

    insightsChartInstance = new Chart(els.insightsCanvas, config);
  }

  function renderTable(rows, isMonthly) {
    els.colPeriod.textContent = isMonthly ? 'Month' : 'Date';
    const desc = [...rows].reverse();
    const frag = document.createDocumentFragment();

    for (const r of desc) {
      const tr = document.createElement('tr');
      const eff = r.kwh > 0 ? r.totalCost / r.kwh : 0;

      const th = document.createElement('th');
      th.scope = 'row';
      th.textContent = r.date;
      tr.appendChild(th);

      const cells = [
        r.kwh.toFixed(2),
        inr.format(r.energyCost),
        inr.format(r.totalCost),
        `${inr.format(eff)}/u`,
        r.powerFactor !== null ? r.powerFactor.toFixed(2) : '—',
        isMonthly
          ? (r.estimatedDays ? `${r.daysCount}d (${r.estimatedDays} avg)` : `${r.daysCount}d exact`)
          : (r.estimated ? `Est. (${r.gapDays}d avg)` : 'Exact'),
      ];

      for (const text of cells) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.appendChild(td);
      }

      frag.appendChild(tr);
    }

    els.tbody.replaceChildren(frag);
  }

  function syncFormVisibility(settings) {
    const isCustomRange = els.rangePreset.value === 'custom';
    els.customDates.hidden = !isCustomRange;

    els.flatRateField.hidden = settings.isJpdcl;
    els.loadKwField.hidden = !settings.isJpdcl;
    if (settings.mode === 'jpdcl-prepaid') {
      els.tariffNote.textContent = 'JPDCL Prepaid (SM_PREPAID): 0–200 u @ ₹2.45, 201–400 @ ₹4.20, >400 @ ₹4.60, prorated ₹10/kW demand & -2% prepaid rebate (pre-Sep 2026: ₹2.30/4.00/4.35).';
    } else if (settings.mode === 'jpdcl-postpaid') {
      els.tariffNote.textContent = 'JPDCL Postpaid: 0–200 u @ ₹2.45, 201–400 @ ₹4.20, >400 @ ₹4.60 + prorated ₹10/kW demand & duty.';
    } else {
      els.tariffNote.textContent = `Custom Flat Rate: ₹${settings.flatRate.toFixed(2)}/kWh + electricity duty.`;
    }
  }

  function renderAll() {
    const settings = readSettings();
    syncFormVisibility(settings);
    if (!rawPayload || !rawPayload.daily.length) return;

    const pricedDaily = computePricedDays(rawPayload.daily, settings);
    const filteredDaily = filterByRange(pricedDaily);
    const isMonthly = els.granularity.value === 'monthly';
    const rows = isMonthly ? groupMonthly(filteredDaily) : filteredDaily;

    renderKpis(filteredDaily, pricedDaily, rows, settings);
    renderChart(rows, isMonthly);
    renderSlabCard(pricedDaily, settings);
    renderPfCard(filteredDaily, settings);
    renderInsightsChart(pricedDaily, filteredDaily);
    renderTable(rows, isMonthly);
  }

  function setStatus(message, isError = false) {
    els.status.textContent = message;
    els.status.classList.toggle('is-error', isError);
  }

  async function loadConsumer(code) {
    els.loadBtn.disabled = true;
    setStatus(`Fetching smart meter data for consumer ${code}...`);

    try {
      const res = await fetch(`/api/usage?consumercode=${encodeURIComponent(code)}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      rawPayload = data;
      const { consumer, latestReading, earliestReading, daily } = data;

      els.metaConsumer.textContent = consumer.consumerId || code;
      els.metaMeter.textContent = consumer.smartMeterSno || '—';
      els.metaReading.textContent = latestReading
        ? `${latestReading.importKwh.toFixed(2)} kWh (${latestReading.date})`
        : '—';

      if (daily.length > 0) {
        els.dateFrom.min = daily[0].date;
        els.dateFrom.max = daily[daily.length - 1].date;
        els.dateTo.min = daily[0].date;
        els.dateTo.max = daily[daily.length - 1].date;
        els.dateFrom.value = daily[0].date;
        els.dateTo.value = daily[daily.length - 1].date;
      }

      setStatus(
        `Loaded ${data.rawCount} meter readings (${earliestReading.date} to ${latestReading.date}).`
      );
      renderAll();
    } catch (err) {
      setStatus(`Could not load readings: ${err.message}`, true);
    } finally {
      els.loadBtn.disabled = false;
    }
  }

  els.form.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = els.code.value.trim();
    if (code) loadConsumer(code);
  });

  els.rangePreset.addEventListener('change', () => {
    if (els.rangePreset.value === 'all' && els.granularity.value === 'daily') {
      els.granularity.value = 'monthly';
    } else if ((els.rangePreset.value === '30' || els.rangePreset.value === 'this-month') && els.granularity.value === 'monthly') {
      els.granularity.value = 'daily';
    }
    renderAll();
  });

  for (const btn of els.insightBtns) {
    btn.addEventListener('click', () => {
      activeInsightView = btn.dataset.insightView;
      for (const b of els.insightBtns) {
        b.setAttribute('aria-pressed', String(b === btn));
      }
      if (rawPayload && rawPayload.daily.length) {
        const pricedDaily = computePricedDays(rawPayload.daily, readSettings());
        renderInsightsChart(pricedDaily, filterByRange(pricedDaily));
      }
    });
  }

  for (const input of [els.dateFrom, els.dateTo, els.granularity, els.cycleMode, els.tariffMode, els.flatRate, els.sanctionedKw, els.dutyPct]) {
    input.addEventListener('change', renderAll);
    input.addEventListener('input', renderAll);
  }

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', renderAll);

  const initialCode = els.code.value.trim();
  if (initialCode) {
    loadConsumer(initialCode);
  } else {
    syncFormVisibility(readSettings());
    setStatus('Enter a JPDCL consumer code and click Load.');
  }
})();
