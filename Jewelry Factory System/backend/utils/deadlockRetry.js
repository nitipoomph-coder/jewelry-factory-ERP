/**
 * Shared deadlock retry for display-only reads.
 *
 * The legacy VB.NET system writes the order and stock tables all day. Reads use WITH (NOLOCK),
 * but SQL Server can still pick a read as deadlock victim (error 1205). Retry twice, then let
 * the caller answer HTTP 503 "The database is busy right now..." (see isDeadlockError).
 *
 * Same behaviour as the local helper in routes/orderTracking.js (kept there unchanged).
 */

const SQL_ERROR_DEADLOCK = 1205;
const DEADLOCK_RETRY_DELAYS_MS = [200, 600];

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/** Runs a read query, retrying on deadlock. `buildRequest` must return a fresh request each call. */
async function queryWithDeadlockRetry(buildRequest, sqlText, label) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await buildRequest().query(sqlText);
    } catch (err) {
      if (err.number === SQL_ERROR_DEADLOCK && attempt < DEADLOCK_RETRY_DELAYS_MS.length) {
        console.warn(`⚠️ [DEADLOCK RETRY] ${label} — attempt ${attempt + 1}/${DEADLOCK_RETRY_DELAYS_MS.length}`);
        await sleep(DEADLOCK_RETRY_DELAYS_MS[attempt]);
        continue;
      }
      throw err;
    }
  }
}

const isDeadlockError = (err) => err && err.number === SQL_ERROR_DEADLOCK;

const DB_BUSY_MESSAGE = 'The database is busy right now. Please try again in a moment.';

module.exports = { queryWithDeadlockRetry, isDeadlockError, DB_BUSY_MESSAGE };
