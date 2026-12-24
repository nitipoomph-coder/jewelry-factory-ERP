/**
 * Bangkok Bank USD "Buying TT" rate (Auto Jobs, silver rate job: the Curr_Usd of the row it saves, and the exchange rate row of the mail's baht table).
 *
 * Sources, in this order:
 *   1. Bangkok Bank's own API (developer portal, ExchangeRatesService, owner subscribed 2026-12-24, "1. Trial" product):
 *        GET https://bbl-sea-apim-p.azure-api.net/api/ExchangeRateService/GetLatestfxrates   with   Ocp-Apim-Subscription-Key: <BBL_API_KEY>
 *      A list of rows; the row with Family "USD50" (USD 50-100) and its "TT" field is the "TT Buying Rates" column of the bank page.
 *      It has the bank's latest update of the day at once (the first one is about 08:30), e.g. "24/12/2026 08:30 (update 1)".
 *   2. AllRatesToday (fallback, when BBL_API_KEY is not set or the bank API fails), a third party that reads the bank page every hour,
 *      so in the morning it can still have yesterday's last update:
 *        GET https://allratestoday.com/api/v1/bank-rates/th/bbl?ccy=USD   with   Authorization: Bearer <ALLRATES_API_KEY>
 *      The "buy" field of that board is the "Buying TT" column (its "basis" says "Buying TT, selling bill/DD/TT").
 * The rate is indicative (not an official rate) and carries the bank's own update stamp, e.g. "21/12/2026 15:00 (update 5)".
 *
 * Data boundary: reads one URL per source with the key in a header. Sends no company data. Never logs or returns a key.
 * Every problem throws an Error with a short reason (no key, timeout, 401, bad shape, ...) so the caller can fall back to the old value.
 */
const BBL_URL = 'https://bbl-sea-apim-p.azure-api.net/api/ExchangeRateService/GetLatestfxrates';
const BBL_FAMILY = 'USD50'; // the USD row that has a TT rate (USD1 and USD5 are bank notes only)
const API_URL = 'https://allratestoday.com/api/v1/bank-rates/th/bbl?ccy=USD';
const TIMEOUT_MS = 8000;
const CACHE_MS = 5 * 60 * 1000; // the provider asks callers to cache for five minutes
const MIN_RATE = 20; // THB per USD, far outside any real value below or above
const MAX_RATE = 60;
const MAX_JUMP = 0.03; // a rate more than 3% away from the last saved Curr_Usd is not trusted
const RATE_LABEL = 'Bangkok Bank Buying TT'; // how the mail names the source of the rate

let cache = null; // { at: ms, value: { rate, bankUpdatedAt, via, viaNote } }

const usable = (rate) => Number.isFinite(rate) && rate >= MIN_RATE && rate <= MAX_RATE;

// The board may sit at the top of the JSON or inside "data" / "rate" / "rates"; find the object that holds "buy"
function findBoard(body) {
  const pick = (candidate) => {
    if (Array.isArray(candidate)) return candidate.find((item) => item && String(item.ccy || '').toUpperCase() === 'USD') || candidate[0];
    return candidate;
  };
  const places = [body, body && body.data, body && body.rate, body && body.rates, body && body.board];
  for (const place of places) {
    const board = pick(place);
    if (board && typeof board === 'object' && board.buy !== undefined) return board;
  }
  return null;
}

/**
 * Takes the parsed JSON of the API and returns the Buying TT rate. Pure (no network), so it can be tested.
 * @returns {{ rate: number, bankUpdatedAt: string }}
 */
function parseBblBoard(body) {
  const board = findBoard(body);
  if (!board) throw new Error('unexpected response (no "buy" field)');
  const basis = String(board.basis || '');
  if (basis && !/buying\s*tt/i.test(basis)) throw new Error(`unexpected rate basis "${basis}" (expected Buying TT)`);
  const rate = Number(board.buy);
  if (!usable(rate)) throw new Error(`rate "${board.buy}" is not a usable THB/USD value`);
  return { rate, bankUpdatedAt: String(board.bank_updated_at || 'unknown time').trim() };
}

/**
 * Takes the parsed JSON of the Bangkok Bank GetLatestfxrates API and returns the USD TT buying rate. Pure (no network), so it can be tested.
 * Fields come padded with spaces ("33.84     "), a missing rate is "" or "-".
 * @returns {{ rate: number, bankUpdatedAt: string }}  bankUpdatedAt like "24/12/2026 10:40 (update 3)"
 */
function parseBblLatest(body) {
  if (!Array.isArray(body)) throw new Error('unexpected response (not a list of rates)');
  const row = body.find((item) => item && String(item.Family || '').trim().toUpperCase() === BBL_FAMILY);
  if (!row) throw new Error(`unexpected response (no ${BBL_FAMILY} row)`);
  const text = String(row.TT == null ? '' : row.TT).trim();
  const rate = Number(text);
  if (!text || !usable(rate)) throw new Error(`TT rate "${text}" is not a usable THB/USD value`);
  const date = String(row.Ddate || '').trim();
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(date)) throw new Error(`unexpected rate date "${date}"`);
  const time = String(row.DTime || '').trim();
  const update = String(row.Update || '').trim();
  return { rate, bankUpdatedAt: `${date}${time ? ` ${time}` : ''}${update ? ` (update ${update})` : ''}` };
}

/** One GET with a timeout; HTTP problems become short reasons. Returns the parsed JSON. */
async function getJson(url, headers) {
  let response;
  try {
    response = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw new Error(err && err.name === 'TimeoutError' ? `no answer within ${TIMEOUT_MS / 1000} seconds` : `request failed (${err && err.cause && err.cause.code ? err.cause.code : 'network error'})`);
  }
  if (response.status === 401) throw new Error('API key rejected (401)');
  if (response.status === 403) throw new Error('API plan does not allow this call (403)');
  if (response.status === 429) throw new Error('API rate limit reached (429)');
  if (!response.ok) throw new Error(`API answered HTTP ${response.status}`);
  try { return await response.json(); } catch { throw new Error('response is not JSON'); }
}

async function readBankApi() {
  const key = String(process.env.BBL_API_KEY || '').trim();
  if (!key) throw new Error('BBL_API_KEY is not set in .env');
  return parseBblLatest(await getJson(BBL_URL, { 'Ocp-Apim-Subscription-Key': key, 'Cache-Control': 'no-cache' }));
}

async function readAllRatesToday() {
  const key = String(process.env.ALLRATES_API_KEY || '').trim();
  if (!key) throw new Error('ALLRATES_API_KEY is not set in .env');
  return parseBblBoard(await getJson(API_URL, { Authorization: `Bearer ${key}` }));
}

/**
 * Checks a bank rate against the last saved Curr_Usd. Returns a reason text when it should NOT be used, '' when it is fine.
 */
function jumpProblem(rate, lastUsd) {
  if (!Number.isFinite(lastUsd) || lastUsd <= 0) return '';
  const change = Math.abs(rate - lastUsd) / lastUsd;
  return change > MAX_JUMP ? `${rate.toFixed(2)} is ${(change * 100).toFixed(1)}% away from the last saved ${lastUsd.toFixed(2)}` : '';
}

/**
 * Reads the rate: the Bangkok Bank API first, AllRatesToday when that fails (the answer is cached for five minutes).
 * via: 'bank API' or 'AllRatesToday'; viaNote: '' from the bank API, else " via AllRatesToday (bank API: <reason>)" for run messages.
 * Both failing throws one Error with both reasons.
 * @param {{ fresh?: boolean }} [options] fresh: skip the cache (manual test script)
 * @returns {Promise<{ rate: number, bankUpdatedAt: string, via: string, viaNote: string }>}
 */
async function getBblTtBuying({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.value;

  let value;
  try {
    value = { ...(await readBankApi()), via: 'bank API', viaNote: '' };
  } catch (bankErr) {
    console.warn(`⚠️ [BANK RATE] Bangkok Bank API not used: ${bankErr.message}; trying AllRatesToday`);
    try {
      value = { ...(await readAllRatesToday()), via: 'AllRatesToday', viaNote: ` via AllRatesToday (bank API: ${bankErr.message})` };
    } catch (otherErr) {
      throw new Error(`Bangkok Bank API: ${bankErr.message}; AllRatesToday: ${otherErr.message}`);
    }
  }
  cache = { at: Date.now(), value };
  return value;
}

module.exports = { getBblTtBuying, parseBblBoard, parseBblLatest, jumpProblem, RATE_LABEL };
