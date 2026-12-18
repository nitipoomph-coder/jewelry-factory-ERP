// ═══════════════════════════════════════════════════════════════════════════════
// 📌 MODULE: Customer Report Matrix (routes/customerReportMatrix.js)
// ═══════════════════════════════════════════════════════════════════════════════
// Handles yearly aggregated sales data per customer directly querying OrdHD/OrdDT.
// ═══════════════════════════════════════════════════════════════════════════════

const express = require('express');
const router = express.Router();
const { getPool, sql } = require('../db');
const { buildSalesFilters, salesDateBasis } = require('../utils/dateFilters');
const { resolveSalesBasis } = require('../utils/salesBasis');

/*
 * =============================================================================
 * CUSTOMER SUMMARY ROUTES OVERVIEW
 * =============================================================================
 * Route                                  | Page/Menu           | Description
 * -------------------------------------- | ------------------- | ------------------------
 * GET /api/dashboard/customer-summary   | Customer Dashboard  | Sales by customer/year
 * GET /api/dashboard/customer-summary   | Top Orders          | First-load ranking source
 *
 * Filter policy:
 * - years selects the dashboard period; months narrows customer totals and top item ranking.
 * - Uses legacy NOT IN OrdNo blocklist: BBP, BBK, BBS, BBL, BBT, BBD.
 * - Active customers only: CustStatus = 'Y'.
 * - Date basis: dateField=ordDate (default, OrdDate) or dueDate (DueDate), for every grouping below.
 * - Data basis: basis=po (default, VW_Web_SalesDashboard, orders with a PO number) or basis=all
 *   (VW_Web_SalesAllOrders, every order, same as the legacy system). Other value = 400.
 * - Day period (startDate + endDate): also returns daily / dailyQty per customer, keyed 'MM-DD'
 *   (Customer Report Matrix Day view).
 * =============================================================================
 */

// ═══════════════════════════════════════════════════════════════════════════════
// [CUSTOMER DASHBOARD] GET /api/dashboard/customer-summary?years=2024,2025
// Used by: the Customer Dashboard page (CustomerDashboard.tsx)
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
    // Data basis: the view name comes from the fixed list in utils/salesBasis.js
    const { view: salesView } = resolveSalesBasis(req);
    const pool = await getPool();
    const request = pool.request();
    
    const typeParam = req.query.type || 'ALL';
    // Day period (startDate + endDate, at most 31 days): the Matrix Day view also needs one total per day
    const isDayPeriod = Boolean(req.query.startDate && req.query.endDate);
    const { dateExpr: dateColumn } = salesDateBasis(req, '');
    const { whereSql: sargableDateCondition } = buildSalesFilters(req, request, '', dateColumn);
    
    let typeCondition = '';
    if (typeParam !== 'ALL') {
      typeCondition = ` AND ProductType = @productType`;
      request.input('productType', sql.NVarChar, typeParam);
    }

    // ✅ OPTIMIZED: fill a temporary table, then read 4 result sets in one batch
    const multiQuery = `
      -- 1. Put only the requested period into a temporary table (#FilteredSales)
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
        ItemAmnt,
        ItemQty,
        ItemNo,
        ProductType
      INTO #FilteredSales
      FROM ${salesView} WITH (NOLOCK)
      WHERE ${sargableDateCondition}
        AND ISNULL(CustStatus, 'Y') = 'Y'
        ${typeCondition};

      -- 2. Read 4 result sets from the temporary table

      -- [Recordset 0] General Sales
      SELECT
        CustCode AS id,
        MAX(CustName) AS name,
        MAX(CustStatus) AS custStatus,
        MAX(SalesName) AS salesName,
        OrdYear AS yr,
        OrdMonth AS mth,
        OrdWeek AS wk,
        SUM(ItemAmnt) AS totalSales,
        SUM(ItemQty) AS totalQty
      FROM #FilteredSales
      GROUP BY CustCode, OrdYear, OrdMonth, OrdWeek;

      -- [Recordset 1] Top Item All-time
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

      -- [Recordset 2] Top Item By Year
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

      -- [Recordset 3] Top Item By Year & Type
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

      ${isDayPeriod ? `-- [Recordset 4] Daily totals (Day period only)
      SELECT CustCode AS id, OrdYear AS yr, OrdMonth AS mth, OrdDay AS dy,
        SUM(ItemAmnt) AS totalSales, SUM(ItemQty) AS totalQty
      FROM #FilteredSales
      GROUP BY CustCode, OrdYear, OrdMonth, OrdDay;` : ''}

      -- 3. Drop the temporary table
      DROP TABLE #FilteredSales;
    `;

    // One round trip
    const multiResult = await request.query(multiQuery);
    
    // The 4 recordsets
    const resultRows = multiResult.recordsets[0] || [];
    const topItemRows = multiResult.recordsets[1] || [];
    const topItemByYearRows = multiResult.recordsets[2] || [];
    const topItemByYearTypeRows = multiResult.recordsets[3] || [];
    const dailyRows = isDayPeriod ? (multiResult.recordsets[4] || []) : [];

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

    resultRows.forEach(row => {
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

      const yrStr = row.yr.toString();
      const mthStr = row.mth.toString();

      if (!custMap[row.id].data[yrStr]) {
        custMap[row.id].data[yrStr] = 0;
      }
      custMap[row.id].data[yrStr] += row.totalSales;

      if (!custMap[row.id].monthly[yrStr]) {
        custMap[row.id].monthly[yrStr] = {};
      }
      if (!custMap[row.id].monthly[yrStr][mthStr]) {
        custMap[row.id].monthly[yrStr][mthStr] = 0;
      }
      custMap[row.id].monthly[yrStr][mthStr] += row.totalSales;

      if (!custMap[row.id].dataQty[yrStr]) {
        custMap[row.id].dataQty[yrStr] = 0;
      }
      custMap[row.id].dataQty[yrStr] += row.totalQty;

      if (!custMap[row.id].monthlyQty[yrStr]) {
        custMap[row.id].monthlyQty[yrStr] = {};
      }
      if (!custMap[row.id].monthlyQty[yrStr][mthStr]) {
        custMap[row.id].monthlyQty[yrStr][mthStr] = 0;
      }
      custMap[row.id].monthlyQty[yrStr][mthStr] += row.totalQty;

      // Weekly Data
      const wkStr = row.wk ? row.wk.toString() : 'Unknown';
      if (!custMap[row.id].weekly[yrStr]) custMap[row.id].weekly[yrStr] = {};
      if (!custMap[row.id].weekly[yrStr][wkStr]) custMap[row.id].weekly[yrStr][wkStr] = 0;
      custMap[row.id].weekly[yrStr][wkStr] += row.totalSales;

      if (!custMap[row.id].weeklyQty[yrStr]) custMap[row.id].weeklyQty[yrStr] = {};
      if (!custMap[row.id].weeklyQty[yrStr][wkStr]) custMap[row.id].weeklyQty[yrStr][wkStr] = 0;
      custMap[row.id].weeklyQty[yrStr][wkStr] += row.totalQty;

      if (row.yr === curYear && row.mth === curMonth) {
        custMap[row.id].currentMonthSales += row.totalSales;
      }
    });

    // Daily Data (Day period): key 'MM-DD', the same key the Matrix Day columns use
    dailyRows.forEach(row => {
      const cust = custMap[row.id];
      if (!cust) return;
      const yrStr = row.yr.toString();
      const dayKey = `${String(row.mth).padStart(2, '0')}-${String(row.dy).padStart(2, '0')}`;
      if (!cust.daily[yrStr]) cust.daily[yrStr] = {};
      if (!cust.dailyQty[yrStr]) cust.dailyQty[yrStr] = {};
      cust.daily[yrStr][dayKey] = (cust.daily[yrStr][dayKey] || 0) + row.totalSales;
      cust.dailyQty[yrStr][dayKey] = (cust.dailyQty[yrStr][dayKey] || 0) + row.totalQty;
    });

    // Sort: highest current-month sales first → ties by the year total
    const curYearStr = curYear.toString();
    const data = Object.values(custMap).sort((a, b) => {
      if (b.currentMonthSales !== a.currentMonthSales) {
        return (b.currentMonthSales || 0) - (a.currentMonthSales || 0);
      }
      return (b.data[curYearStr] || 0) - (a.data[curYearStr] || 0);
    });

    res.json({ ok: true, data });
  } catch (err) {
    console.error('[API ERROR] /api/dashboard/customer-summary:', err.message);
    res.status(err.statusCode || 500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
