/**
 * Silver Price Service
 * Used by: Auto Jobs (daily silver rate) and scripts/test-silver-mail.js
 * Description: reads the silver spot price (USD per troy ounce) from Kitco.
 * Source: the hourly archive JSON behind https://www.kitco.com/charts/historical/silver
 *   This is Kitco's internal endpoint, not an official public API, so the answer
 *   shape is checked and any change fails with a clear error.
 * Time rule: 08:00 Thailand (UTC+7) = the hourly bar that starts at 01:00 UTC on
 *   the same date. Its "open" is the price at 08:00 Thailand.
 *   Check value: 2026-12-11 → open 42.918.
 * Data boundary: read-only, no database access.
 */
const KITCO_ARCHIVE_URL = 'https://www.kitco.com/api/historical/archive';
const KITCO_PAGE_URL = 'https://www.kitco.com/charts/historical/silver';
const THAI_UTC_OFFSET_HOURS = 7;
const REQUEST_TIMEOUT_MS = 20000;
const PRICE_FIELDS = ['open', 'high', 'low', 'close'];

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function shiftDate(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Today's date in Thailand as YYYY-MM-DD.
function todayThai(now = new Date()) {
  return new Date(now.getTime() + THAI_UTC_OFFSET_HOURS * 3600 * 1000).toISOString().slice(0, 10);
}

async function fetchHourlyBars(fromDate, toDate) {
  const url = `${KITCO_ARCHIVE_URL}?symbol=AG&resolution=hour&from=${fromDate}&to=${toDate}&currency=USD`;
  let res;
  try {
    res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw new Error(`Cannot reach Kitco: ${err.message}`);
  }
  if (!res.ok) throw new Error(`Kitco answered HTTP ${res.status}`);

  let body;
  try {
    body = await res.json();
  } catch {
    throw new Error('Kitco did not answer with JSON (page format changed?)');
  }
  if (!body || !Array.isArray(body.data)) {
    throw new Error('Kitco answer has no "data" list (format changed?)');
  }
  if (body.symbol !== 'AG' || body.currency !== 'USD' || body.price_unit !== 'troy_oz') {
    throw new Error(`Kitco answer is not silver USD/troy oz (got ${body.symbol}/${body.currency}/${body.price_unit})`);
  }
  return body.data;
}

/**
 * Silver price at 08:00 Thailand time on the given Thai date.
 * @param {string} [dateThai] YYYY-MM-DD, defaults to today in Thailand
 * @returns {Promise<{ dateThai: string, stampUtc: string, open: number, high: number, low: number,
 *   close: number, partial: boolean, unit: string, source: string, sourceUrl: string }>}
 */
async function getSilverAt0800Thai(dateThai = todayThai()) {
  if (!isIsoDate(dateThai)) throw new Error(`Date must be YYYY-MM-DD, got "${dateThai}"`);

  const stampUtc = `${dateThai}T01:00:00Z`; // 08:00 Thailand
  const targetMs = Date.parse(stampUtc);
  const bars = await fetchHourlyBars(shiftDate(dateThai, -1), dateThai);
  const bar = bars.find((b) => b && Date.parse(b.stamp) === targetMs);
  if (!bar) {
    throw new Error(`No Kitco price for 08:00 Thai on ${dateThai} (market closed or hour not published yet?)`);
  }

  for (const key of PRICE_FIELDS) {
    if (typeof bar[key] !== 'number' || !Number.isFinite(bar[key]) || bar[key] <= 0) {
      throw new Error(`Kitco price field "${key}" is not a valid number: ${bar[key]}`);
    }
  }

  return {
    dateThai,
    stampUtc,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    partial: bar.partial === true,
    unit: 'USD/oz',
    source: 'kitco',
    sourceUrl: KITCO_PAGE_URL,
  };
}

module.exports = { getSilverAt0800Thai, todayThai, isIsoDate };
