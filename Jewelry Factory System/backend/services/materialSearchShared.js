/**
 * Shared helpers of the Search page routes (routes/materialSearch.js and routes/materialSearchPartsPo.js).
 * Read-only: nothing here writes to a database.
 */

const { sql } = require('../db');
const { queryWithDeadlockRetry, isDeadlockError, DB_BUSY_MESSAGE } = require('../utils/deadlockRetry');

const INV = 'dbInventory.dbo.';
const COST = 'CostDB.dbo.';
const MIN_QUERY_LENGTH = 3;
const MAX_QUERY_LENGTH = 40;
const SEARCH_LIMIT = 20; // rows per group in the search box

const trim = (s) => (s == null ? '' : String(s).trim());
const num = (n) => Number(n) || 0;
const ymdOf = (d) => (d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null);
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/** LIKE pattern for "starts with": wildcard characters typed by the user are escaped, never interpreted */
const likePrefix = (text) => `${text.replace(/[[%_]/g, (m) => `[${m}]`)}%`;

/** Cleans a code typed by the user; null when it cannot be a code */
function cleanCode(value, min) {
  const text = trim(value);
  if (text.length < min || text.length > MAX_QUERY_LENGTH) return null;
  return text;
}

/** Sends the standard error envelope (503 when the database is busy) */
function fail(res, label, err) {
  if (isDeadlockError(err)) {
    console.error(`❌ [${label}] deadlock after retries`);
    return res.status(503).json({ ok: false, error: DB_BUSY_MESSAGE });
  }
  console.error(`❌ [${label}]`, err);
  return res.status(500).json({ ok: false, error: err.message });
}

/** Customer names (small table): code → name */
async function loadCustomerNames(pool) {
  const r = await queryWithDeadlockRetry(() => pool.request(),
    'SELECT RTRIM(CustCode) AS CustCode, RTRIM(ISNULL(CustNameEng, \'\')) AS CustNameEng, RTRIM(ISNULL(CustName, \'\')) AS CustName FROM GMCust WITH (NOLOCK)',
    'material-search customers');
  const map = new Map();
  for (const x of r.recordset) map.set(x.CustCode, x.CustNameEng || x.CustName || '');
  return map;
}

/** Packaging descriptions by code, from the PK stock and need documents */
async function loadPackagingNames(pool, codes) {
  const names = new Map();
  const list = [...new Set(codes)].filter(Boolean).slice(0, 200);
  if (list.length === 0) return names;
  const params = list.map((_, i) => `@c${i}`).join(', ');
  const build = () => {
    const req = pool.request();
    list.forEach((c, i) => req.input(`c${i}`, sql.VarChar(40), c));
    return req;
  };
  const r = await queryWithDeadlockRetry(build, `
    SELECT RTRIM(x.GoodCode) AS GoodCode, MAX(RTRIM(x.GoodDesc)) AS GoodDesc
    FROM (
      SELECT GoodCode, GoodDesc FROM ${INV}PKInStockDT WITH (NOLOCK) WHERE RTRIM(GoodCode) IN (${params})
      UNION ALL
      SELECT GoodCode, GoodDesc FROM ${INV}PKReqStockDT WITH (NOLOCK) WHERE RTRIM(GoodCode) IN (${params})
    ) x
    GROUP BY RTRIM(x.GoodCode)`, 'material-search packaging names');
  for (const x of r.recordset) names.set(x.GoodCode, x.GoodDesc || '');
  return names;
}


/** Currency codes are typed in different ways in the documents (BAHT, Baht, THB; RMB; EURO): one spelling each */
function normCurrency(code) {
  const c = trim(code).toUpperCase();
  if (c === 'BAHT') return 'THB';
  if (c === 'CNY') return 'RMB';
  if (c === 'EURO') return 'EUR';
  return c;
}

module.exports = {
  INV, COST, MIN_QUERY_LENGTH, MAX_QUERY_LENGTH, SEARCH_LIMIT,
  trim, num, ymdOf, round2, likePrefix, cleanCode, fail, loadCustomerNames, loadPackagingNames, normCurrency,
};
