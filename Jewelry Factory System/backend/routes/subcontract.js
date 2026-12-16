/**
 * Route:        GET /api/subcontract/aging
 * Page/Menu:    Subcontract Management > Aging Report (menu id `sub-aging`, group `subcontract`) — admin + VMD
 * Description:  Work sent to external subcontractors and not yet fully received back: one row per open
 *               send-document line, with its age (days since the send date) and days past the due date.
 * Data boundary: 100% READ-ONLY. SELECT ... WITH (NOLOCK) only (the legacy SB_Gen_* procedures need 7
 *               parameters, so they are not called). External vendors only: SBSenHD.DocuType = 'SUB'
 *               ('EMP' is work sent to in-house staff). Open quantity = SubQty - RecQty (the send line keeps
 *               its running received total). The due date is the header DueDate (the line DueDate is empty).
 *               Live data, no cache. Ageing buckets are counted in the browser from these rows.
 * Design:       docs/modules/subcontract.md
 */

const express = require('express');
const router = express.Router();
const { getPool, sql } = require('../db');
const { queryWithDeadlockRetry, isDeadlockError, DB_BUSY_MESSAGE } = require('../utils/deadlockRetry');

const DB = 'dbGeneration.dbo.';
const DEFAULT_MONTHS = 24;
const MAX_MONTHS = 60;
const MAX_ROWS = 5000; // safety cap; the 24-month default holds about 500 open lines

const trim = (s) => (s == null ? '' : String(s).trim());
const num = (n) => Number(n) || 0;
const ymdOf = (d) => (d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null);

/** Server-local calendar date as YYYY-MM-DD. */
function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addDays(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Whole days from `b` to `a` (a - b), both YYYY-MM-DD. */
function diffDays(a, b) {
  const [ya, ma, da] = a.split('-').map(Number);
  const [yb, mb, db] = b.split('-').map(Number);
  return Math.round((Date.UTC(ya, ma - 1, da) - Date.UTC(yb, mb - 1, db)) / 86400000);
}

/** Same day, `months` months earlier (day clamped to the target month length). */
function monthsAgo(ymd, months) {
  const [y, m, d] = ymd.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 - months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}

// ─── Aging: open lines on external send documents ───────────────────────────────
router.get('/aging', async (req, res) => {
  const t0 = Date.now();
  try {
    const months = Math.min(Math.max(parseInt(req.query.months, 10) || DEFAULT_MONTHS, 1), MAX_MONTHS);
    const today = localToday();
    const from = monthsAgo(today, months);
    const tomorrow = addDays(today, 1); // documents dated in the future are bad data: leave them out

    const pool = await getPool();
    const build = () => pool.request()
      .input('from', sql.Date, from)
      .input('tomorrow', sql.Date, tomorrow)
      .input('maxRows', sql.Int, MAX_ROWS + 1);

    // Open lines (sent quantity not yet received back)
    const linesSql = `
      SELECT TOP (@maxRows)
        RTRIM(h.DocuNo) AS DocuNo, h.DocuDate, h.DueDate, RTRIM(h.SubCode) AS SubCode,
        RTRIM(h.DocuStatus) AS DocuStatus, d.ListNo,
        RTRIM(d.ItemNo) AS ItemNo, RTRIM(d.ItemType) AS ItemType, RTRIM(d.ItemMat) AS ItemMat,
        RTRIM(d.OrdNo) AS OrdNo, RTRIM(d.WorkNo) AS WorkNo, RTRIM(d.SubUnit) AS SubUnit,
        ISNULL(d.SubQty, 0) AS SubQty, ISNULL(d.RecQty, 0) AS RecQty
      FROM ${DB}SBSenHD h WITH (NOLOCK)
      JOIN ${DB}SBSenDT d WITH (NOLOCK) ON d.SBSenID = h.SBSenID
      WHERE h.DocuType = 'SUB'
        AND h.DocuDate >= @from AND h.DocuDate < @tomorrow
        AND ISNULL(d.SubQty, 0) - ISNULL(d.RecQty, 0) > 0
      ORDER BY h.DocuDate, h.DocuNo, d.ListNo`;
    const linesResult = await queryWithDeadlockRetry(build, linesSql, 'subcontract aging lines');

    // Vendor names (small master table, joined in memory so a duplicate code can never double a line)
    const vendorResult = await queryWithDeadlockRetry(
      () => pool.request(),
      `SELECT RTRIM(SubCode) AS SubCode, RTRIM(SubName) AS SubName FROM ${DB}GMSub WITH (NOLOCK)`,
      'subcontract vendors',
    );
    const names = new Map();
    for (const v of vendorResult.recordset) if (!names.has(v.SubCode)) names.set(v.SubCode, trim(v.SubName));

    const truncated = linesResult.recordset.length > MAX_ROWS;
    const rows = linesResult.recordset.slice(0, MAX_ROWS).map((r) => {
      const sent = ymdOf(r.DocuDate);
      const due = ymdOf(r.DueDate);
      const subQty = num(r.SubQty);
      const recQty = num(r.RecQty);
      return {
        docNo: r.DocuNo,
        listNo: r.ListNo,
        sentDate: sent,
        dueDate: due,
        ageDays: sent ? Math.max(diffDays(today, sent), 0) : 0,
        overdueDays: due ? Math.max(diffDays(today, due), 0) : 0,
        vendorCode: trim(r.SubCode),
        vendorName: names.get(trim(r.SubCode)) || '',
        itemNo: r.ItemNo,
        itemType: r.ItemType,
        itemMat: r.ItemMat,
        ordNo: r.OrdNo,
        workNo: r.WorkNo,
        unit: r.SubUnit,
        status: r.DocuStatus,
        sentQty: subQty,
        receivedQty: recQty,
        openQty: Math.round((subQty - recQty) * 1000) / 1000,
      };
    });

    console.log(`📦 [SUBCONTRACT AGING] ${rows.length} open lines (${months} months) in ${Date.now() - t0}ms`);
    res.json({
      ok: true,
      data: { asOf: new Date().toISOString(), today, from, months, truncated, rows },
    });
  } catch (err) {
    console.error('❌ [SUBCONTRACT AGING]', err.message);
    if (isDeadlockError(err)) return res.status(503).json({ ok: false, error: DB_BUSY_MESSAGE });
    res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
