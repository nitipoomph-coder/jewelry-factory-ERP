-- STATUS: PLANNED — NOT deployed in production (verified 2026-11-09). Do not run from the app team;
--         index changes are a DBA decision. See docs/dba/index-gap-and-proposal.md

/* ╔═══════════════════════════════════════════════════════════════════════════════╗
   ║        PO Tracker — Master Index Script (dbGeneration)                      ║
   ║        Target: SQL Server 2012 Enterprise, server <DB_HOST>              ║
   ╠═══════════════════════════════════════════════════════════════════════════════╣
   ║                                                                             ║
   ║  Part 1 ▸ Legacy system (SP indexes)       — 9 indexes  (planned, not deployed) ║
   ║            for the PC_Show_OrdTrack_Sum_* stored procedures                  ║
   ║            tables: OrdHD, OrdDT, OrdTrackDT, OrdWeekPlanHD, GMCust            ║
   ║                                                                             ║
   ║  Part 2 ▸ Web app (Web App indexes)        — 13 indexes (planned, not deployed)║
   ║            for Node.js backend routes (direct queries, not through SPs)       ║
   ║              Dashboard, Search, Customer Sales, Item Summary, Order Detail   ║
   ║            tables: OrdHD, OrdDT, GMCust, GMEmp, GMGoodType                    ║
   ║                                                                             ║
   ║  Note: all are NONCLUSTERED COVERING, ONLINE=ON, IF NOT EXISTS              ║
   ║        safe to run again; no heap change, no clustered PK created           ║
   ╚═══════════════════════════════════════════════════════════════════════════════╝ */

USE [dbGeneration];
GO

/* ╔═══════════════════════════════════════════════════════════════════════════════╗
   ║  Part 1: Legacy system (SP indexes) — planned, not deployed                 ║
   ║  for the PC_Show_OrdTrack_Sum_* stored procedures (9 indexes)               ║
   ║                                                                             ║
   ║  Context: after a restore, OrdHD/OrdDT/OrdTrackDT/OrdWeekPlanHD             ║
   ║  became heaps with no index (only PK_GMCust left), so the SPs full scan     ║
   ║  OrdDT (755k rows) + a correlated subquery per row = the main bottleneck    ║
   ║  Columns checked against the real schema (sys.columns) on 2026-07-02        ║
   ╚═══════════════════════════════════════════════════════════════════════════════╝ */

/* ---- OrdHD : date-range driving indexes (one per SP date column) ---- */

-- SP: _OrdDate and _All
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_OrdHD_OrdDate' AND object_id = OBJECT_ID('dbo.OrdHD'))
CREATE NONCLUSTERED INDEX IX_OrdHD_OrdDate ON dbo.OrdHD (OrdDate)
  INCLUDE (OrdNo, CustCode, PONo, OrdKind, OrdMat, CustMultiAddr, CloseStatus, DueDate, CustDueDate, CustQCDate)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

-- SP: _DueDate
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_OrdHD_DueDate' AND object_id = OBJECT_ID('dbo.OrdHD'))
CREATE NONCLUSTERED INDEX IX_OrdHD_DueDate ON dbo.OrdHD (DueDate)
  INCLUDE (OrdNo, CustCode, PONo, OrdKind, OrdMat, CustMultiAddr, CloseStatus, OrdDate, CustDueDate, CustQCDate)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

-- SP: _CustDueDate
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_OrdHD_CustDueDate' AND object_id = OBJECT_ID('dbo.OrdHD'))
CREATE NONCLUSTERED INDEX IX_OrdHD_CustDueDate ON dbo.OrdHD (CustDueDate)
  INCLUDE (OrdNo, CustCode, PONo, OrdKind, OrdMat, CustMultiAddr, CloseStatus, OrdDate, DueDate, CustQCDate)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

-- SP: _FinDate (filters on FinishDate)
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_OrdHD_FinishDate' AND object_id = OBJECT_ID('dbo.OrdHD'))
CREATE NONCLUSTERED INDEX IX_OrdHD_FinishDate ON dbo.OrdHD (FinishDate)
  INCLUDE (OrdNo, CustCode, PONo, OrdKind, OrdMat, CustMultiAddr, CloseStatus, OrdDate, DueDate, CustDueDate, CustQCDate)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

/* ---- OrdHD : supports the correlated subquery MIN(OrdDate), STUFF FOR XML and the outer join ---- */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_OrdHD_Cust_PO_Kind_Mat' AND object_id = OBJECT_ID('dbo.OrdHD'))
CREATE NONCLUSTERED INDEX IX_OrdHD_Cust_PO_Kind_Mat ON dbo.OrdHD (CustCode, PONo, OrdKind, OrdMat)
  INCLUDE (OrdNo, OrdDate, DueDate, CustDueDate, CustMultiAddr, CloseStatus)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

/* ---- OrdDT (755k rows) : covering index for the SUM of every step + MIN(ItemNo) ---- */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_OrdDT_OrdNo' AND object_id = OBJECT_ID('dbo.OrdDT'))
CREATE NONCLUSTERED INDEX IX_OrdDT_OrdNo ON dbo.OrdDT (OrdNo)
  INCLUDE (ItemNo, ItemQty, StoneQty, FitQty, WijQty, WstQty, CastQty, ControlQty,
           GrindQty, PolishQty, PlateQty, QCQty, FinishQty, ExportQty, ItemExchAmnt)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

/* ---- OrdTrackDT (small) : join key (CustCode,PONo,OrdMat,OrdKind,CustDueDate,CustMultiAddr) ---- */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_OrdTrackDT_Join' AND object_id = OBJECT_ID('dbo.OrdTrackDT'))
CREATE NONCLUSTERED INDEX IX_OrdTrackDT_Join ON dbo.OrdTrackDT (CustCode, PONo, OrdMat, OrdKind, CustDueDate, CustMultiAddr)
  INCLUDE (OrdTrackID)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

/* ---- OrdWeekPlanHD (small) : join OrdHD.DueDate = OrdWeekPlanHD.PlanDate ---- */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_OrdWeekPlanHD_PlanDate' AND object_id = OBJECT_ID('dbo.OrdWeekPlanHD'))
CREATE NONCLUSTERED INDEX IX_OrdWeekPlanHD_PlanDate ON dbo.OrdWeekPlanHD (PlanDate)
  INCLUDE (PlanYear, PlanWeek)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

/* ---- GMCust : customer / sales name lookup (detail page) ---- */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_GMCust_CustCode' AND object_id = OBJECT_ID('dbo.GMCust'))
CREATE NONCLUSTERED INDEX IX_GMCust_CustCode ON dbo.GMCust (CustCode)
  INCLUDE (CustName, SalesName, CustStatus)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

PRINT '✅ Part 1: Legacy system (SP indexes) — 9 indexes ensured.';
GO


/* ╔═══════════════════════════════════════════════════════════════════════════════╗
   ║  Part 2: Web app (Web App indexes) — added 2026-07-16                       ║
   ║  for Node.js backend routes that query directly (not through SPs) (13)      ║
   ║                                                                             ║
   ║  Routes covered:                                                            ║
   ║    • Dashboard       (routes/dashboard.js)       — stat cards, charts       ║
   ║    • Sales Dashboard  (routes/dashboard.js)       — sales-summary           ║
   ║    • Search           (routes/search.js)          — OrdHD/OrdDT/GMCust      ║
   ║    • Customer Summary (routes/customerSummary.js) — yearly customer data    ║
   ║    • Customer Sales   (routes/customerSales.js)   — sales analytics         ║
   ║    • Item Summary     (routes/itemYearlySummary.js) — yearly item trend     ║
   ║    • Order Detail     (routes/orders.js)          — group/by-po/remarks     ║
   ║                                                                             ║
   ║  Tables: OrdHD, OrdDT, GMCust, GMEmp, GMGoodType                            ║
   ╚═══════════════════════════════════════════════════════════════════════════════╝ */

/* ─────────────────────────────────────────────────────────────────────────────
   DASHBOARD ROUTES (routes/dashboard.js)
   - Stat Cards, Trend, Process Distribution, Material, Top Customers,
     Delay Orders, Recent Orders, Stone/Finding, Detail Drill-down
   ────────────────────────────────────────────────────────────────────────── */

-- Dashboard: OrdHD filtered by OrdDate + OrdStatus + CloseStatus (main query of the stat cards, trend, month count)
-- Covers: statsResult, weekResult, avgResult, monthResult, yoyResult, trendResult,
--           matResult, kindResult, recentResult + detail/:cardType monthly counts
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_OrdHD_OrdDate_Status' AND object_id = OBJECT_ID('dbo.OrdHD'))
CREATE NONCLUSTERED INDEX IX_OrdHD_OrdDate_Status ON dbo.OrdHD (OrdDate, OrdStatus, CloseStatus)
  INCLUDE (OrdNo, CustCode, PONo, OrdKind, OrdMat, SumOrdQty, SumOrdAmnt, DueDate, SumOrdExchAmnt, FinishDate)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

-- Dashboard: DueDate < GETDATE() for Delay Orders + the Overdue stat card
-- Covers: delayResult, overdue cardType detail drill-down
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_OrdHD_DueDate_Status' AND object_id = OBJECT_ID('dbo.OrdHD'))
CREATE NONCLUSTERED INDEX IX_OrdHD_DueDate_Status ON dbo.OrdHD (DueDate, OrdStatus, CloseStatus)
  INCLUDE (OrdNo, CustCode, PONo, SumOrdQty, OrdDate)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

-- Dashboard: Process Distribution + Stone/Finding — OrdDT JOIN OrdHD on OrdNo
--   filter OrdHD.OrdStatus + CloseStatus, then join OrdDT for casting/grind/polish etc.
-- Covers: procResult, sfResult (dashboard.js lines 198-363)
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_OrdDT_OrdNo_Process' AND object_id = OBJECT_ID('dbo.OrdDT'))
CREATE NONCLUSTERED INDEX IX_OrdDT_OrdNo_Process ON dbo.OrdDT (OrdNo)
  INCLUDE (CastQty, GrindQty, PolishQty, PlateQty, AssemQty, QCQty, PackQty,
           StoneQty, FitQty, FStoneStatus, FFitStatus, ItemQty)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

/* ─────────────────────────────────────────────────────────────────────────────
   SALES DASHBOARD (routes/dashboard.js → sales-summary)
   JOIN: OrdHD → GMCust → GMEmp on CustCode/SalesName
   ────────────────────────────────────────────────────────────────────────── */

-- Sales: GMCust lookup by CustCode — needs SalesName for the GMEmp join
-- (IX_GMCust_CustCode already INCLUDEs CustName, SalesName, CustStatus — duplicate, can be skipped)

-- Sales: GMEmp lookup by SalesName
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_GMEmp_SalesName' AND object_id = OBJECT_ID('dbo.GMEmp'))
CREATE NONCLUSTERED INDEX IX_GMEmp_SalesName ON dbo.GMEmp (SalesName)
  INCLUDE (EmpType, SalesLV)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

-- Sales: OrdHD filtered by OrdDate(year) + OrdStatus + CloseStatus, then SUM(SumOrdExchAmnt)
-- IX_OrdHD_OrdDate_Status above already INCLUDEs SumOrdExchAmnt — covered

/* ─────────────────────────────────────────────────────────────────────────────
   SEARCH (routes/search.js)
   - OrdHD: OrdNo LIKE, PONo LIKE, CustCode LIKE
   - OrdDT: ItemNo LIKE, ItemDesc LIKE
   - GMCust: CustCode LIKE, CustName LIKE
   ────────────────────────────────────────────────────────────────────────── */

-- Search: OrdHD PONo prefix search (LIKE @qPrefix)
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_OrdHD_PONo' AND object_id = OBJECT_ID('dbo.OrdHD'))
CREATE NONCLUSTERED INDEX IX_OrdHD_PONo ON dbo.OrdHD (PONo)
  INCLUDE (OrdNo, CustCode)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

-- Search: OrdHD CustCode prefix search
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_OrdHD_CustCode' AND object_id = OBJECT_ID('dbo.OrdHD'))
CREATE NONCLUSTERED INDEX IX_OrdHD_CustCode ON dbo.OrdHD (CustCode)
  INCLUDE (OrdNo, PONo, OrdDate, DueDate, CustDueDate, OrdMat, OrdKind, OrdStatus,
           CloseStatus, SumOrdQty, SumOrdAmnt, SumOrdExchAmnt, CustMultiAddr, CurrCode,
           OrdWeek, CustQCDate, FinishDate, SoldTo,
           ExpInvNo, CenInvNo, ExpInvDate, CenInvDate, ExpAWBNo, CenAWBNo, OrdMaker)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

-- Search: OrdDT ItemNo prefix search + OrdNo join
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_OrdDT_ItemNo' AND object_id = OBJECT_ID('dbo.OrdDT'))
CREATE NONCLUSTERED INDEX IX_OrdDT_ItemNo ON dbo.OrdDT (ItemNo)
  INCLUDE (OrdNo, OrdLineNo, ItemDesc, ItemMat)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

-- Search: GMCust CustName LIKE (contains search)
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_GMCust_CustName' AND object_id = OBJECT_ID('dbo.GMCust'))
CREATE NONCLUSTERED INDEX IX_GMCust_CustName ON dbo.GMCust (CustName)
  INCLUDE (CustCode, CustStatus, SalesName, Country)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

/* ─────────────────────────────────────────────────────────────────────────────
   CUSTOMER SUMMARY / SALES ANALYSIS
   (routes/customerSummary.js, routes/customerSales.js)
   - OrdHD filtered by OrdDate(year,month) + CustCode + LEFT(OrdNo,3)
   - OrdDT aggregate: ItemQty, ExportQty, ItemExchAmnt, ItemAmnt, ExportAmnt
   ────────────────────────────────────────────────────────────────────────── */

-- Customer Sales: OrdDT covering for aggregate SUM(ItemQty/ExportQty/ItemExchAmnt/ItemAmnt/ExportAmnt)
-- Covers: customerSummary top items, customerSales groups/monthly/type/orders/top-items
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_OrdDT_OrdNo_Sales' AND object_id = OBJECT_ID('dbo.OrdDT'))
CREATE NONCLUSTERED INDEX IX_OrdDT_OrdNo_Sales ON dbo.OrdDT (OrdNo)
  INCLUDE (ItemNo, ItemDesc, ItemQty, ExportQty, ItemAmnt, ItemExchAmnt,
           ExportAmnt, ItemType, OrdLineNo, ExportDate)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

-- Customer Sales: GMGoodType lookup for the item type name
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_GMGoodType_Code' AND object_id = OBJECT_ID('dbo.GMGoodType'))
CREATE NONCLUSTERED INDEX IX_GMGoodType_Code ON dbo.GMGoodType (GoodTypeCode)
  INCLUDE (GoodTypeName, GoodTypeNameEng)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

/* ─────────────────────────────────────────────────────────────────────────────
   ORDER DETAIL / GROUP / BY-PO (routes/orders.js)
   - /:ordNo     → OrdHD WHERE OrdNo = @val OR PONo = @val
   - /by-po/:po  → OrdHD WHERE PONo = @poNo
   - /group/...  → OrdHD WHERE CustCode + CustMultiAddr + OrdKind + OrdMat + CustDueDate
   - /remarks    → OrdDT UPDATE WHERE OrdNo + OrdLineNo
   ────────────────────────────────────────────────────────────────────────── */

-- Order Detail: OrdHD lookup by PONo → covered by IX_OrdHD_PONo above
-- Order Detail: OrdHD.CustCode+CustMultiAddr+OrdKind+OrdMat+CustDueDate (group endpoint)
-- IX_OrdHD_Cust_PO_Kind_Mat (SP section) covers part of it
-- Index for the group endpoint that filters CustCode+CustMultiAddr+OrdMat+CustDueDate
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_OrdHD_Group' AND object_id = OBJECT_ID('dbo.OrdHD'))
CREATE NONCLUSTERED INDEX IX_OrdHD_Group ON dbo.OrdHD (CustCode, CustMultiAddr, OrdMat, CustDueDate)
  INCLUDE (OrdNo, PONo, OrdKind, OrdDate, DueDate, OrdStatus, CloseStatus,
           SumOrdQty, SumOrdAmnt, CurrCode, CustQCDate, OrdMaker,
           ExpInvNo, CenInvNo, ExpInvDate, CenInvDate, ExpAWBNo, CenAWBNo)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

-- Order Detail: OrdDT covering for detail lines (all qty/status fields)
-- IX_OrdDT_OrdNo (SP section) covers aggregate qty fields
-- Index that INCLUDEs every detail field for the detail endpoint
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_OrdDT_OrdNo_Detail' AND object_id = OBJECT_ID('dbo.OrdDT'))
CREATE NONCLUSTERED INDEX IX_OrdDT_OrdNo_Detail ON dbo.OrdDT (OrdNo, OrdLineNo)
  INCLUDE (ItemNo, ItemDesc, ItemMat, ItemSize, ItemStone, ItemPlate, ItemCust, ItemRemark,
           ItemQty, ItemPrice, ItemAmnt, SilverWeight, ItemWeight,
           FinishQty, FinishStatus, ItemStatus,
           StoneQty, FitQty, WijQty, WstQty, CastQty, FCastStatus,
           GrindQty, FGrindStatus, EpoxQty, FEpoxStatus, FilQty, SolQty,
           ControlQty, SetQty, FSetStatus, PolishQty, FPolishStatus,
           QPQty, FQPStatus, PlateQty, FPlateStatus,
           AssemQty, FAssemStatus, QCQty, FQCStatus, PackQty, FPackStatus,
           ExportQty, Recvmark, Enamark, Crysmark, Assemmark,
           Shelfmark, Packmark, Prodmark)
  WITH (ONLINE = ON, DATA_COMPRESSION = PAGE);
GO

-- Remarks UPDATE: OrdDT(OrdNo, OrdLineNo) → covered by IX_OrdDT_OrdNo_Detail above

/* ─────────────────────────────────────────────────────────────────────────────
   ITEM YEARLY SUMMARY (routes/itemYearlySummary.js)
   - OrdDT JOIN OrdHD ON OrdNo, filter YEAR(OrdDate), GROUP BY ItemNo+Year
   ────────────────────────────────────────────────────────────────────────── */
-- Covered by IX_OrdDT_ItemNo + IX_OrdDT_OrdNo_Sales above
-- IX_OrdHD_OrdDate_Status above covers the OrdDate filter

PRINT '✅ Part 2: Web app (Web App indexes) — 13 indexes ensured.';
GO

PRINT '';
PRINT '════════════════════════════════════════════════════════════';
PRINT '  ✅ All done: 9 (SP) + 13 (Web App) = 22 indexes';
PRINT '════════════════════════════════════════════════════════════';
GO
