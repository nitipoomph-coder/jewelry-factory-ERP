/**
 * Silver Price Service
 * Used by: Auto Jobs (daily silver rate) and scripts/test-silver-mail.js
 * Description: reads the silver spot price (USD per troy ounce) from Kitco.
 * Source: the hourly archive JSON behind https://www.kitco.com/charts/historical/silver
 *   This is Kitco's internal endpoint, not an official public API, so the answer
 *   shape is checked and any change fails with a clear error.
 * Time rule: the price at HH:00 Thailand (UTC+7) = the hourly bar that starts at HH:00 minus 7 hours in UTC.
 *   Its "open" is the price at that Thai hour. The scheduled mail uses jobs.silverRate.priceTime (default 08:00 = the bar
 *   that starts at 01:00 UTC on the same date). Check value: 2026-12-11 08:00 → open 42.918.
 * Data boundary: read-only, no database access.
 */
const KITCO_ARCHIVE_URL = 'https://www.kitco.com/api/historical/archive';
const KITCO_PAGE_URL = 'https://www.kitco.com/charts/historical/silver';
const THAI_UTC_OFFSET_HOURS = 7;
const REQUEST_TIMEOUT_MS = 20000;
const PREVIOUS_LOOKBACK_DAYS = 7; // covers weekends and short holidays when looking for the previous trading day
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

function isValidPrice(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

// Whole cents, so the change always equals the difference of the two prices people read in the mail.
function toCents(value) {
  return Math.round(value * 100);
}

/** "10:00" -> 10 (whole hours only, because Kitco bars are hourly); null when the text is not HH:00 */
function parseWholeHour(timeThai) {
  const match = /^([01]\d|2[0-3]):00$/.exec(String(timeThai || ''));
  return match ? Number(match[1]) : null;
}

/**
 * Silver price at a whole Thai hour (default 08:00) on the given Thai date.
 * Also returns the change against the previous trading day's price at the same hour (same single Kitco request).
 * The change is null when no earlier bar of that hour exists in the last 7 days; that never fails the job.
 * @param {string} [dateThai] YYYY-MM-DD, defaults to today in Thailand
 * @param {string} [timeThai] 'HH:00' Thai time, defaults to '08:00'
 * @returns {Promise<{ dateThai: string, stampUtc: string, open: number, high: number, low: number,
 *   close: number, partial: boolean, unit: string, source: string, sourceUrl: string,
 *   previousDateThai: string|null, previousOpen: number|null, change: number|null, changePercent: number|null }>}
 */
async function getSilverAtThai(dateThai = todayThai(), timeThai = '08:00') {
  if (!isIsoDate(dateThai)) throw new Error(`Date must be YYYY-MM-DD, got "${dateThai}"`);
  const hourThai = parseWholeHour(timeThai);
  if (hourThai === null) throw new Error(`Price time must be a whole hour like "10:00", got "${timeThai}"`);

  const targetMs = Date.parse(`${dateThai}T00:00:00Z`) + (hourThai - THAI_UTC_OFFSET_HOURS) * 3600 * 1000;
  const stampUtc = new Date(targetMs).toISOString().replace('.000Z', 'Z');
  const hourUtc = new Date(targetMs).getUTCHours();
  const bars = await fetchHourlyBars(shiftDate(dateThai, -PREVIOUS_LOOKBACK_DAYS), dateThai);
  const bar = bars.find((b) => b && Date.parse(b.stamp) === targetMs);
  if (!bar) {
    throw new Error(`No Kitco price for ${timeThai} Thai on ${dateThai} (market closed or hour not published yet?)`);
  }

  for (const key of PRICE_FIELDS) {
    if (typeof bar[key] !== 'number' || !Number.isFinite(bar[key]) || bar[key] <= 0) {
      throw new Error(`Kitco price field "${key}" is not a valid number: ${bar[key]}`);
    }
  }

  // Previous trading day = the latest earlier bar of the same Thai hour; weekends have none.
  const previousBar = bars
    .filter((b) => b && Date.parse(b.stamp) < targetMs && new Date(b.stamp).getUTCHours() === hourUtc && isValidPrice(b.open))
    .sort((a, b) => Date.parse(b.stamp) - Date.parse(a.stamp))[0] || null;
  let previousDateThai = null;
  let previousOpen = null;
  let change = null;
  let changePercent = null;
  if (previousBar) {
    previousDateThai = new Date(Date.parse(previousBar.stamp)).toISOString().slice(0, 10);
    previousOpen = previousBar.open;
    const cents = toCents(bar.open) - toCents(previousBar.open);
    change = cents / 100;
    changePercent = Math.round((cents / toCents(previousBar.open)) * 10000) / 100;
  }

  return {
    dateThai,
    timeThai,
    stampUtc,
    previousDateThai,
    previousOpen,
    change,
    changePercent,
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

/** The 08:00 Thai price (kept for the test scripts) */
const getSilverAt0800Thai = (dateThai = todayThai()) => getSilverAtThai(dateThai, '08:00');

const LATEST_MAX_AGE_MS = 75 * 60 * 1000; // an hourly bar is 1 hour long; older than this means the market is closed

/**
 * Silver price NOW (manual runs from the Auto Jobs page): the LATEST price, which is the close of the newest hourly
 * Kitco bar (the bar is still forming, so its close is the last traded price), stamped with the current Thailand time.
 * The job treats `open` as "the price", so here `open` carries the latest price and the bar's real open is `barOpen`.
 * The change is against the previous trading day's 08:00 price, like the scheduled mail.
 * Fails when the latest bar is older than 75 minutes (weekend or market closed).
 * @param {Date} [now]
 * @returns {Promise<object>} same shape as getSilverAt0800Thai, plus timeThai ('HH:MM'), barStampUtc and barOpen
 */
async function getSilverLatest(now = new Date()) {
  const dateThai = todayThai(now);
  const timeThai = new Date(now.getTime() + THAI_UTC_OFFSET_HOURS * 3600 * 1000).toISOString().slice(11, 16);
  const bars = await fetchHourlyBars(shiftDate(dateThai, -PREVIOUS_LOOKBACK_DAYS), shiftDate(dateThai, 1));
  const valid = bars.filter((b) => b && Date.parse(b.stamp) <= now.getTime() && isValidPrice(b.open) && isValidPrice(b.close));
  const bar = valid.sort((a, b) => Date.parse(b.stamp) - Date.parse(a.stamp))[0];
  if (!bar || now.getTime() - Date.parse(bar.stamp) > LATEST_MAX_AGE_MS) {
    throw new Error('Kitco has no current price (market closed or weekend)');
  }
  const previousBar = bars
    .filter((b) => b && new Date(b.stamp).getUTCHours() === 1 && isValidPrice(b.open)
      && new Date(Date.parse(b.stamp) + THAI_UTC_OFFSET_HOURS * 3600 * 1000).toISOString().slice(0, 10) < dateThai)
    .sort((a, b) => Date.parse(b.stamp) - Date.parse(a.stamp))[0] || null;
  let previousDateThai = null;
  let previousOpen = null;
  let change = null;
  let changePercent = null;
  if (previousBar) {
    previousDateThai = new Date(Date.parse(previousBar.stamp)).toISOString().slice(0, 10);
    previousOpen = previousBar.open;
    const cents = toCents(bar.close) - toCents(previousBar.open);
    change = cents / 100;
    changePercent = Math.round((cents / toCents(previousBar.open)) * 10000) / 100;
  }
  return {
    dateThai, timeThai, stampUtc: bar.stamp, barStampUtc: bar.stamp, previousDateThai, previousOpen, change, changePercent,
    open: bar.close, barOpen: bar.open, high: bar.high, low: bar.low, close: bar.close, partial: bar.partial === true,
    unit: 'USD/oz', source: 'kitco', sourceUrl: KITCO_PAGE_URL,
  };
}

module.exports = { getSilverLatest, getSilverAtThai, getSilverAt0800Thai, parseWholeHour, todayThai, isIsoDate, shiftDate, fetchHourlyBars };
