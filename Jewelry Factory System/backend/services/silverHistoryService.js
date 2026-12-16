/**
 * London Fix history for the mail charts (read-only, SELECT only).
 *
 * Source: CostDB.dbo.Info_UpMatCurr (legacy table, written by the VB.NET system, never by this app).
 * Value: Londonfix (market price in USD per ounce, typed by hand by the staff; close to the Kitco price).
 * A day can have several rows (about 08:00, a re-save around 09:30, sometimes more): the LAST row of the day
 * is the value of that day.
 * Grouping happens here in Node, not in SQL (project rule: no calculations on the database).
 * Window anchor: the latest day with data on or before the mail date, so a test database whose
 * data ends earlier still draws a chart; the mail shows that last data date.
 */
const { getPool, sql } = require('../db');
const { queryWithDeadlockRetry } = require('../utils/deadlockRetry');

const TABLE = 'CostDB.dbo.Info_UpMatCurr';
const YEAR_DAYS = 365;

function shiftDay(day, delta) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

/**
 * @param {string} dateThai  mail date 'YYYY-MM-DD' (rows after this day are ignored)
 * @returns {Promise<null | { lastDay: string, days: { day: string, value: number }[] }>}
 *   days: one value per calendar day that has data, oldest first, covering the last 365 days
 */
async function getLondonFixHistory(dateThai) {
  const pool = await getPool();

  const latest = await queryWithDeadlockRetry(
    () => pool.request().input('mailDay', sql.VarChar(10), dateThai),
    `SELECT CONVERT(varchar(10), MAX(Modify_Datetime), 23) AS lastDay
       FROM ${TABLE} WITH (NOLOCK)
      WHERE Modify_Datetime < DATEADD(day, 1, CONVERT(date, @mailDay, 23))`,
    'silver history latest day',
  );
  const lastRowDay = latest.recordset[0] && latest.recordset[0].lastDay;
  if (!lastRowDay) return null;

  const rows = await queryWithDeadlockRetry(
    () => pool.request()
      .input('fromDay', sql.VarChar(10), shiftDay(lastRowDay, -(YEAR_DAYS - 1)))
      .input('toDay', sql.VarChar(10), lastRowDay),
    `SELECT CONVERT(varchar(10), Modify_Datetime, 23) AS day, Londonfix
       FROM ${TABLE} WITH (NOLOCK)
      WHERE Modify_Datetime >= CONVERT(date, @fromDay, 23)
        AND Modify_Datetime <  DATEADD(day, 1, CONVERT(date, @toDay, 23))
      ORDER BY Modify_Datetime, Idenrify`,
    'silver history rows',
  );

  // Rows arrive oldest first, so the last valid row of each day wins.
  const byDay = new Map();
  for (const row of rows.recordset) {
    const value = Number.parseFloat(row.Londonfix);
    if (Number.isFinite(value) && value > 0) byDay.set(row.day, value);
  }
  const days = [...byDay.entries()].map(([day, value]) => ({ day, value })).sort((a, b) => a.day.localeCompare(b.day));
  if (!days.length) return null;
  return { lastDay: days[days.length - 1].day, days };
}

module.exports = { getLondonFixHistory, shiftDay, YEAR_DAYS };
