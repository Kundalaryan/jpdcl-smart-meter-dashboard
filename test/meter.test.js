'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {
  parseConsumerHtml,
  computeDailyUsage,
  billMonthForDate,
  tariffRatesForMonth,
  slabEnergyCharge,
  slabBreakdown,
  computePricedDays,
} = require('../lib/meter');
const { createServer } = require('../server');
const apiUsage = require('../api/usage');

const SAMPLE_HTML = `
<div class="container">
  <div class="row rounded">
    <div class="col">Consumer ID</div>
    <div class="col">1234567890123</div>
  </div>
  <div class="row">
    <div class="col">Smart Meter</div>
    <input type="text" id="smartmetersno" value="SM0000001">
  </div>
  <div class="row">
    <div class="col">Net Meter</div>
    <div class="col" id="flag_nm">No</div>
  </div>
</div>
||||
<div id="displaytable">
  <table id="readtable1">
    <tbody>
      <tr><td>2026-12-03</td><td>1030.00</td><td>0.00</td><td>1030.00</td><td>1130.00</td><td>0.00</td><td>1130.00</td></tr>
      <tr><td>2026-12-01</td><td>1010.00</td><td>0.00</td><td>1010.00</td><td>1110.00</td><td>0.00</td><td>1110.00</td></tr>
      <tr><td>2026-11-30</td><td>1000.00</td><td>0.00</td><td>1000.00</td><td>1100.00</td><td>0.00</td><td>1100.00</td></tr>
    </tbody>
  </table>
</div>
`;

test('parseConsumerHtml extracts metadata and sorts readings ascending', () => {
  const { consumer, readings } = parseConsumerHtml(SAMPLE_HTML);
  assert.equal(consumer.consumerId, '1234567890123');
  assert.equal(consumer.smartMeterSno, 'SM0000001');
  assert.equal(consumer.netMeter, 'No');
  assert.equal(readings.length, 3);
  assert.deepEqual(readings.map((r) => r.date), ['2026-11-30', '2026-12-01', '2026-12-03']);
});

test('computeDailyUsage computes exact deltas and averages multi-day gaps', () => {
  const { readings } = parseConsumerHtml(SAMPLE_HTML);
  const daily = computeDailyUsage(readings);

  assert.equal(daily.length, 3);
  assert.deepEqual(
    daily.map((d) => ({ date: d.date, kwh: d.kwh, estimated: d.estimated })),
    [
      { date: '2026-11-30', kwh: 10, estimated: false },
      { date: '2026-12-01', kwh: 10, estimated: true },
      { date: '2026-12-02', kwh: 10, estimated: true },
    ]
  );
  assert.equal(daily[1].gapTotalKwh, 20);
  assert.equal(daily[1].gapDays, 2);
});

test('computeDailyUsage clamps negative resets to zero', () => {
  const daily = computeDailyUsage([
    { date: '2026-01-01', importKwh: 500, importKvah: 550 },
    { date: '2026-01-02', importKwh: 12, importKvah: 15 },
  ]);
  assert.equal(daily[0].kwh, 0);
  assert.equal(daily[0].reset, true);
});

test('slabEnergyCharge applies JPDCL domestic progressive slabs', () => {
  assert.equal(slabEnergyCharge(0), 0);
  assert.equal(slabEnergyCharge(200), 490);
  assert.equal(slabEnergyCharge(250), 490 + 50 * 4.2);
  assert.equal(slabEnergyCharge(450), 490 + 200 * 4.2 + 50 * 4.6);
});

test('slabBreakdown splits units across slabs and computes remaining threshold', () => {
  const b1 = slabBreakdown(86.5);
  assert.equal(b1.currentTier, 1);
  assert.equal(b1.nextThreshold, 200);
  assert.equal(b1.unitsToNext, 113.5);
  assert.equal(b1.slab1Cost, 211.93);

  const b3 = slabBreakdown(450);
  assert.equal(b3.currentTier, 3);
  assert.equal(b3.slab1Units, 200);
  assert.equal(b3.slab2Units, 200);
  assert.equal(b3.slab3Units, 50);
  assert.equal(b3.nextThreshold, null);
  assert.equal(b3.totalEnergyCost, 1560);
});

test('billMonthForDate and tariffRatesForMonth match AUG-NOV 2026 bills', () => {
  assert.equal(billMonthForDate('2026-08-30', 'jpdcl'), '2026-08');
  assert.equal(billMonthForDate('2026-08-31', 'jpdcl'), '2026-09');
  assert.equal(billMonthForDate('2026-08-31', 'calendar'), '2026-08');

  const cases = [
    { ym: '2026-08', kwh: 711.06, days: 31, expectedCycle: 2577.37 },
    { ym: '2026-09', kwh: 584.15, days: 30, expectedCycle: 2153.55 },
    { ym: '2026-10', kwh: 262.29, days: 31, expectedCycle: 757.21 },
    { ym: '2026-11', kwh: 116.11, days: 30, expectedCycle: 298.78 },
  ];
  for (const c of cases) {
    const { fixedPerKw } = tariffRatesForMonth(c.ym);
    const energy = slabEnergyCharge(c.kwh, c.ym);
    const demand = (2 * fixedPerKw * c.days) / 30;
    const rebate = energy * -0.02;
    const total = Math.round((energy + demand + rebate) * 100) / 100;
    assert.ok(Math.abs(total - c.expectedCycle) <= 0.06, `${c.ym}: got ${total}, expected ${c.expectedCycle}`);
  }
});

test('HTTP server serves static assets and /api/usage cleanly', async () => {
  const { consumer, readings } = parseConsumerHtml(SAMPLE_HTML);
  const mockFetcher = async (code) => ({
    consumer: { ...consumer, consumerId: code },
    daily: computeDailyUsage(readings),
    latestReading: readings[readings.length - 1],
    earliestReading: readings[0],
    rawCount: readings.length,
    fetchedAt: '2026-12-16T00:00:00.000Z',
  });

  const server = createServer({ fetcher: mockFetcher });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    assert.match(await htmlRes.text(), /Smart Meter Usage/);

    const apiRes = await fetch(`${base}/api/usage?consumercode=1234567890123`);
    assert.equal(apiRes.status, 200);
    const json = await apiRes.json();
    assert.equal(json.consumer.consumerId, '1234567890123');
    assert.equal(json.daily.length, 3);

    const badRes = await fetch(`${base}/api/usage?consumercode=bad!code`);
    assert.equal(badRes.status, 400);

    const travStatus = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/..%5cserver.js' }, (res) => {
        res.resume();
        resolve(res.statusCode);
      }).on('error', reject);
    });
    assert.equal(travStatus, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('parseConsumerHtml rejects malformed inputs and deduplicates same-date rows', () => {
  assert.throws(() => parseConsumerHtml(null), /missing readings table/);
  assert.throws(() => parseConsumerHtml('<div>no table</div>'), /missing readings table/);
  assert.throws(
    () => parseConsumerHtml('<table id="readtable1"><tbody><tr><td>bad</td></tr></tbody></table>'),
    /No meter reading rows/
  );

  const dupHtml = `
    <table id="readtable1">
      <tbody>
        <tr><td>2026-10-01</td><td>100</td><td>0</td><td>100</td><td>110</td><td>0</td><td>110</td></tr>
        <tr><td>2026-10-01</td><td>105</td><td>0</td><td>105</td><td>115</td><td>0</td><td>115</td></tr>
      </tbody>
    </table>
  `;
  const { readings } = parseConsumerHtml(dupHtml);
  assert.equal(readings.length, 1);
  assert.equal(readings[0].importKwh, 105);
});

test('computeDailyUsage handles short inputs and power factor bounds', () => {
  assert.deepEqual(computeDailyUsage([]), []);
  assert.deepEqual(computeDailyUsage([{ date: '2026-01-01', importKwh: 10, importKvah: 10 }]), []);

  const daily = computeDailyUsage([
    { date: '2026-01-01', importKwh: 100, importKvah: 100 },
    { date: '2026-01-02', importKwh: 110, importKvah: 105 }, // kwh > kvah clamps PF to 1
    { date: '2026-01-03', importKwh: 110, importKvah: 105 }, // zero kvah -> null PF
  ]);
  assert.equal(daily[0].powerFactor, 1);
  assert.equal(daily[1].powerFactor, null);
});

test('billMonthForDate handles year boundaries and leap years', () => {
  assert.equal(billMonthForDate('2025-12-31', 'jpdcl'), '2026-01');
  assert.equal(billMonthForDate('2024-02-28', 'jpdcl'), '2024-02');
  assert.equal(billMonthForDate('2024-02-29', 'jpdcl'), '2024-03');
  assert.equal(billMonthForDate('2025-02-28', 'jpdcl'), '2025-03');
});

test('computePricedDays tracks progressive slabs, prepaid rebate, postpaid, flat, and duty', () => {
  const days = [
    { date: '2026-10-01', kwh: 195, kvah: 200 },
    { date: '2026-10-02', kwh: 10, kvah: 10 }, // crosses 200 u slab: 5 @ 2.45 + 5 @ 4.20 = 33.25
  ];

  const prepaid = computePricedDays(days, { mode: 'jpdcl-prepaid', cycleMode: 'jpdcl', loadKw: 2, dutyPct: 10 });
  assert.ok(Math.abs(prepaid[1].energyCost - 33.25) < 1e-9);
  const expectedDay2Total = (33.25 * 0.98 + (2 * 10) / 30) * 1.1;
  assert.ok(Math.abs(prepaid[1].totalCost - expectedDay2Total) < 1e-9);

  const postpaid = computePricedDays(days, { mode: 'jpdcl-postpaid', cycleMode: 'jpdcl', loadKw: 0, dutyPct: 0 });
  assert.ok(Math.abs(postpaid[1].totalCost - 33.25) < 1e-9);

  const flat = computePricedDays(days, { mode: 'flat', cycleMode: 'calendar', flatRate: 5, dutyPct: 0 });
  assert.equal(flat[0].energyCost, 975);
  assert.equal(flat[1].totalCost, 50);
});

test('HTTP server handles static assets, 404, 405, bad encoding, and upstream 502', async () => {
  const server = createServer({
    fetcher: async () => {
      throw new Error('Upstream timeout');
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const tariffRes = await fetch(`${base}/tariff.js`);
    assert.equal(tariffRes.status, 200);
    assert.match(tariffRes.headers.get('content-type'), /javascript/);

    const missingRes = await fetch(`${base}/nonexistent.js`);
    assert.equal(missingRes.status, 404);

    const postRes = await fetch(`${base}/api/usage`, { method: 'POST' });
    assert.equal(postRes.status, 405);

    const badPctStatus = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/%E0%A4%A' }, (res) => {
        res.resume();
        resolve(res.statusCode);
      }).on('error', reject);
    });
    assert.equal(badPctStatus, 400);

    const errRes = await fetch(`${base}/api/usage?consumercode=1234567890123`);
    assert.equal(errRes.status, 502);
    const errJson = await errRes.json();
    assert.equal(errJson.error, 'Upstream timeout');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Vercel api/usage handler rejects invalid methods and consumer codes', async () => {
  const invoke = (method, url) =>
    new Promise((resolve) => {
      let status = 0;
      const headers = {};
      const res = {
        writeHead(code, hdrs) {
          status = code;
          Object.assign(headers, hdrs);
        },
        end(body) {
          resolve({ status, headers, body });
        },
      };
      apiUsage({ method, url, headers: { host: 'example.vercel.app' } }, res);
    });

  const post = await invoke('POST', '/api/usage?consumercode=1234567890123');
  assert.equal(post.status, 405);

  const bad = await invoke('GET', '/api/usage?consumercode=bad!');
  assert.equal(bad.status, 400);
  assert.match(bad.body, /Invalid consumer code/);
});
