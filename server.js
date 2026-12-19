'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { parseConsumerHtml, computeDailyUsage } = require('./lib/meter');

const PORT = Number(process.env.PORT) || 3456;
const PUBLIC_DIR = path.join(__dirname, 'public');
const JPDCL_ENDPOINT = 'https://smartmeter1.jpdcl.co.in/smartmeter/assets/php/_getConsumerDetails.php';
const DEFAULT_CONSUMER = (process.env.JPDCL_CONSUMER_CODE || '').trim();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

async function fetchJpdclReadings(consumerCode) {
  const body = new URLSearchParams({ consumercode: consumerCode }).toString();
  const res = await fetch(JPDCL_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    throw new Error(`JPDCL portal returned HTTP ${res.status}`);
  }

  const html = await res.text();
  const { consumer, readings } = parseConsumerHtml(html);
  const daily = computeDailyUsage(readings);

  return {
    consumer,
    daily,
    latestReading: readings[readings.length - 1] || null,
    earliestReading: readings[0] || null,
    rawCount: readings.length,
    fetchedAt: new Date().toISOString(),
  };
}

function sendText(res, statusCode, text) {
  res.writeHead(statusCode, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function serveStatic(res, reqPath) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(reqPath);
  } catch {
    sendText(res, 400, 'Bad Request');
    return;
  }
  const safePath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
  const fullPath = path.resolve(PUBLIC_DIR, safePath);
  if (!fullPath.startsWith(PUBLIC_DIR + path.sep)) {
    sendText(res, 403, 'Forbidden');
    return;
  }

  fs.readFile(fullPath, (err, content) => {
    if (err) {
      sendText(res, 404, 'Not Found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(content);
  });
}

async function handleUsage(req, res, fetcher = fetchJpdclReadings) {
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch {
    sendText(res, 400, 'Bad Request');
    return;
  }

  if (req.method !== 'GET') {
    sendText(res, 405, 'Method Not Allowed');
    return;
  }

  const code = (url.searchParams.get('consumercode') || DEFAULT_CONSUMER).trim();
  if (!/^[a-zA-Z0-9_-]{4,32}$/.test(code)) {
    sendJson(res, 400, { error: 'Invalid consumer code. Expected 4–32 alphanumeric characters.' });
    return;
  }

  try {
    const data = await fetcher(code);
    sendJson(res, 200, data);
  } catch (err) {
    sendJson(res, 502, { error: err.message || 'Failed to fetch readings from JPDCL portal.' });
  }
}

function createServer({ fetcher = fetchJpdclReadings } = {}) {
  return http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    } catch {
      sendText(res, 400, 'Bad Request');
      return;
    }

    if (url.pathname === '/api/usage') {
      await handleUsage(req, res, fetcher);
      return;
    }

    if (req.method === 'GET') {
      serveStatic(res, url.pathname);
      return;
    }

    sendText(res, 405, 'Method Not Allowed');
  });
}

if (require.main === module) {
  const server = createServer();
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Smart Meter Dashboard running at http://127.0.0.1:${PORT}`);
  });
}

module.exports = { createServer, fetchJpdclReadings, handleUsage };
