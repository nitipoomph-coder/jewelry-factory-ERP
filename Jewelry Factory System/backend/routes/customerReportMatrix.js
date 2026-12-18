// ═══════════════════════════════════════════════════════════════════════════════
// 📌 MODULE: Customer Report Matrix (routes/customerReportMatrix.js)
// ═══════════════════════════════════════════════════════════════════════════════
// Handles yearly aggregated sales data per customer, read from the Web views (SELECT only).
// ═══════════════════════════════════════════════════════════════════════════════

const express = require('express');
const router = express.Router();
const { getPool, sql } = require('../db');
const { buildSalesFilters, buildPoExclusion, salesDateBasis } = require('../utils/dateFilters');

// Amount source: one row per order (header total, same as the legacy system).
const AMOUNT_VIEW = 'dbo.VW_Web_SalesAllOrdersHD';
// Quantity and Top Item source: one row per order line.
const LINE_VIEW = 'dbo.VW_Web_SalesAllOrders';

/*
 * =============================================================================
 * CUSTOMER SUMMARY ROUTES OVERVIEW
 * =============================================================================
 * Route                                  | Page/Menu           | Description
 * -------------------------------------- | ------------------- | ------------------------
 * GET /api/dashboard/customer-summary   | Customer Dashboard  | Sales by customer/year
 * GET /api/dashboard/customer-summary   | Top Orders          | First-load ranking source
 *
 * Filter policy (one data basis, the same as the legacy VB.NET system, FrmSalesYear_SumCust):
 * - years selects the dashboard period; months narrows customer totals and top item ranking.
 * - Legacy NOT IN OrdNo blocklist: BBP, BBK, BBS, BBL, BBT, BBD. Active customers only: CustStatus = 'Y'.
 * - No PO filter by default: orders with a blank PO, TOP, Test or Stock count too. The optional
 *   excludePo=blank,top,test,stock leaves those out (same condition on both sources).
 * - Amount = header total (SumOrdExchAmnt) once per order, from VW_Web_SalesAllOrdersHD. Cancelled orders
 *   count, as in the legacy system.
 * - Quantity and Top Item come from the order lines (VW_Web_SalesAllOrders), which skip cancelled orders.
 * - Date basis: dateField=ordDate (default, OrdDate) or dueDate (DueDate), for every grouping below.
 * - Day period (startDate + endDate): also returns daily / dailyQty per customer, keyed 'MM-DD'
 *   (Customer Report Matrix Day view).
 * - The item-type filter (`types`, first 3 letters of ItemNo) is not supported: the amount has no item.
 * =============================================================================
 */

// ═══════════════════════════════════════════════════════════════════════════════
// [CUSTOMER DASHBOARD] GET /api/dashboard/customer-summary?years=2024,2025
// Used by: the Customer Dashboard page (CustomerDashboard.tsx) and the Customer Report Matrix
// Job: total sales (SumOrdExchAmnt) grouped by customer and year / month
//      for the bar chart, the monthly breakdown and the breakdown table
//
// ⚠️ OrdNo filter: NOT IN blocklist, as in legacy VB.NET (FrmSalesYear_SumCust)
//    → BBP, BBK, BBS, BBL, BBT, BBD are not counted
//    → only CustStatus = 'Y' (active customers)
// ═══════════════════════════════════════════════════════════════════════════════
// Customer Summary cards and Top Orders first ranking source.
router.get('/customer-summary', async (req, res) => {
  try {
    const pool = await getPool();
    const request = pool.request();

    const typeParam = req.query.type || 'ALL';
    // Day period (startDate + endDate, at most 31 days): the Matrix Day view also needs one total per day
    const isDayPeriod = Boolean(req.query.startDate && req.query.endDate);
    const { dateExpr: dateColumn } = salesDateBasis(req, '');
    // The item-type filter needs an item; the amount source has none, so it is left out for both sources
    const filterReq = { query: { ...req.query, types: '' } };
    const { whereSql: sargableDateCondition } = buildSalesFilters(filterReq, request, '', dateColumn);
    // Optional: leave out orders by PO value (blank / TOP / Test / Stock); '' when nothing is excluded
    const { whereSql: poExclusion } = buildPoExclusion(req, request);
    const poCondition = poExclusion ? ` AND ${poExclusion}` : '';

    let typeCondition = '';
    if (typeParam !== 'ALL') {
      typeCondition = ` AND ProductType = @productType`;
      request.input('productType', sql.NVarChar, typeParam);
    }

    // ✅ OPTIMIZED: fill two temporary tables, then read the result sets in one batch
    const multiQuery = `
      -- 1a. Amount: one row per order (#FilteredAmt)
      IF OBJECT_ID('tempdb..#FilteredAmt') IS NOT NULL DROP TABLE #FilteredAmt;

      SELECT
        CustCode,
        CustName,
        CustStatus,
        SalesName,
        YEAR(${dateColumn}) AS OrdYear,
        MONTH(${dateColumn}) AS OrdMonth,
        DATEPART(isowk, ${dateColumn}) AS OrdWeek,
        DAY(${dateColumn}) AS OrdDay,
        OrderAmnt
      INTO #FilteredAmt
      FROM ${AMOUNT_VIEW} WITH (NOLOCK)
      WHERE ${sargableDateCondition}
        AND ISNULL(CustStatus, 'Y') = 'Y'
        ${typeCondition}${poCondition};

      -- 1b. Quantity and items: one row per order line (#FilteredSales)
      IF OBJECT_ID('tempdb..#FilteredSales') IS NOT NULL DROP TABLE #FilteredSales;

      SELECT
        CustCode,
        CustName,
        CustStatus,
        SalesName,
        YEAR(${dateColumn}) AS OrdYear,
        MONTH(${dateColumn}) AS OrdMonth,
        DATEPART(isowk, ${dateColumn}) AS OrdWeek,
        DAY(${dateColumn}) AS OrdDay,
        ItemQty,
        ItemNo,
        ProductType
      INTO #FilteredSales
      FROM ${LINE_VIEW} WITH (NOLOCK)
      WHERE ${sargableDateCondition}
        AND ISNULL(CustStatus, 'Y') = 'Y'
        ${typeCondition}${poCondition};

      -- 2. Read the result sets from the temporary tables

      -- [Recordset 0] Amount per customer / year / month / week
      SELECT
        CustCode AS id,
        MAX(CustName) AS name,
        MAX(CustStatus) AS custStatus,
        MAX(SalesName) AS salesName,
        OrdYear AS yr,
        OrdMonth AS mth,
        OrdWeek AS wk,
        SUM(OrderAmnt) AS totalSales
      FROM #FilteredAmt
      GROUP BY CustCode, OrdYear, OrdMonth, OrdWeek;

      -- [Recordset 1] Quantity per customer / year / month / week
      SELECT
        CustCode AS id,
        MAX(CustName) AS name,
        MAX(CustStatus) AS custStatus,
        MAX(SalesName) AS salesName,
        OrdYear AS yr,
        OrdMonth AS mth,
        OrdWeek AS wk,
        SUM(ItemQty) AS totalQty
      FROM #FilteredSales
      GROUP BY CustCode, OrdYear, OrdMonth, OrdWeek;

      -- [Recordset 2] Top Item All-time
      WITH ItemTotals AS (
        SELECT CustCode, ItemNo, SUM(ItemQty) as totalQty
        FROM #FilteredSales
        GROUP BY CustCode, ItemNo
      ),
      RankedItems AS (
        SELECT CustCode, ItemNo, totalQty,
          ROW_NUMBER() OVER(PARTITION BY CustCode ORDER BY totalQty DESC, ItemNo) as rn
        FROM ItemTotals
      )
      SELECT CustCode as id, ItemNo as topItem, totalQty as topItemQty
      FROM RankedItems WHERE rn = 1;

      -- [Recordset 3] Top Item By Year
      WITH ItemTotals AS (
        SELECT CustCode, OrdYear AS yr, ItemNo, SUM(ItemQty) as totalQty
        FROM #FilteredSales
        GROUP BY CustCode, OrdYear, ItemNo
      ),
      RankedItems AS (
        SELECT CustCode, yr, ItemNo, totalQty,
          ROW_NUMBER() OVER(PARTITION BY CustCode, yr ORDER BY totalQty DESC, ItemNo) as rn
        FROM ItemTotals
      )
      SELECT CustCode as id, yr, ItemNo as topItem, totalQty as topItemQty
      FROM RankedItems WHERE rn = 1;

      -- [Recordset 4] Top Item By Year & Type
      WITH ItemTotals AS (
        SELECT CustCode, OrdYear AS yr, ProductType, ItemNo, SUM(ItemQty) as totalQty
        FROM #FilteredSales
        GROUP BY CustCode, OrdYear, ProductType, ItemNo
      ),
      RankedItems AS (
        SELECT CustCode, yr, ProductType, ItemNo, totalQty,
          ROW_NUMBER() OVER(PARTITION BY CustCode, yr, ProductType ORDER BY totalQty DESC, ItemNo) as rn
        FROM ItemTotals
      )
      SELECT CustCode as id, yr, ProductType as productType, ItemNo as topItem, totalQty as topItemQty
      FROM RankedItems WHERE rn = 1;

      ${isDayPeriod ? `-- [Recordset 5] Daily amount (Day period only)
      SELECT CustCode AS id, OrdYear AS yr, OrdMonth AS mth, OrdDay AS dy, SUM(OrderAmnt) AS totalSales
      FROM #FilteredAmt
      GROUP BY CustCode, OrdYear, OrdMonth, OrdDay;

      -- [Recordset 6] Daily quantity (Day period only)
      SELECT CustCode AS id, OrdYear AS yr, OrdMonth AS mth, OrdDay AS dy, SUM(ItemQty) AS totalQty
      FROM #FilteredSales
      GROUP BY CustCode, OrdYear, OrdMonth, OrdDay;` : ''}

      -- 3. Drop the temporary tables
      DROP TABLE #FilteredAmt;
      DROP TABLE #FilteredSales;
    `;

    // One round trip
    const multiResult = await request.query(multiQuery);

    // The result sets (see the numbers in the query above)
    const amountRows = multiResult.recordsets[0] || [];
    const qtyRows = multiResult.recordsets[1] || [];
    const topItemRows = multiResult.recordsets[2] || [];
    const topItemByYearRows = multiResult.recordsets[3] || [];
    const topItemByYearTypeRows = multiResult.recordsets[4] || [];
    const dailyAmountRows = isDayPeriod ? (multiResult.recordsets[5] || []) : [];
    const dailyQtyRows = isDayPeriod ? (multiResult.recordsets[6] || []) : [];

    const topItemMap = {};
    topItemRows.forEach(r => {
      topItemMap[r.id] = {
        topItem: r.topItem,
        topItemQty: r.topItemQty
      };
    });

    const topItemsByYearMap = {};
    topItemByYearRows.forEach(r => {
      if (!topItemsByYearMap[r.id]) topItemsByYearMap[r.id] = {};
      topItemsByYearMap[r.id][String(r.yr)] = {
        topItem: r.topItem,
        topItemQty: r.topItemQty
      };
    });

    const topItemsByYearByTypeMap = {};
    topItemByYearTypeRows.forEach(r => {
      if (!topItemsByYearByTypeMap[r.id]) topItemsByYearByTypeMap[r.id] = {};
      if (!topItemsByYearByTypeMap[r.id][String(r.yr)]) topItemsByYearByTypeMap[r.id][String(r.yr)] = {};
      topItemsByYearByTypeMap[r.id][String(r.yr)][r.productType] = {
        topItem: r.topItem,
        topItemQty: r.topItemQty,
        productType: r.productType
      };
    });

    const custMap = {};
    const curYear = new Date().getFullYear();
    const curMonth = new Date().getMonth() + 1;

    // One customer record; created by the first amount or quantity row of that customer
    const ensureCustomer = row => {
      if (!custMap[row.id]) {
        custMap[row.id] = {
          id: row.id,
          name: row.name,
          custStatus: row.custStatus,
          salesName: row.salesName,
          data: {},
          monthly: {},
          weekly: {},
          dataQty: {},
          monthlyQty: {},
          weeklyQty: {},
          // Day period only: { [year]: { 'MM-DD': value } }
          daily: {},
          dailyQty: {},
          currentMonthSales: 0,
          topItem: topItemMap[row.id]?.topItem || null,
          topItemQty: topItemMap[row.id]?.topItemQty || 0,
          topItemsByYear: topItemsByYearMap[row.id] || {},
          topItemsByYearByType: topItemsByYearByTypeMap[row.id] || {}
        };
      }
      return custMap[row.id];
    };

    // Amount (header total per order)
    amountRows.forEach(row => {
      const cust = ensureCustomer(row);
      const yrStr = row.yr.toString();
      const mthStr = row.mth.toString();
      const wkStr = row.wk ? row.wk.toString() : 'Unknown';

      cust.data[yrStr] = (cust.data[yrStr] || 0) + row.totalSales;
      if (!cust.monthly[yrStr]) cust.monthly[yrStr] = {};
      cust.monthly[yrStr][mthStr] = (cust.monthly[yrStr][mthStr] || 0) + row.totalSales;
      if (!cust.weekly[yrStr]) cust.weekly[yrStr] = {};
      cust.weekly[yrStr][wkStr] = (cust.weekly[yrStr][wkStr] || 0) + row.totalSales;

      if (row.yr === curYear && row.mth === curMonth) {
        cust.currentMonthSales += row.totalSales;
      }
    });

    // Quantity (order lines)
    qtyRows.forEach(row => {
      const cust = ensureCustomer(row);
      const yrStr = row.yr.toString();
      const mthStr = row.mth.toString();
      const wkStr = row.wk ? row.wk.toString() : 'Unknown';

      cust.dataQty[yrStr] = (cust.dataQty[yrStr] || 0) + row.totalQty;
      if (!cust.monthlyQty[yrStr]) cust.monthlyQty[yrStr] = {};
      cust.monthlyQty[yrStr][mthStr] = (cust.monthlyQty[yrStr][mthStr] || 0) + row.totalQty;
      if (!cust.weeklyQty[yrStr]) cust.weeklyQty[yrStr] = {};
      cust.weeklyQty[yrStr][wkStr] = (cust.weeklyQty[yrStr][wkStr] || 0) + row.totalQty;
    });

    // Daily Data (Day period): key 'MM-DD', the same key the Matrix Day columns use
    const dayKeyOf = row => `${String(row.mth).padStart(2, '0')}-${String(row.dy).padStart(2, '0')}`;
    dailyAmountRows.forEach(row => {
      const cust = custMap[row.id];
      if (!cust) return;
      const yrStr = row.yr.toString();
      const dayKey = dayKeyOf(row);
      if (!cust.daily[yrStr]) cust.daily[yrStr] = {};
      cust.daily[yrStr][dayKey] = (cust.daily[yrStr][dayKey] || 0) + row.totalSales;
    });
    dailyQtyRows.forEach(row => {
      const cust = custMap[row.id];
      if (!cust) return;
      const yrStr = row.yr.toString();
      const dayKey = dayKeyOf(row);
      if (!cust.dailyQty[yrStr]) cust.dailyQty[yrStr] = {};
      cust.dailyQty[yrStr][dayKey] = (cust.dailyQty[yrStr][dayKey] || 0) + row.totalQty;
    });

    // Sort: highest current-month sales first → ties by the year total, then customer code
    const curYearStr = curYear.toString();
    const data = Object.values(custMap).sort((a, b) => {
      if (b.currentMonthSales !== a.currentMonthSales) {
        return (b.currentMonthSales || 0) - (a.currentMonthSales || 0);
      }
      const byYear = (b.data[curYearStr] || 0) - (a.data[curYearStr] || 0);
      if (byYear !== 0) return byYear;
      return String(a.id).localeCompare(String(b.id));
    });

    res.json({ ok: true, data });
  } catch (err) {
    console.error('[API ERROR] /api/dashboard/customer-summary:', err.message);
    res.status(err.statusCode || 500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
