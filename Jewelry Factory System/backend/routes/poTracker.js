// ═══════════════════════════════════════════════════════════════════════════════
// 📌 MODULE: Production Orders / PO Tracker (routes/poTracker.js)
// ═══════════════════════════════════════════════════════════════════════════════
// Handles data fetching and updates for the Production Order tracking system.
// This file serves the main "PO Tracker" module in the frontend.
//
// ⚠️ MIXED DATA FETCHING:
//    - The main listing endpoint (`GET /`) uses Legacy Stored Procedures.
//    - The detail/grouping endpoints query the DB directly (OrdHD/OrdDT).
// ═══════════════════════════════════════════════════════════════════════════════

const express = require('express');
const router = express.Router();
const { getPool, sql } = require('../db');

// Note: base64 photos (VARBINARY from GMItemPhoto) are no longer used. Every photo is served from
// the network path through the Photo Bridge (/api/photos/ps|cad/:itemNo); the page builds the URL
// from the ItemNo. The SP list returns SampleItemNo (one representative ItemNo per row) instead of image data.

// --- helper: calculate pending quantities following legacy Stored Procedure ---
function computePendingProcessQuantities(r, isAliased = false) {
  const itemQty = Number(isAliased ? r.Qty : r.ItemQty) || 0;

  const stoneQty = Number(r.StoneQty) || 0;
  const fitQty = Number(isAliased ? r.FindingQty : r.FitQty) || 0;
  const wijQty = Number(isAliased ? r.WaxQty : r.WijQty) || 0;
  const wstQty = Number(isAliased ? r.WaxSetQty : r.WstQty) || 0;
  const castQty = Number(r.CastQty) || 0;
  const controlQty = Number(r.ControlQty) || 0;
  const grindQty = Number(r.GrindQty) || 0;
  const polishQty = Number(r.PolishQty) || 0;
  const plateQty = Number(isAliased ? r.PlatingQty : r.PlateQty) || 0;
  const qcQty = Number(isAliased ? r.FQCQty : r.QCQty) || 0;
  const exportQty = Number(isAliased ? r.GroupQty : r.ExportQty) || 0;
  const finishQty = Number(r.FinishQty) || 0;

  const epoxQty = Number(r.EpoxQty) || 0;
  const filQty = Number(isAliased ? r.FilingQty : r.FilQty) || 0;
  const solQty = Number(r.SolderQty || r.SolQty) || 0;
  const setQty = Number(r.SetQty) || 0;
  const pqcQty = Number(isAliased ? r.PQCQty : r.QPQty) || 0;
  const assemQty = Number(r.AssemQty) || 0;
  const packQty = Number(r.PackQty) || 0;

  // Stored Procedure formulas
  const stonePen = stoneQty - itemQty;
  const fitPen = fitQty - itemQty;
  const wijPen = wijQty - itemQty;
  const wstPen = (wijQty === itemQty ? wstQty - wijQty : wstQty - itemQty);
  const castPen = (wijQty === itemQty ? castQty - wijQty : castQty - itemQty);
  const controlPen = controlQty - itemQty;
  const grindPen = (castQty === itemQty ? grindQty - castQty : grindQty - itemQty);
  const polishPen = (grindQty === itemQty ? polishQty - grindQty : polishQty - itemQty);
  const platePen = (polishQty === itemQty ? plateQty - polishQty : plateQty - itemQty);
  const qcPen = (plateQty === itemQty ? qcQty - plateQty : qcQty - itemQty);

  const epoxPen = epoxQty - itemQty;
  const filPen = filQty - itemQty;
  const solPen = solQty - itemQty;
  const setPen = setQty - itemQty;
  const pqcPen = pqcQty - itemQty;
  const assemPen = assemQty - itemQty;
  const packPen = packQty - itemQty;

  const balPen = exportQty - itemQty;
  const finishPen = finishQty - itemQty;

  return {
    StoneQty: stonePen,
    FindingQty: fitPen,
    WaxQty: wijPen,
    WaxSetQty: wstPen,
    CastQty: castPen,
    ControlQty: controlPen,
    GrindQty: grindPen,
    PolishQty: polishPen,
    PlatingQty: platePen,
    FQCQty: qcPen,
    EpoxQty: epoxPen,
    FilingQty: filPen,
    SolderQty: solPen,
    SetQty: setPen,
    PQCQty: pqcPen,
    AssemQty: assemPen,
    PackQty: packPen,
    GroupQty: exportQty,
    BalQty: balPen,
    ExportQty: exportQty,
    FinishQty: finishQty,
  };
}

// --- In-Memory Cache + Request Coalescing ---
const cache = new Map();
const inFlight = new Map();

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

// Cache disabled: PO Tracker data is always read live from the database
function getCached(key) {
  return null;
}
function setCached(key, data) {
  // Nothing is kept in memory
}

// === "All Dates" recount (2026-12-01) ==========================================
// PC_Show_OrdTrack_Sum_All sums quantities and lists orders by PONo + OrdKind + OrdMat only, so
// (1) every row of a PO split by customer / ship-to / Cust Due carries the whole PO total (Total Qty
// counted again per row) and (2) a row's Order No. list holds other customers' orders of the same PO.
// The other four SPs group by CustCode + CustDueDate + PONo + OrdKind + OrdMat + CustMultiAddr.
// Here: one read-only SELECT with the same filters as _All (Order Date range, its prefix set, closed
// orders included) grouped by those six keys; the web replaces the row's quantities and Order No.
// list with it. The SP is untouched (the legacy app does not call _All). On error: SP values stay.
const ALL_DATES_QTY_FIELDS = [
  'SumItem', 'SumQty', 'StonePenQty', 'FitPenQty', 'WijPenQty', 'WstPenQty', 'CastPenQty',
  'ControlPenQty', 'GrindPenQty', 'PolishPenQty', 'PlatePenQty', 'QCPenQty',
  'UnFinishQty', 'FinishQty', 'ExportQty', 'BalQty', 'SumAmnt',
];

// Same six keys as the Node grouping below; OrdKind as the SP returns it (NEW -> New, else Replen)
function rowKey(r) {
  const kind = String(r.OrdKind ?? '').trim();
  const kindLabel = kind === 'New' || kind.toUpperCase() === 'NEW' ? 'New' : 'Replen';
  const due = r.CustDueDate ? new Date(r.CustDueDate).toISOString() : '';
  return [r.CustCode, r.PONo, kindLabel, r.CustMultiAddr, r.OrdMat].map(v => String(v ?? '').trim()).join('|') + '|' + due;
}

async function recountAllDatesRows(pool, startDate, endDate) {
  try {
    const t0 = Date.now();
    const q = pool.request();
    q.input('FromDate', sql.DateTime, startDate);
    q.input('ToDate', sql.DateTime, endDate);
    // One row per order (sums of its lines, same expressions as the SPs); rolled up per row in Node
    const result = await q.query(`
      SELECT h.OrdNo, h.CustCode, h.CustDueDate, h.PONo, h.OrdKind, h.OrdMat, h.CustMultiAddr,
        COUNT(d.ItemNo) AS SumItem,
        SUM(d.ItemQty) AS SumQty,
        SUM(ISNULL(d.StoneQty, 0) - ISNULL(d.ItemQty, 0)) AS StonePenQty,
        SUM(ISNULL(d.FitQty, 0) - ISNULL(d.ItemQty, 0)) AS FitPenQty,
        SUM(ISNULL(d.WijQty, 0) - ISNULL(d.ItemQty, 0)) AS WijPenQty,
        SUM(CASE WHEN d.WijQty = d.ItemQty THEN ISNULL(d.WstQty, 0) - ISNULL(d.WijQty, 0) ELSE ISNULL(d.WstQty, 0) - ISNULL(d.ItemQty, 0) END) AS WstPenQty,
        SUM(CASE WHEN d.WijQty = d.ItemQty THEN ISNULL(d.CastQty, 0) - ISNULL(d.WijQty, 0) ELSE ISNULL(d.CastQty, 0) - ISNULL(d.ItemQty, 0) END) AS CastPenQty,
        SUM(ISNULL(d.ControlQty, 0) - ISNULL(d.ItemQty, 0)) AS ControlPenQty,
        SUM(CASE WHEN d.CastQty = d.ItemQty THEN ISNULL(d.GrindQty, 0) - ISNULL(d.CastQty, 0) ELSE ISNULL(d.GrindQty, 0) - ISNULL(d.ItemQty, 0) END) AS GrindPenQty,
        SUM(CASE WHEN d.GrindQty = d.ItemQty THEN ISNULL(d.PolishQty, 0) - ISNULL(d.GrindQty, 0) ELSE ISNULL(d.PolishQty, 0) - ISNULL(d.ItemQty, 0) END) AS PolishPenQty,
        SUM(CASE WHEN d.PolishQty = d.ItemQty THEN ISNULL(d.PlateQty, 0) - ISNULL(d.PolishQty, 0) ELSE ISNULL(d.PlateQty, 0) - ISNULL(d.ItemQty, 0) END) AS PlatePenQty,
        SUM(CASE WHEN d.PlateQty = d.ItemQty THEN ISNULL(d.QCQty, 0) - ISNULL(d.PlateQty, 0) ELSE ISNULL(d.QCQty, 0) - ISNULL(d.ItemQty, 0) END) AS QCPenQty,
        SUM(ISNULL(d.FinishQty, 0) - ISNULL(d.ItemQty, 0)) AS UnFinishQty,
        SUM(ISNULL(d.FinishQty, 0)) AS FinishQty,
        SUM(ISNULL(d.ExportQty, 0)) AS ExportQty,
        SUM(ISNULL(d.ExportQty, 0) - ISNULL(d.ItemQty, 0)) AS BalQty,
        SUM(d.ItemExchAmnt) AS SumAmnt
      FROM OrdHD h WITH (NOLOCK)
      LEFT JOIN OrdDT d WITH (NOLOCK) ON d.OrdNo = h.OrdNo
      WHERE h.OrdDate BETWEEN @FromDate AND @ToDate
        AND SUBSTRING(h.OrdNo, 1, 3) IN ('BBC','BBQ','BBP','BBK','BBS','BBE','BBL','BBR','BBT')
        AND h.OrdNo <> ''
      GROUP BY h.OrdNo, h.CustCode, h.CustDueDate, h.PONo, h.OrdKind, h.OrdMat, h.CustMultiAddr
    `);

    const byRow = new Map();
    result.recordset.forEach(o => {
      const key = rowKey(o);
      let row = byRow.get(key);
      if (!row) {
        row = { sums: Object.fromEntries(ALL_DATES_QTY_FIELDS.map(f => [f, 0])), ords: new Set() };
        byRow.set(key, row);
      }
      ALL_DATES_QTY_FIELDS.forEach(f => { row.sums[f] += Number(o[f]) || 0; });
      row.ords.add(String(o.OrdNo).trim());
    });
    byRow.forEach(row => {
      row.sums.SumAmnt = Math.round(row.sums.SumAmnt * 100) / 100; // float sums vary with row order
      row.sums.ExpPct = row.sums.SumQty > 0 ? Math.round((row.sums.ExportQty / row.sums.SumQty) * 100) : 0;
      row.ords = [...row.ords].sort();
    });
    console.log(`[ALL DATES] recount: ${result.recordset.length} orders -> ${byRow.size} rows (${Date.now() - t0} ms)`);
    return byRow;
  } catch (err) {
    console.error('❌ [POTracker] All Dates recount failed, using the SP values:', err.message);
    return null;
  }
}

// === GET /api/orders =========================================================
router.get('/', async (req, res) => {
  try {
    const pool = await getPool();
    const { dateFrom, dateTo, dateType, status, noCache } = req.query;
    const statusFilter = status || 'pending'; // default to pending if not specified

    // Default range: 7 months back -> today
    const defaultFrom = new Date(); defaultFrom.setMonth(defaultFrom.getMonth() - 7);
    const defaultTo = new Date(); defaultTo.setMonth(defaultTo.getMonth() + 0);

    const startDate = dateFrom ? new Date(dateFrom) : defaultFrom;
    const endDate = dateTo ? new Date(dateTo) : defaultTo;


    // --- 1. Pick the SP name first (it is part of the in-flight key) ---
    // SP name mapping: accepts every value of the frontend Date dropdown
    let spName = 'dbo.PC_Show_OrdTrack_Sum_OrdDate';
    if (dateType === 'Due Date' || dateType === 'DueDate' || dateType === 'Factory Due Date') {
      spName = 'dbo.PC_Show_OrdTrack_Sum_DueDate';
    } else if (dateType === 'Cust Due Date' || dateType === 'CustDueDate') {
      spName = 'dbo.PC_Show_OrdTrack_Sum_CustDueDate';
    } else if (dateType === 'Finish Date' || dateType === 'FinDate') {
      spName = 'dbo.PC_Show_OrdTrack_Sum_FinDate';
    } else if (dateType === 'All' || dateType === 'All Dates') {
      spName = 'dbo.PC_Show_OrdTrack_Sum_All';
    } else if (dateType === 'Order Date' || !dateType) {
      spName = 'dbo.PC_Show_OrdTrack_Sum_OrdDate';
    }

    const cacheKey = `${spName}|${startDate.toISOString().slice(0, 10)}|${endDate.toISOString().slice(0, 10)}`;

    // 1) Cache hit - return immediately
    if (!noCache) {
      const cached = getCached(cacheKey);
      if (cached) {
        console.log(`[CACHE HIT] ${cacheKey} (${cached.length} rows)`);
        return res.json({ ok: true, data: cached, count: cached.length, cached: true });
      }
    }

    // 2) In-flight check
    if (inFlight.has(cacheKey)) {
      console.log(`[IN-FLIGHT] waiting: ${cacheKey}`);
      const data = await inFlight.get(cacheKey);
      return res.json({ ok: true, data, count: data.length, cached: 'coalesced' });
    }

    // 3) Execute Stored Procedure
    const fetchPromise = (async () => {
      console.log(`[EXEC SP] ${spName} (${startDate.toLocaleDateString()} - ${endDate.toLocaleDateString()})`);
      const request = pool.request();

      // === [Stored Procedure parameters (the 2 baseline parameters)] ===
      // 1) FromDate -> @FromDate in the SP (start of the date range)
      request.input('FromDate', sql.DateTime, startDate);
      // 2) ToDate -> @ToDate in the SP (end of the date range)
      request.input('ToDate', sql.DateTime, endDate);

      const result = await request.execute(spName);

      let rawData = result.recordset || [];

      // Row photo (SampleItemNo) = the first line the Order Detail shows for that row (2026-11-27).
      // Detail lists the row's orders by OrdNo, then OrdLineNo, so here: first ItemNo of each order,
      // then the smallest OrdNo of the row that has one. Read-only SELECT, the SP is untouched.
      // (Before: MIN(ItemNo) over every order with the same PONo, so it could be an item the Detail
      // never shows, and every row of a PO split by metal / ship-to / due date got the same photo.)
      const uniquePos = Array.from(new Set(rawData.map(r => r.PONo).filter(p => p && p !== 'Group PO By ShipTo')));
      const firstItemByOrd = new Map();
      // PO2 per order from OrdHD.EXNo: the SP returns one PO2 per row (or none) even when the row's
      // orders carry several, e.g. N098 "PM SAMPLE" (41 orders, SP PO2 empty). Same SELECT as the photo.
      const po2ByOrd = new Map();
      if (uniquePos.length > 0) {
        try {
          for (let i = 0; i < uniquePos.length; i += 400) {
            const batch = uniquePos.slice(i, i + 400);
            const q = pool.request();
            const inClause = batch.map((p, idx) => {
              const param = `po_${idx}`;
              q.input(param, sql.NVarChar, p);
              return `@${param}`;
            }).join(',');
            const itemRes = await q.query(`
              SELECT x.OrdNo, x.EXNo, x.ItemNo
              FROM (
                SELECT h.OrdNo, h.EXNo, d.ItemNo,
                  ROW_NUMBER() OVER (
                    PARTITION BY h.OrdNo
                    ORDER BY CASE WHEN ISNULL(d.ItemNo, '') = '' THEN 1 ELSE 0 END, d.OrdLineNo, d.ItemNo
                  ) AS rn
                FROM OrdHD h WITH (NOLOCK)
                LEFT JOIN OrdDT d WITH (NOLOCK) ON d.OrdNo = h.OrdNo
                WHERE h.PONo IN (${inClause})
              ) x
              WHERE x.rn = 1
            `);
            itemRes.recordset.forEach(row => {
              const ordNo = String(row.OrdNo || '').trim();
              if (ordNo && row.ItemNo && !firstItemByOrd.has(ordNo)) {
                firstItemByOrd.set(ordNo, row.ItemNo);
              }
              const po2 = String(row.EXNo || '').trim();
              if (ordNo && po2 && !po2ByOrd.has(ordNo)) {
                po2ByOrd.set(ordNo, po2);
              }
            });
          }
        } catch (err) {
          console.error('❌ [POTracker] Could not load SampleItemNo mapping:', err.message);
        }
      }

      // === [Group rows in Node.js] ===
      // 2. Merge the SP rows by 5 keys + Cust Due (Cust, PO, Type, Ship To, Metal, Cust Due Date)
      const groupedMap = new Map();
      // PO2 (EXNo): every PO2 of the row's orders is kept and joined like OrdNo, so the PO filter and
      // search find each one. From OrdHD per order (po2ByOrd); the SP's own value is the fallback.
      const splitNos = (v) => (v ? String(v).split('/').map(x => x.trim()).filter(Boolean) : []);

      rawData.forEach(r => {
        // 6-part key (CustDueDate included so rows with different due dates are not merged together)
        const key = `${r.CustCode}|${r.PONo}|${r.OrdKind}|${r.CustMultiAddr}|${r.OrdMat}|${r.CustDueDate || ''}`;

        if (!groupedMap.has(key)) {
          // First row for this key: start a new group
          groupedMap.set(key, {
            ...r,
            OrdNos: new Set(r.OrdNo ? r.OrdNo.split('/').map(x => x.trim()) : []),
            EXNos: new Set(splitNos(r.EXNo))
          });
        } else {
          // Key seen before: merge into the existing group
          const existing = groupedMap.get(key);

          if (r.OrdNo) {
            r.OrdNo.split('/').forEach(x => existing.OrdNos.add(x.trim()));
          }
          splitNos(r.EXNo).forEach(x => existing.EXNos.add(x));

          // Quantity fields
          const qtyFields = [
            'SumItem', 'SumQty', 'StonePenQty', 'FitPenQty', 'WijPenQty',
            'WstPenQty', 'CastPenQty', 'ControlPenQty', 'GrindPenQty',
            'PolishPenQty', 'PlatePenQty', 'QCPenQty', 'UnFinishQty',
            'FinishQty', 'ExportQty', 'BalQty', 'SumAmnt'
          ];
          qtyFields.forEach(f => {
            // Take the SP's pre-aggregated totals as they are (adding them would double count when the SP repeats a row for each DueDate)
            existing[f] = r[f] || 0;
          });

          // Recompute the export percentage
          if (existing.SumQty > 0) {
            existing.ExpPct = Math.round((existing.ExportQty / existing.SumQty) * 100);
          }

          // Keep the earliest DueDate
          if (r.DueDate && (!existing.DueDate || new Date(r.DueDate) < new Date(existing.DueDate))) {
            existing.DueDate = r.DueDate;
          }
          if (r.CustDueDate && (!existing.CustDueDate || new Date(r.CustDueDate) < new Date(existing.CustDueDate))) {
            existing.CustDueDate = r.CustDueDate;
          }

        }
      });

      // "All Dates" only: recount each row like the other four SPs (see recountAllDatesRows)
      const allDatesCounts = spName === 'dbo.PC_Show_OrdTrack_Sum_All'
        ? await recountAllDatesRows(pool, startDate, endDate)
        : null;

      // 3. Back to a plain array for React (SampleItemNo passes through ...rest; the frontend builds the photo URL)
      const data = Array.from(groupedMap.values()).map(r => {
        const { OrdNos, EXNos, ItemPhoto, ...rest } = r;
        const recount = allDatesCounts ? allDatesCounts.get(rowKey(r)) : null;
        if (recount) Object.assign(rest, recount.sums);
        // Row photo: first order of the row (Detail order) that has an item
        const ordList = recount ? [...recount.ords] : Array.from(OrdNos).filter(Boolean);
        const sortedOrds = [...ordList].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        const firstOrd = sortedOrds.find(o => firstItemByOrd.has(o));
        const po2List = Array.from(new Set(sortedOrds.map(o => po2ByOrd.get(o)).filter(Boolean)));
        return {
          ...rest,
          SampleItemNo: firstOrd ? firstItemByOrd.get(firstOrd) : (rest.SampleItemNo || null),
          OrdNo: ordList.join('/ '),
          EXNo: po2List.length > 0 ? po2List.join('/ ') : (EXNos.size > 0 ? Array.from(EXNos).join('/ ') : (rest.EXNo || null)),
        };
      });
      // === [END ADDED] ===
      setCached(cacheKey, data);
      console.log(`[EXEC SP] Done: ${data.length} rows - cached`);
      return data;
    })();

    inFlight.set(cacheKey, fetchPromise);
    try {
      const data = await fetchPromise;
      res.json({ ok: true, data, count: data.length });
    } finally {
      inFlight.delete(cacheKey);
    }

  } catch (err) {
    console.error('[API ERROR]:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});


// === Helper to build detail filters from query params ===
function buildDetailFilters(reqQuery, sqlReq, isSinglePo = false) {
  const { dateFrom, dateTo, dateType, status, prefix } = reqQuery;
  let filters = '';

  // 1. Date Filter
  if (dateFrom && dateTo && dateType && dateType !== 'All') {
    let dateCol = 'h.OrdDate';
    if (dateType === 'Due Date') dateCol = 'h.DueDate';
    else if (dateType === 'Cust Due Date') dateCol = 'h.CustDueDate';
    else if (dateType === 'Finish Date') dateCol = 'h.FinDate';

    filters += ` AND ${dateCol} BETWEEN @dateFrom AND @dateTo`;
    sqlReq.input('dateFrom', reqQuery.dateFrom); // Note: using input with implicit type is fine for simple strings/dates, or we can use sql.DateTime
    sqlReq.input('dateTo', reqQuery.dateTo);
  }

  // 2. Prefix Filter, same as the SPs: _All uses the wider prefix set (adds BBQ/BBK), the other date types the narrow one
  if (prefix && prefix !== 'ALL') {
    filters += ` AND SUBSTRING(h.OrdNo, 1, 3) = @prefix`;
    sqlReq.input('prefix', prefix);
  } else if (dateType === 'All') {
    filters += ` AND SUBSTRING(h.OrdNo, 1, 3) IN ('BBC','BBQ','BBP','BBK','BBS','BBE','BBL','BBR','BBT')`;
  } else {
    filters += ` AND SUBSTRING(h.OrdNo, 1, 3) IN ('BBC','BBS','BBE','BBL','BBR','BBT','BBP')`;
  }

  // 3. Status Filter
  const filterStatus = (status || 'PENDING').toUpperCase();
  if (filterStatus === 'PENDING') {
    filters += ` AND h.CloseStatus <> 'Y'`;
  } else if (filterStatus === 'FINISH') {
    filters += ` AND h.CloseStatus = 'Y'`;
  } else if (filterStatus === 'EXPORT') {
    filters += ` AND h.OrdStatus = 'E'`;
  }

  // 4. Default Exclusions
  filters += ` AND h.PONo NOT IN ('','TOP','Test','Testing','Stock','STOCK')`;

  if (isSinglePo) {
    filters += ` AND h.CustCode NOT IN ('N008','N044','N048','N066','N067','N068','N069','N070','N071','N072','N073','N074','N075')`;
  }

  return filters;
}

// === GET /api/orders/group/:cust/:addr/:kind/:mat/:duedate ===
router.get('/group/:cust/:addr/:kind/:mat/:duedate', async (req, res) => {
  try {
    const pool = await getPool();
    const { cust, addr, kind, mat, duedate } = req.params;
    const decodedAddr = addr === '-' ? null : decodeURIComponent(addr);
    const decodedKind = kind === '-' ? null : decodeURIComponent(kind);

    console.log(`[GET /api/orders/group] Fetching for ${cust} at ${decodedAddr}`);

    const sqlReq = pool.request()
      .input('cust', sql.NVarChar, cust)
      .input('addr', sql.NVarChar, decodedAddr)
      .input('kind', sql.NVarChar, decodedKind)
      .input('mat', sql.NVarChar, mat === '-' ? null : mat)
      .input('duedate', sql.DateTime, duedate === '-' ? null : duedate);

    let poFilter = '';
    if (req.query.po !== undefined) {
      const decodedPo = decodeURIComponent(String(req.query.po));
      if (decodedPo === 'Group PO By ShipTo') {
        poFilter = `
          AND h.PONo IN (
            SELECT PONo
            FROM OrdHD WITH (NOLOCK)
            WHERE CustCode = h.CustCode
            GROUP BY PONo
            HAVING COUNT(OrdNo) = 1
          )
        `;
      } else {
        poFilter = ' AND ISNULL(h.PONo, \'\') = @po';
        sqlReq.input('po', sql.NVarChar, decodedPo);
      }
    }

    const extraFilters = buildDetailFilters(req.query, sqlReq, false);

    const result = await sqlReq.query(`
        SELECT
          h.OrdMaker,
          h.OrdNo, h.OrdDate, h.DueDate, h.CustDueDate, h.CustQCDate,
          h.CustCode, c.CustName, h.PONo, h.OrdMat, h.OrdStatus, h.CloseStatus, h.OrdKind,
          h.SumOrdQty AS TotalQty, h.SumOrdAmnt AS TotalAmount, h.CurrCode,
          h.CustMultiAddr, c.SalesName AS Sales,
          h.ExpInvNo, h.CenInvNo, h.ExpInvDate, h.CenInvDate, h.ExpAWBNo, h.CenAWBNo,
          d.OrdLineNo, d.ItemNo, d.ItemDesc, d.ItemMat, d.ItemSize,
          d.ItemStone, d.ItemPlate, d.ItemCust, d.ItemRemark,
          d.ItemQty, d.ItemPrice, d.ItemAmnt,
          d.SilverWeight AS ItemSilverWt, d.ItemWeight AS ItemFinishWt,
          d.FinishQty, d.FinishStatus, d.ItemStatus,
          d.StoneQty, d.FitQty, d.WijQty, d.WstQty,
          d.CastQty, d.FCastStatus, d.GrindQty, d.FGrindStatus,
          d.EpoxQty, d.FEpoxStatus, d.FilQty, d.SolQty,
          d.ControlQty, d.SetQty, d.FSetStatus,
          d.PolishQty, d.FPolishStatus, d.QPQty, d.FQPStatus,
          d.PlateQty, d.FPlateStatus, d.AssemQty, d.FAssemStatus,
          d.QCQty, d.FQCStatus, d.PackQty, d.FPackStatus,
          d.ExportQty,
          d.Recvmark, d.Enamark, d.Crysmark, d.Assemmark,
          d.Shelfmark, d.Packmark, d.Prodmark
        FROM OrdHD h WITH (NOLOCK)
        LEFT JOIN GMCust c WITH (NOLOCK) ON c.CustCode = h.CustCode
        LEFT JOIN OrdDT d WITH (NOLOCK) ON d.OrdNo = h.OrdNo
        WHERE h.CustCode = @cust
          AND ISNULL(h.CustMultiAddr, '') = ISNULL(@addr, '')
          AND (
            (@kind = 'Replen' AND h.OrdKind <> 'NEW') OR
            (@kind = 'New' AND h.OrdKind = 'NEW') OR
            (ISNULL(h.OrdKind, '') = ISNULL(@kind, ''))
          )
          AND ISNULL(h.OrdMat, '') = ISNULL(@mat, '')
          AND (
            (@duedate IS NULL AND h.CustDueDate IS NULL) OR
            (CAST(h.CustDueDate AS DATE) = CAST(@duedate AS DATE))
          )
          ${poFilter}
          ${extraFilters}
        ORDER BY h.OrdNo, d.OrdLineNo
      `);

    if (result.recordset.length === 0)
      return res.status(404).json({ ok: false, error: 'Group data not found' });

    // Aggregate Header: summed from the real OrdDT lines (same as the SP, which uses SUM(OrdDT.ItemQty))
    const first = result.recordset[0];
    const uniqueOrds = new Set();
    const uniquePOs = new Set();
    let sumQty = 0, sumAmnt = 0;
    result.recordset.forEach(r => {
      uniqueOrds.add(r.OrdNo);
      if (r.PONo) uniquePOs.add(r.PONo.trim());
      sumQty += (r.ItemQty || 0);     // OrdDT.ItemQty (real line qty), not OrdHD.SumOrdQty
      sumAmnt += (r.ItemAmnt || 0);   // OrdDT.ItemAmnt (real line amount), not OrdHD.SumOrdAmnt
    });

    const header = {
      PONo: req.query.po ? decodeURIComponent(req.query.po) : (uniquePOs.size > 0 ? 'Group PO By ShipTo' : ''),
      OrdNos: Array.from(uniqueOrds),
      OrdNo: first.OrdNo,
      OrdDate: first.OrdDate,
      DueDate: first.DueDate,
      CustCode: first.CustCode,
      CustName: first.CustName,
      OrdMat: first.OrdMat,
      OrdKind: first.OrdKind,
      TotalQty: sumQty,
      TotalAmount: sumAmnt,
      Destination: first.CustMultiAddr,
      Sales: first.Sales
    };

    const lines = result.recordset.map(r => {
      const p = computePendingProcessQuantities(r, false);
      return {
        OrdNo: r.OrdNo, LineNo: r.OrdLineNo, ItemNo: r.ItemNo,
        OrdKind: r.OrdKind, // NEW = New Order, anything else (REP) = Replen; shown in the Detail panel
        OrdStatus: r.OrdStatus, CloseStatus: r.CloseStatus, // which Status filters have lines (Detail greys out the empty ones)
        ItemDesc: r.ItemDesc, ItemMat: r.ItemMat, ItemSize: r.ItemSize,
        Stone: r.ItemStone, Plating: r.ItemPlate, CustItem: r.ItemCust,
        OrdRemark: r.ItemRemark,
        Qty: r.ItemQty, Price: r.ItemPrice, Amount: r.ItemAmnt,        SilverWt: r.ItemSilverWt, FinishWt: r.ItemFinishWt,
        FinishQty: p.FinishQty, FinishStatus: r.FinishStatus, ItemStatus: r.ItemStatus,
        OrdDate: r.OrdDate,
        DueDate: r.DueDate,
        QCDate: r.CustQCDate,
        CustDueDate: r.CustDueDate,
        Destination: r.CustMultiAddr,
        Sales: r.Sales,
        CustCode: r.CustCode, // Added
        PONo: r.PONo,
        PONo2: '', // Map this if available from DB
        InvoiceNo: r.ExpInvNo || r.CenInvNo || '',
        InvoiceDate: r.ExpInvDate || r.CenInvDate || '',
        AWB: r.ExpAWBNo || r.CenAWBNo || '',
        StoneQty: p.StoneQty, FindingQty: p.FindingQty,
        WaxQty: p.WaxQty, WaxSetQty: p.WaxSetQty,
        CastQty: p.CastQty, GrindQty: p.GrindQty,
        EpoxQty: p.EpoxQty, FilingQty: p.FilingQty, SolderQty: p.SolderQty,
        ControlQty: p.ControlQty, SetQty: p.SetQty,
        PolishQty: p.PolishQty, PQCQty: p.PQCQty,
        PlatingQty: p.PlatingQty, AssemQty: p.AssemQty,
        FQCQty: p.FQCQty, PackQty: p.PackQty,
        GroupQty: p.GroupQty, BalQty: p.BalQty, ExportQty: p.ExportQty,
        RecRemark: r.Recvmark, EnaRemark: r.Enamark,
        CryRemark: r.Crysmark, AsmRemark: r.Assemmark,
        ShfRemark: r.Shelfmark, PkRemark: r.Packmark, ProdRemark: r.Prodmark,
        GroupText: r.OrdMaker || '',
      };
    });

    res.json({ ok: true, header, lines, lineCount: lines.length, ordCount: uniqueOrds.size });
  } catch (err) {
    console.error('[API ERROR] group-detail:', err.message);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Note: GET /api/orders/photo/:itemNo (base64 from GMItemPhoto) is no longer used.
// Photos are served from the network path through /api/photos/ps|cad/:itemNo (Photo Bridge in server.js).

// === GET /api/orders/by-po/:poNo (MUST be BEFORE /:ordNo) ====================
router.get('/by-po/:poNo', async (req, res) => {
  try {
    const pool = await getPool();
    const poNo = decodeURIComponent(req.params.poNo);
    console.log('[GET /api/orders/by-po/' + poNo + ']');

    const sqlReq = pool.request().input('poNo', sql.NVarChar, poNo);
    const extraFilters = buildDetailFilters(req.query, sqlReq, true);

    const result = await sqlReq.query(`
        SELECT
          h.OrdMaker,
          h.OrdNo, h.OrdDate, h.DueDate, h.CustQCDate, h.CustDueDate,
          h.CustCode, c.CustName, c.SalesName AS Sales,
          h.PONo, h.OrdMat, h.OrdKind, h.OrdStatus, h.CloseStatus,
          h.SumOrdQty AS TotalQty, h.SumOrdAmnt AS TotalAmount, h.CurrCode,
          h.OrdWeek AS Week, h.CustMultiAddr AS Destination,
          d.OrdLineNo, d.ItemNo, d.ItemDesc, d.ItemMat, d.ItemSize,
          d.ItemStone AS Stone, d.ItemPlate AS Plating, d.ItemCust AS CustItem,
          d.ItemQty AS Qty, d.ItemPrice AS Price, d.ItemAmnt AS Amount,
          d.ItemRemark AS OrdRemark,
          d.SilverWeight AS SilverWt, d.ItemWeight AS FinishWt,
          d.FinishQty, d.FinishStatus, d.ItemStatus,
          d.StoneQty, d.FitQty AS FindingQty, d.WijQty AS WaxQty,
          d.WstQty AS WaxSetQty, d.CastQty, d.FCastStatus,
          d.GrindQty, d.FGrindStatus, d.EpoxQty, d.FEpoxStatus,
          d.FilQty AS FilingQty, d.PolishQty, d.FPolishStatus,
          d.SetQty, d.FSetStatus, d.PlateQty AS PlatingQty, d.FPlateStatus,
          d.AssemQty, d.FAssemStatus, d.QCQty AS FQCQty, d.FQCStatus,
          d.PackQty, d.FPackStatus, d.QPQty AS PQCQty, d.FQPStatus,
          d.ExportQty AS GroupQty, d.FinishQty AS BalQty,
          d.Recvmark AS RecRemark, d.Enamark AS EnaRemark,
          d.Crysmark AS CryRemark, d.Assemmark AS AsmRemark,
          d.Shelfmark AS ShfRemark, d.Packmark AS PkRemark,
          d.Prodmark AS ProdRemark
        FROM OrdHD h WITH (NOLOCK)
        LEFT JOIN GMCust c WITH (NOLOCK) ON c.CustCode = h.CustCode
        LEFT JOIN OrdDT d WITH (NOLOCK) ON d.OrdNo = h.OrdNo
        WHERE h.PONo = @poNo
        ${extraFilters}
        ORDER BY h.OrdNo, d.OrdLineNo
      `);

    if (result.recordset.length === 0)
      return res.status(404).json({ ok: false, error: 'PO not found' });

    // Aggregate Header: summed from the real OrdDT lines (same as the SP)
    const first = result.recordset[0];
    const uniqueOrds = new Set();
    let sumQty = 0, sumAmnt = 0;
    result.recordset.forEach(r => {
      uniqueOrds.add(r.OrdNo);
      sumQty += (r.Qty || 0);       // OrdDT.ItemQty (alias Qty), not OrdHD.SumOrdQty
      sumAmnt += (r.Amount || 0);    // OrdDT.ItemAmnt (alias Amount), not OrdHD.SumOrdAmnt
    });

    const header = {
      PONo: first.PONo, OrdNos: [...uniqueOrds], OrdNo: first.OrdNo,
      OrdDate: first.OrdDate, DueDate: first.DueDate,
      CustQCDate: first.CustQCDate, CustDueDate: first.CustDueDate,
      CustCode: first.CustCode, CustName: first.CustName,
      OrdMat: first.OrdMat, OrdKind: first.OrdKind,
      OrdStatus: first.OrdStatus, CloseStatus: first.CloseStatus,
      TotalQty: sumQty, TotalAmount: sumAmnt,
      CurrCode: first.CurrCode, Week: first.Week,
    };

    const lines = result.recordset.map(r => {
      const p = computePendingProcessQuantities(r, true);
      return {
        OrdNo: r.OrdNo, LineNo: r.OrdLineNo, ItemNo: r.ItemNo,
        OrdKind: r.OrdKind, // NEW = New Order, anything else (REP) = Replen; shown in the Detail panel
        OrdStatus: r.OrdStatus, CloseStatus: r.CloseStatus, // which Status filters have lines (Detail greys out the empty ones)
        ItemDesc: r.ItemDesc, ItemMat: r.ItemMat, ItemSize: r.ItemSize,
        Stone: r.Stone, Plating: r.Plating, CustItem: r.CustItem,
        OrdRemark: r.OrdRemark,
        Qty: r.Qty, Price: r.Price, Amount: r.Amount,        SilverWt: r.SilverWt, FinishWt: r.FinishWt,
        FinishQty: p.FinishQty, FinishStatus: r.FinishStatus, ItemStatus: r.ItemStatus,
        OrdDate: r.OrdDate,
        DueDate: r.DueDate,
        QCDate: r.CustQCDate,
        CustDueDate: r.CustDueDate,
        Destination: r.Destination,
        Sales: r.Sales,
        PONo: r.PONo,
        StoneQty: p.StoneQty, FindingQty: p.FindingQty,
        WaxQty: p.WaxQty, WaxSetQty: p.WaxSetQty,
        CastQty: p.CastQty, GrindQty: p.GrindQty,
        EpoxQty: p.EpoxQty, FilingQty: p.FilingQty, SolderQty: p.SolderQty,
        ControlQty: p.ControlQty, SetQty: p.SetQty,
        PolishQty: p.PolishQty, PQCQty: p.PQCQty,
        PlatingQty: p.PlatingQty, AssemQty: p.AssemQty,
        FQCQty: p.FQCQty, PackQty: p.PackQty,
        GroupQty: p.GroupQty, BalQty: p.BalQty, ExportQty: p.ExportQty,
        RecRemark: r.RecRemark, EnaRemark: r.EnaRemark,
        CryRemark: r.CryRemark, AsmRemark: r.AsmRemark,
        ShfRemark: r.ShfRemark, PkRemark: r.PkRemark, ProdRemark: r.ProdRemark,
        GroupText: r.OrdMaker || '',
      };
    });

    res.json({ ok: true, header, lines, lineCount: lines.length, ordCount: uniqueOrds.size });
  } catch (err) {
    console.error('[API ERROR] by-po:', err.message);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// === GET /api/orders/:ordNo ==================================================
router.get('/:ordNo', async (req, res) => {
  try {
    const pool = await getPool();
    const { ordNo } = req.params;
    console.log(`[GET /api/orders/${ordNo}] Fetching detail...`);

    // Handle "Group PO" case where ordNo is "BBC123/ BBC456"
    const ordList = ordNo.split('/').map(s => s.trim()).filter(Boolean);
    const request = pool.request();
    let whereClause = "";

    if (ordList.length > 1) {
      whereClause = `h.OrdNo IN (${ordList.map((_, i) => `@ord${i}`).join(',')})`;
      ordList.forEach((ord, i) => request.input(`ord${i}`, sql.NVarChar, ord));
    } else {
      // Single string: check OrdNo or PONo
      whereClause = `(h.OrdNo = @val OR h.PONo = @val)`;
      request.input('val', sql.NVarChar, ordList[0]);
    }

    const result = await request.query(`
        SELECT
          h.OrdMaker,
          h.OrdNo, h.OrdDate, h.DueDate, h.CustQCDate, h.CustDueDate,
          h.CustCode, c.CustName, c.SalesName AS Sales,
          h.PONo, h.OrdMat, h.OrdKind, h.OrdStatus, h.CloseStatus,
          h.SumOrdQty AS TotalQty, h.SumOrdAmnt AS TotalAmount, h.CurrCode,
          h.CustMultiAddr,
          d.OrdLineNo, d.ItemNo, d.ItemDesc, d.ItemMat, d.ItemSize,
          d.ItemStone, d.ItemPlate, d.ItemCust, d.ItemRemark,
          d.ItemQty, d.ItemPrice, d.ItemAmnt,
          d.SilverWeight AS ItemSilverWt, d.ItemWeight AS ItemFinishWt,
          d.FinishQty, d.FinishStatus, d.ItemStatus,
          d.StoneQty, d.FitQty, d.WijQty, d.WstQty,
          d.CastQty, d.FCastStatus, d.GrindQty, d.FGrindStatus,
          d.EpoxQty, d.FEpoxStatus, d.FilQty, d.SolQty,
          d.ControlQty, d.SetQty, d.FSetStatus,
          d.PolishQty, d.FPolishStatus, d.QPQty, d.FQPStatus,
          d.PlateQty, d.FPlateStatus, d.AssemQty, d.FAssemStatus,
          d.QCQty, d.FQCStatus, d.PackQty, d.FPackStatus,
          d.ExportQty,
          d.Recvmark, d.Enamark, d.Crysmark, d.Assemmark,
          d.Shelfmark, d.Packmark, d.Prodmark,
          h.ExpInvNo, h.CenInvNo, h.ExpInvDate, h.CenInvDate, h.ExpAWBNo, h.CenAWBNo
        FROM OrdHD h WITH (NOLOCK)
        LEFT JOIN GMCust c WITH (NOLOCK) ON c.CustCode = h.CustCode
        LEFT JOIN OrdDT d WITH (NOLOCK) ON d.OrdNo = h.OrdNo
        WHERE ${whereClause}
        ORDER BY h.OrdNo, d.OrdLineNo
      `);

    if (result.recordset.length === 0) {
      return res.status(404).json({ ok: false, error: 'Order not found' });
    }

    // Aggregate Header if multiple orders
    const first = result.recordset[0];

    // Sum up totals across unique orders
    const uniqueOrders = new Map();
    result.recordset.forEach(r => {
      if (!uniqueOrders.has(r.OrdNo)) {
        uniqueOrders.set(r.OrdNo, { qty: r.TotalQty || 0, amnt: r.TotalAmount || 0 });
      }
    });

    let sumTotalQty = 0;
    let sumTotalAmnt = 0;
    for (const v of uniqueOrders.values()) {
      sumTotalQty += v.qty;
      sumTotalAmnt += v.amnt;
    }

    const uniquePOs = new Set();
    result.recordset.forEach(r => {
      if (r.PONo) uniquePOs.add(r.PONo.trim());
    });

    const header = {
      OrdNo: ordList.length > 1 ? ordNo : first.OrdNo,
      OrdDate: first.OrdDate,
      DueDate: first.DueDate,
      CustCode: first.CustCode,
      CustName: first.CustName,
      PONo: ordList.length > 1 ? Array.from(uniquePOs).filter(Boolean).join(' / ') : first.PONo,
      OrdMat: first.OrdMat,
      OrdStatus: first.OrdStatus,
      CloseStatus: first.CloseStatus,
      TotalQty: sumTotalQty,
      TotalAmount: sumTotalAmnt,
      CurrCode: first.CurrCode,
    };

    const lines = result.recordset.map(r => {
      const p = computePendingProcessQuantities(r, false);
      return {
        OrdNo: r.OrdNo, LineNo: r.OrdLineNo, ItemNo: r.ItemNo,
        OrdKind: r.OrdKind, // NEW = New Order, anything else (REP) = Replen; shown in the Detail panel
        OrdStatus: r.OrdStatus, CloseStatus: r.CloseStatus, // which Status filters have lines (Detail greys out the empty ones)
        ItemDesc: r.ItemDesc, ItemMat: r.ItemMat, ItemSize: r.ItemSize,
        Stone: r.ItemStone, Plating: r.ItemPlate, CustItem: r.ItemCust,
        OrdRemark: r.ItemRemark,
        Qty: r.ItemQty, Price: r.ItemPrice, Amount: r.ItemAmnt,        SilverWt: r.ItemSilverWt, FinishWt: r.ItemFinishWt,
        FinishQty: p.FinishQty, FinishStatus: r.FinishStatus, ItemStatus: r.ItemStatus,
        OrdDate: r.OrdDate,
        DueDate: r.DueDate,
        QCDate: r.CustQCDate,
        CustDueDate: r.CustDueDate,
        Destination: r.CustMultiAddr,
        Sales: r.Sales,
        PONo: r.PONo,
        InvoiceNo: r.ExpInvNo || r.CenInvNo || '',
        InvoiceDate: r.ExpInvDate || r.CenInvDate || '',
        AWB: r.ExpAWBNo || r.CenAWBNo || '',
        StoneQty: p.StoneQty, FindingQty: p.FindingQty,
        WaxQty: p.WaxQty, WaxSetQty: p.WaxSetQty,
        CastQty: p.CastQty, GrindQty: p.GrindQty,
        EpoxQty: p.EpoxQty, FilingQty: p.FilingQty, SolderQty: p.SolderQty,
        ControlQty: p.ControlQty, SetQty: p.SetQty,
        PolishQty: p.PolishQty, PQCQty: p.PQCQty,
        PlatingQty: p.PlatingQty, AssemQty: p.AssemQty,
        FQCQty: p.FQCQty, PackQty: p.PackQty,
        GroupQty: p.GroupQty, BalQty: p.BalQty, ExportQty: p.ExportQty,
        RecRemark: r.Recvmark, EnaRemark: r.Enamark,
        CryRemark: r.Crysmark, AsmRemark: r.Assemmark,
        ShfRemark: r.Shelfmark, PkRemark: r.Packmark, ProdRemark: r.Prodmark,
        GroupText: r.OrdMaker || '',
      };
    });

    res.json({ ok: true, header, lines, lineCount: lines.length });
  } catch (err) {
    console.error('[API ERROR] Detail:', err.message);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// === POST /api/orders/remarks ====================================================
router.post('/remarks', async (req, res) => {
  try {
    const pool = await getPool();
    const { OrdNo, LineNo, RecRemark, EnaRemark, CryRemark, AsmRemark, ShfRemark, PkRemark, ProdRemark } = req.body;

    if (!OrdNo || LineNo == null) {
      return res.status(400).json({ ok: false, error: 'OrdNo and LineNo are required' });
    }

    // ─── Zero-DB Audit: Capture previous remarks to record exact Diff ─────────
    let prevRemarks = {};
    try {
      const prevCheck = await pool.request()
        .input('ordNo', sql.NVarChar, String(OrdNo))
        .input('lineNo', sql.NVarChar, String(LineNo))
        .query(`
          SELECT Recvmark, Enamark, Crysmark, Assemmark, Shelfmark, Packmark, Prodmark
          FROM OrdDT
          WHERE OrdNo = @ordNo AND OrdLineNo = @lineNo
        `);
      prevRemarks = prevCheck.recordset[0] || {};
    } catch (e) {
      // Non-blocking query failure
    }

    await pool.request()
      .input('ordNo', sql.NVarChar, String(OrdNo))
      .input('lineNo', sql.NVarChar, String(LineNo))
      .input('rec', sql.NVarChar, RecRemark || '')
      .input('ena', sql.NVarChar, EnaRemark || '')
      .input('cry', sql.NVarChar, CryRemark || '')
      .input('asm', sql.NVarChar, AsmRemark || '')
      .input('shf', sql.NVarChar, ShfRemark || '')
      .input('pck', sql.NVarChar, PkRemark || '')
      .input('prod', sql.NVarChar, ProdRemark || '')
      .query(`
        UPDATE OrdDT
        SET Recvmark = @rec,
            Enamark = @ena,
            Crysmark = @cry,
            Assemmark = @asm,
            Shelfmark = @shf,
            Packmark = @pck,
            Prodmark = @prod
        WHERE OrdNo = @ordNo AND OrdLineNo = @lineNo
      `);

    // ─── Zero-DB Audit: Log changes to local JSON storage ─────────────────────
    try {
      const changes = {};
      const fields = [
        { key: 'RecRemark', oldVal: prevRemarks.Recvmark, newVal: RecRemark },
        { key: 'EnaRemark', oldVal: prevRemarks.Enamark, newVal: EnaRemark },
        { key: 'CryRemark', oldVal: prevRemarks.Crysmark, newVal: CryRemark },
        { key: 'AsmRemark', oldVal: prevRemarks.Assemmark, newVal: AsmRemark },
        { key: 'ShfRemark', oldVal: prevRemarks.Shelfmark, newVal: ShfRemark },
        { key: 'PkRemark', oldVal: prevRemarks.Packmark, newVal: PkRemark },
        { key: 'ProdRemark', oldVal: prevRemarks.Prodmark, newVal: ProdRemark },
      ];

      for (const f of fields) {
        const o = (f.oldVal || '').trim();
        const n = (f.newVal || '').trim();
        if (o !== n) {
          changes[f.key] = { old: o, new: n };
        }
      }

      if (Object.keys(changes).length > 0) {
        const auditService = require('../services/auditService');
        auditService.logEvent({
          category: 'DATA_CHANGE',
          action: 'PO_REMARK_UPDATE',
          actor: req.user?.username || 'ANONYMOUS',
          ip: req.ip || req.headers['x-forwarded-for'],
          status: 'SUCCESS',
          severity: 'LOW',
          details: {
            ordNo: OrdNo,
            lineNo: LineNo,
            diff: changes,
          },
        });
      }
    } catch (auditErr) {
      console.error('[AuditService Warning] Failed to log remark change:', auditErr.message);
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('[API ERROR] Update Remarks:', err.message);
    res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
// Trigger nodemon restart
// trigger nodemon
