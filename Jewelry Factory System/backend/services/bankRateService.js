/**
 * Bangkok Bank USD "Buying TT" rate (Auto Jobs, silver rate job: the Curr_Usd of the row it saves, and the exchange rate row of the mail's baht table).
 *
 * Source: the AllRatesToday bank-rates API, a third party that reads Bangkok Bank's public rate page every hour:
 *   GET https://allratestoday.com/api/v1/bank-rates/th/bbl?ccy=USD   with   Authorization: Bearer <ALLRATES_API_KEY>
 * The "buy" field of that board is the "Buying TT" column of the bank page (its "basis" says "Buying TT, selling bill/DD/TT").
 * The rate is indicative (not an official rate) and has the bank's own update stamp, e.g. "21/12/2026 15:00 (update 5)".
 *
 * Data boundary: reads one URL with the key in the header. Sends no company data. Never logs or returns the key.
 * Every problem throws an Error with a short reason (no key, timeout, 401, bad shape, ...) so the caller can fall back to the old value.
 */
const API_URL = 'https://allratestoday.com/api/v1/bank-rates/th/bbl?ccy=USD';
const TIMEOUT_MS = 8000;
const CACHE_MS = 5 * 60 * 1000; // the provider asks callers to cache for five minutes
const MIN_RATE = 20; // THB per USD, far outside any real value below or above
const MAX_RATE = 60;
const MAX_JUMP = 0.03; // a rate more than 3% away from the last saved Curr_Usd is not trusted
const RATE_LABEL = 'Bangkok Bank Buying TT'; // how the mail names the source of the rate

let cache = null; // { at: ms, value: { rate, bankUpdatedAt } }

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
  if (!Number.isFinite(rate) || rate < MIN_RATE || rate > MAX_RATE) throw new Error(`rate "${board.buy}" is not a usable THB/USD value`);
  return { rate, bankUpdatedAt: String(board.bank_updated_at || 'unknown time').trim() };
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
 * Reads the rate from the API (cached for five minutes).
 * @param {{ fresh?: boolean }} [options] fresh: skip the cache (manual test script)
 * @returns {Promise<{ rate: number, bankUpdatedAt: string }>}
 */
async function getBblTtBuying({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.value;

  const key = String(process.env.ALLRATES_API_KEY || '').trim();
  if (!key) throw new Error('ALLRATES_API_KEY is not set in .env');

  let response;
  try {
    response = await fetch(API_URL, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw new Error(err && err.name === 'TimeoutError' ? `no answer within ${TIMEOUT_MS / 1000} seconds` : `request failed (${err && err.cause && err.cause.code ? err.cause.code : 'network error'})`);
  }
  if (response.status === 401) throw new Error('API key rejected (401)');
  if (response.status === 403) throw new Error('API plan does not allow this call (403)');
  if (response.status === 429) throw new Error('API rate limit reached (429)');
  if (!response.ok) throw new Error(`API answered HTTP ${response.status}`);

  let body;
  try { body = await response.json(); } catch { throw new Error('response is not JSON'); }
  const value = parseBblBoard(body);
  cache = { at: Date.now(), value };
  return value;
}

module.exports = { getBblTtBuying, parseBblBoard, jumpProblem, RATE_LABEL };
