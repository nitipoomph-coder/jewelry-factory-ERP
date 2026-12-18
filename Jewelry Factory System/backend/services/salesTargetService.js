/**
 * Month-to-date sales for the Friday sales-target mail (read-only, SELECT only).
 *
 * Source: dbGeneration.dbo.VW_Web_SalesAllOrdersHD (the owner created it on 2026-12-18): one row per order, the legacy VB rule. It keeps
 * the BBP / BBK / BBS / BBL / BBT / BBD prefixes out and active customers only, has no PO filter and keeps cancelled orders, like the legacy
 * Yearly Sales Summary. Achieved = SUM(OrderAmnt), the order header total (SumOrdExchAmnt, already USD), over the orders whose OrdDate
 * falls from the 1st of the month up to and including the send date. There is no EUR amount and no conversion.
 * Never sum SumOrdExchAmnt from the line view VW_Web_SalesAllOrders: it repeats on every line of the order.
 * Data boundary: no write, no stored procedure, no new SQL object. The target and the percentages are calculated here in Node.
 */
const { getPool, sql } = require('../db');
const { queryWithDeadlockRetry } = require('../utils/deadlockRetry');
const { addDays } = require('../jobs/thaiTime');

const cents = (value) => Math.round(value * 100) / 100;

const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** '2026-12-18' -> '2026-12-01' */
const monthStart = (dateThai) => `${dateThai.slice(0, 7)}-01`;

/**
 * Sales of the month so far, USD.
 * @param {{ dateThai: string }} args  Thai send date 'YYYY-MM-DD'; the month starts on its 1st and the date itself is included
 * @returns {Promise<{ achieved: number, orders: number, from: string, to: string }>}
 *   from / to are the first and last day counted ('YYYY-MM-DD'); orders = number of orders (for checking only, not shown in the mail)
 */
async function readMonthSales({ dateThai }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateThai))) throw new Error(`Date must be YYYY-MM-DD, got "${dateThai}"`);
  const from = monthStart(dateThai);
  const pool = await getPool();
  const result = await queryWithDeadlockRetry(
    () => pool.request()
      .input('fromAt', sql.VarChar(19), `${from} 00:00:00`)
      .input('beforeAt', sql.VarChar(19), `${addDays(dateThai, 1)} 00:00:00`),
    `SELECT SUM(VW_Web_SalesAllOrdersHD.OrderAmnt) AS Achieved, COUNT(*) AS Orders
       FROM dbo.VW_Web_SalesAllOrdersHD WITH (NOLOCK)
      WHERE VW_Web_SalesAllOrdersHD.OrdDate >= CONVERT(datetime, @fromAt, 120)
        AND VW_Web_SalesAllOrdersHD.OrdDate <  CONVERT(datetime, @beforeAt, 120)`,
    'sales target month-to-date',
  );
  const row = result.recordset[0] || {};
  return { achieved: cents(num(row.Achieved)), orders: num(row.Orders), from, to: dateThai };
}

/**
 * The month's target from the config: jobs.salesTarget.targets = { "2026-12": 1500000 } (key YYYY-MM, USD).
 * @returns {{ ok: true, month: string, target: number } | { ok: false, month: string, message: string }}
 *   not ok when the month has no target or it is not a positive number (the run is then skipped, no mail)
 */
function readTarget(jobConfig, dateThai) {
  const month = String(dateThai).slice(0, 7);
  const targets = jobConfig && jobConfig.targets && typeof jobConfig.targets === 'object' ? jobConfig.targets : {};
  const value = Object.prototype.hasOwnProperty.call(targets, month) ? targets[month] : undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return {
      ok: false,
      month,
      message: value === undefined
        ? `No sales target for ${month}: add "${month}" under jobs.salesTarget.targets in config/autoJobs.json`
        : `The sales target for ${month} is not a positive number: fix jobs.salesTarget.targets["${month}"] in config/autoJobs.json`,
    };
  }
  return { ok: true, month, target: cents(value) };
}

/**
 * The four figures of the mail. Money is rounded to cents.
 * Amount to achieve is Target minus Achieved and never below zero (a month above target shows 0.00); the percentage is the real one
 * (112 when above target), rounded to a whole number.
 */
function evaluate(target, achieved) {
  const t = cents(target);
  const a = cents(achieved);
  return {
    target: t,
    achieved: a,
    remaining: Math.max(0, cents(t - a)),
    percent: Math.round((a / t) * 100),
  };
}

module.exports = { readMonthSales, readTarget, evaluate, monthStart };
