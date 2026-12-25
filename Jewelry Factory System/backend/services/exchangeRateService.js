/**
 * Monthly exchange rates for the Exchange Rate mail (read-only, SELECT only).
 *
 * Source: CostDB.dbo.ExchangeRate, the table of the Item Cost program. One row per month: Create_Date is the 1st of the month
 * (the time part is whatever the program stamped), the five *_THB columns are baht per 1 unit of the currency.
 * The *_USD columns are not read: they are USD_THB / X_THB (units of the currency per 1 USD), so they add nothing new.
 * Rules (decided 2026-12-25, from the rows on CLLDBS):
 *   - A month with more than one row: the row with the latest Last_Update wins, then the highest ID (the table has no key).
 *   - 0 or NULL is "not keyed" (July to December 2025 are all 0): shown as a gap / "-", never as a real 0.
 * Data boundary: no write, no stored procedure, no new SQL object. Grouping and choosing are done here in Node.
 */
const { getPool, sql } = require('../db');
const { queryWithDeadlockRetry } = require('../utils/deadlockRetry');

/** The five currencies of the table, in the order the mail shows them. column = the CostDB column (baht per 1 unit). */
const CURRENCIES = [
  { code: 'USD', column: 'USD_THB' },
  { code: 'EUR', column: 'EUR_THB' },
  { code: 'RMB', column: 'RMB_THB' },
  { code: 'HKD', column: 'HKD_THB' },
  { code: 'TWD', column: 'TWD_THB' },
];

// A keyed rate is a positive number; 0, NULL and text are "not keyed"
function rateOrNull(value) {
  const n = Number(value);
  return value !== null && Number.isFinite(n) && n > 0 ? n : null;
}

/** A rate as the table keeps it: two decimals at least, three when the third is used (33.64, 37.078, 0.854); null -> "-" */
function rateText(value) {
  if (value === null || value === undefined) return '-';
  const three = value.toFixed(3);
  return three.endsWith('0') ? value.toFixed(2) : three;
}

// 'YYYY-MM' of a datetime from mssql (the driver hands it over as UTC, so the UTC parts are the stored date)
const monthKey = (date) => (date instanceof Date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 7) : null);

const timeOf = (date) => (date instanceof Date && !Number.isNaN(date.getTime()) ? date.getTime() : -Infinity);

/**
 * One row per month from the raw rows (pure, no database: tested by scripts/test-exchange-rate.js).
 * @param {object[]} rows  raw rows with ID, Create_Date, Last_Update and the *_THB columns
 * @returns {Map<string, { month: string, id: number, lastUpdate: Date|null, rates: Record<string, number|null> }>}  key 'YYYY-MM'
 */
function pickMonthRows(rows) {
  const best = new Map();
  for (const row of rows) {
    const month = monthKey(row.Create_Date);
    if (!month) continue;
    const current = best.get(month);
    const newer = !current
      || timeOf(row.Last_Update) > timeOf(current.Last_Update)
      || (timeOf(row.Last_Update) === timeOf(current.Last_Update) && Number(row.ID) > Number(current.ID));
    if (newer) best.set(month, row);
  }
  const result = new Map();
  for (const [month, row] of best) {
    const rates = Object.fromEntries(CURRENCIES.map((c) => [c.code, rateOrNull(row[c.column])]));
    result.set(month, { month, id: Number(row.ID), lastUpdate: row.Last_Update instanceof Date ? row.Last_Update : null, rates });
  }
  return result;
}

/**
 * The twelve months of a year for one currency: [Jan ... Dec], null where the month has no keyed rate.
 * @param {Map} months  from pickMonthRows
 */
function yearSeries(months, year, code) {
  return Array.from({ length: 12 }, (_, i) => {
    const row = months.get(`${year}-${String(i + 1).padStart(2, '0')}`);
    return row ? row.rates[code] : null;
  });
}

/**
 * Rates of last year and this year up to the month of the send date.
 * @param {{ dateThai: string }} args  Thai send date 'YYYY-MM-DD'
 * @returns {Promise<{ month: string, year: number, months: Map, rowCount: number }>}
 *   month = 'YYYY-MM' of the send date; months = one row per month (pickMonthRows), January last year up to this month
 */
async function readRates({ dateThai }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateThai))) throw new Error(`Date must be YYYY-MM-DD, got "${dateThai}"`);
  const year = Number(dateThai.slice(0, 4));
  const month = dateThai.slice(0, 7);
  const pool = await getPool();
  // From 1 January last year to the 1st of the month after the send month (the next month is never read)
  const [y, m] = month.split('-').map(Number);
  const after = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  const result = await queryWithDeadlockRetry(
    () => pool.request()
      .input('fromAt', sql.VarChar(19), `${year - 1}-01-01 00:00:00`)
      .input('beforeAt', sql.VarChar(19), `${after} 00:00:00`),
    `SELECT ExchangeRate.ID, ExchangeRate.Create_Date, ExchangeRate.Last_Update,
            ExchangeRate.USD_THB, ExchangeRate.EUR_THB, ExchangeRate.RMB_THB, ExchangeRate.HKD_THB, ExchangeRate.TWD_THB
       FROM CostDB.dbo.ExchangeRate WITH (NOLOCK)
      WHERE ExchangeRate.Create_Date >= CONVERT(datetime, @fromAt, 120)
        AND ExchangeRate.Create_Date <  CONVERT(datetime, @beforeAt, 120)`,
    'exchange rate months',
  );
  const rows = result.recordset || [];
  return { month, year, months: pickMonthRows(rows), rowCount: rows.length };
}

module.exports = { CURRENCIES, readRates, pickMonthRows, yearSeries, rateOrNull, rateText };
