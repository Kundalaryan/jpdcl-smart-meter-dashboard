# JPDCL Smart Meter Usage & Cost Dashboard

A zero-dependency Node.js dashboard and local proxy for visualizing daily electricity consumption, power factor, and estimated rupee costs from the JPDCL Smart Meter portal (`https://smartmeter1.jpdcl.co.in/smartmeter/assets/php/_getConsumerDetails.php`).

The official JPDCL portal returns raw HTML containing cumulative `@00:00 Hrs` meter snapshots (`Import kWH`, `Export kWH`, `Net Import kWH`, `Import kVAH`, `Export kVAH`, `Net Import kVAH`) and lacks CORS headers for direct browser access. This app parses those snapshots server-side and turns them into daily usage intervals, billing-cycle cost breakdowns, and multi-year consumption insights.

---

## Features

1. **Daily & Monthly Consumption Deltas**
   - Converts cumulative `@00:00 Hrs` readings into day-over-day consumption (`reading[D+1] - reading[D]`), clamping negative meter resets to zero.
   - Switch between **Daily** and **Monthly** views across presets (`Last 30 Days`, `Last 90 Days`, `This Month`, `Last Month`, `All Time`, or `Custom Range`).

2. **Portal Gap Detection & Fair Averaging**
   - When the portal misses days between readings, naive subtraction causes artificial single-day spikes and distorts monthly totals across month boundaries.
   - Multi-day gaps are distributed evenly across missing calendar days, rendered with hatched amber bars, and labeled `(avg)` in tooltips and the breakdown table.

3. **JPDCL Tariff & Billing Cycle Engine**
   - **Tariff Models:**
     - **JPDCL Prepaid (`-2%`):** Progressive domestic slabs with a `2%` prepaid energy rebate and prorated fixed demand charges.
     - **JPDCL Postpaid:** Progressive domestic slabs plus prorated fixed demand charges.
     - **Custom Flat Rate:** Configurable flat `₹/kWh` rate.
   - **Date-Aware JERC Tariff Schedule:**
     - **Before Sep 2026:** `0–200 u @ ₹2.30`, `201–400 u @ ₹4.00`, `>400 u @ ₹4.35`, fixed demand `₹8/kW/month`.
     - **From Sep 2026 onward:** `0–200 u @ ₹2.45`, `201–400 u @ ₹4.20`, `>400 u @ ₹4.60`, fixed demand `₹10/kW/month`.
   - **Billing Cycle Modes:** Toggle between **JPDCL Bill Cycle** (last day of previous month through second-to-last day of current month) and **Calendar Month**.
   - **Current Month Pace & Slab Breakdown:** Projects month-end bill at the current daily rate and shows remaining units before crossing into the next slab tier.

4. **Power Factor & `kVAH` Impact**
   - Computes daily and monthly **Power Factor (`kWh / kVAH`)** from apparent energy readings.
   - Flags low-efficiency days (`PF < 0.85`) and estimates the extra rupee overhead if billed on `kVAH` instead of `kWh`.

5. **Pattern Analysis Charts**
   - **Year-over-Year:** Grouped `Jan–Dec` bars comparing the same month across all available years.
   - **Day of Week:** Average usage and cost (`Sun–Sat`) across exact reading days, comparing weekday vs. weekend averages.
   - **Power Factor Trend:** Daily or monthly PF trend line with a `0.85` reference threshold.

6. **Accessible & Responsive UI**
   - Keyboard-navigable breakdown table with sticky headers on desktop and stacked card layout on mobile, light/dark color-scheme support, and `forced-colors` support.

---

## Project Structure

```text
.
├── server.js            # Zero-dependency HTTP server & /api/usage proxy to JPDCL
├── lib/
│   └── meter.js         # HTML parser & daily delta/gap-averaging engine
├── public/
│   ├── index.html       # Semantic dashboard UI
│   ├── styles.css       # Responsive layout, light/dark theme, & mobile card table
│   ├── tariff.js        # Shared UMD tariff, billing-cycle, and daily pricing engine
│   └── app.js           # Dashboard state, KPIs, and Chart.js visualizations
├── test/
│   └── meter.test.js    # Unit and HTTP server tests (node:test)
├── package.json         # Scripts and Node.js engine metadata (zero dependencies)
└── .gitignore           # Excludes local bill PDFs, env files, and OS artifacts
```

---

## Prerequisites

- **Node.js 18+** (uses built-in `fetch`, `AbortSignal.timeout`, `node:http`, and `node:test` — no `npm install` needed)
- Internet access in the browser for Chart.js (`cdn.jsdelivr.net`) and on the server for live JPDCL portal requests

---

## Getting Started

1. **Clone the repository**

   ```bash
   git clone <your-repo-url>
   cd <repo-directory>
   ```

2. **Start the server**

   ```bash
   npm start
   ```

   Or run directly with Node:

   ```bash
   node server.js
   ```

   By default, the server binds to `http://127.0.0.1:3456`. Override the port using the `PORT` environment variable:

   ```powershell
   $env:PORT = 4000; node server.js
   ```

   ```bash
   PORT=4000 node server.js
   ```

3. **Open the dashboard**

   Visit `http://127.0.0.1:3456` in your browser, enter your JPDCL **Consumer Code**, and click **Load**.

---

## Running Tests

Run the built-in test suite (no external test runner or network access required):

```bash
npm test
```

Or:

```bash
node --test
```

The suite covers HTML parsing, duplicate-date deduplication, malformed input handling, exact vs. gap-averaged daily deltas, meter-reset clamping, progressive slab and prepaid/postpaid/flat pricing calculations, billing-cycle date boundaries (including leap years), and HTTP static/API routes (`200`, `400`, `403`, `404`, `405`, `502`).

---

## API Reference

### `GET /api/usage?consumercode=<consumer-code>`

- **Query parameter:** `consumercode` (`4–32` alphanumeric, `_`, or `-` characters).
- **Responses:**
  - `200 OK`: JSON payload `{ consumer, daily, latestReading, earliestReading, rawCount, fetchedAt }`
  - `400 Bad Request`: Invalid `consumercode` format or malformed request URL
  - `502 Bad Gateway`: Upstream JPDCL portal error, timeout (`15s`), or unparseable HTML response

---

## Notes & Limitations

- Cost figures are estimates based on JERC domestic tariff slabs, sanctioned load, and configured electricity duty percentage; actual bills may include prior arrears, LPSC, or regulatory adjustments.
- Because the JPDCL portal returns `00:00 Hrs` cumulative snapshots, the most recent interval shown represents the last completed day between the two latest readings.
