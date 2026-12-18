# SQL — Stored Procedures & Indexes (`dbGeneration`)

Reference scripts for the stored procedures, views, and planned indexes used by the PO Tracker and Analytics subsystems.

Target: **SQL Server 2012 Enterprise (RTM `11.0.2100.60`)** · Database: `dbGeneration` · Host: `<DB_HOST>`

> [!IMPORTANT]
> **Production Database State (verified 2026-11-09)**
> - ✅ **Views** `VW_Web_SalesDashboard`, `VW_Web_SalesAllOrders` and `VW_Web_SalesAllOrdersHD` exist in production (`VW_Web_OrderTrends` was dropped by the owner on 2026-12-18; the other two were created by the owner the same day).
> - ⚠️ **Indexes:** `OrdHD` and `OrdDT` have only `IX_OrdHD_Dashboard_Fast` / `IX_OrdDT_Dashboard_Fast`. The scripts in `indexes.sql` are a **planned set that is NOT deployed**; the two live `*_Dashboard_Fast` indexes have the same keys as `indexes-sales-analytics.sql` under different names. Live state and the DBA proposal: `docs/dba/index-gap-and-proposal.md`.
> - ✅ **Stored Procedures `PC_Show_OrdTrack_Sum_*`:** production runs the original 2-parameter baseline (`@FromDate`, `@ToDate`); the Node.js backend passes only these two arguments. Adding parameters breaks the legacy VB.NET desktop application.
> - Files in `stored-procedures/` are deprecated drafts — **NEVER EXECUTE THEM AGAINST DATABASE INSTANCES**.
> - **Policy: 100% Read-Only Database.** Do not create, modify, or drop any tables, views, stored procedures, triggers, or indexes. Index changes are a DBA decision.

---

## Directory Structure

```
sql/
├── ERP_DATA_MAPPING_AND_LOGIC.md   # Field-level ERP guide and comprehensive business logic
├── indexes.sql                     # Planned covering indexes (NOT deployed)
├── indexes-sales-analytics.sql     # Sales analytics indexes — live as IX_OrdHD/OrdDT_Dashboard_Fast (same keys, different names)
├── views/                          # Production database views (SSOT)
│   ├── VW_Web_SalesDashboard.sql   # Web-rule view (orders with a real PO); no page reads it since 2026-12-18
│   ├── VW_Web_SalesAllOrders.sql   # Legacy rule, one row per order line (quantity, items)
│   └── VW_Web_SalesAllOrdersHD.sql # Legacy rule, one row per order (amount of Sales Summary / Matrix)
├── stored-procedures/              # ❌ Deprecated SP drafts (Do not execute on DB)
│   ├── PC_Show_OrdTrack_Sum_OrdDate.sql      # @FromDate/@ToDate/@Status · 63 cols
│   ├── PC_Show_OrdTrack_Sum_DueDate.sql      # @FromDate/@ToDate/@Status · 63 cols
│   ├── PC_Show_OrdTrack_Sum_CustDueDate.sql  # @FromDate/@ToDate/@Status · 63 cols
│   ├── PC_Show_OrdTrack_Sum_FinDate.sql      # @FromDate/@ToDate/@Status · 63 cols
│   └── PC_Show_OrdTrack_Sum_All.sql          # @FromDate/@ToDate/@Status · 63 cols
└── _baseline/                      # Unmodified legacy baseline snapshots (for reference)
    ├── PC_Show_OrdTrack_Sum_*.sql  # Original baseline definitions
    ├── _columns.json               # Physical column schema of 6 primary tables
    └── _indexes_snapshot.json      # Pre-existing index snapshot (initially only PK_GMCust)
```

---

## Planned Indexes (`indexes.sql`) — NOT deployed

None of the indexes below exist in production. They are a design reference only; see `docs/dba/index-gap-and-proposal.md` for the live state and the currently proposed (narrower) set.

### Part 1: Legacy Stored Procedure Indexes — 9 Indexes
Designed to avoid full table scans on the HEAP tables used by `PC_Show_OrdTrack_Sum_*`:

| # | Index Name | Table | Purpose |
|---|-----------|-------|-------------|
| 1 | `IX_OrdHD_OrdDate` | `OrdHD` | SP: `_OrdDate`, `_All` — Date range filtration |
| 2 | `IX_OrdHD_DueDate` | `OrdHD` | SP: `_DueDate` — Factory due date range filtration |
| 3 | `IX_OrdHD_CustDueDate` | `OrdHD` | SP: `_CustDueDate` — Customer due date range filtration |
| 4 | `IX_OrdHD_FinishDate` | `OrdHD` | SP: `_FinDate` — Completion date range filtration |
| 5 | `IX_OrdHD_Cust_PO_Kind_Mat` | `OrdHD` | Correlated subquery `MIN(OrdDate)`, `STUFF FOR XML` |
| 6 | `IX_OrdDT_OrdNo` | `OrdDT` | Aggregate `SUM` across all manufacturing stages + `MIN(ItemNo)` |
| 7 | `IX_OrdTrackDT_Join` | `OrdTrackDT` | 6-column composite join key |
| 8 | `IX_OrdWeekPlanHD_PlanDate` | `OrdWeekPlanHD` | Weekly plan join: `DueDate = PlanDate` |
| 9 | `IX_GMCust_CustCode` | `GMCust` | Customer name and sales representative lookup |

### Part 2: Web Application Direct Query Indexes — 13 Indexes
Designed for direct Node.js backend routes (bypassing Stored Procedures):

| # | Index Name | Table | Target Route | Purpose |
|---|-----------|-------|-----------|-------------|
| 10 | `IX_OrdHD_OrdDate_Status` | `OrdHD` | `productionDashboard.js` | Stat cards, trend series, monthly counts, YoY |
| 11 | `IX_OrdHD_DueDate_Status` | `OrdHD` | `productionDashboard.js` | Delayed order tracking, overdue drill-downs |
| 12 | `IX_OrdDT_OrdNo_Process` | `OrdDT` | `productionDashboard.js` | Process distribution, stone/finding allocations |
| 13 | `IX_GMEmp_SalesName` | `GMEmp` | `productionDashboard.js` | Sales summary `JOIN` operations |
| 14 | `IX_OrdHD_PONo` | `OrdHD` | `search.js`, `poTrackerAdvanced.js` | `PONo` prefix searches, by-PO lookups |
| 15 | `IX_OrdHD_CustCode` | `OrdHD` | `search.js`, `poTrackerAdvanced.js`, `orderVolumeSummary.js` | Broad covering `CustCode` lookup |
| 16 | `IX_OrdDT_ItemNo` | `OrdDT` | `search.js`, `topOrdersGallery.js` | Item SKU prefix searches |
| 17 | `IX_GMCust_CustName` | `GMCust` | `search.js` | Substring text search on customer names |
| 18 | `IX_OrdDT_OrdNo_Sales` | `OrdDT` | `customerSummary.js`, `orderVolumeSummary.js` | Aggregate `SUM(ItemQty/ExportQty/Amnt)` |
| 19 | `IX_GMGoodType_Code` | `GMGoodType` | `orderVolumeSummary.js` | Product category name lookups |
| 20 | `IX_OrdHD_Group` | `OrdHD` | `poTrackerAdvanced.js` | Composite group filter (`CustCode+Addr+Mat+DueDate`) |
| 21 | `IX_OrdDT_OrdNo_Detail` | `OrdDT` | `poTrackerAdvanced.js` | Full covering detail lines across all quantities/status |
| 22 | *(Covered by above)* | — | `topOrdersGallery.js` | Leverages #10 + #16 + #18 in combination |

---

## Architectural Notes & Milestones

### 1. Photo Bridge Architecture (Offloading Base64)
In the original legacy stored procedures, each procedure performed `LEFT JOIN GMItemPhoto` and executed `MAX(CAST(ItemPhoto AS VARBINARY(MAX)))` inside every aggregation CTE, grouping outer queries by multi-megabyte binary blobs.
- **Modern Solution:** The web application decouples photo delivery entirely from SQL queries. Backend routes query lightweight item SKUs (`SampleItemNo = MIN(OrdDT.ItemNo)`) and stream images on-demand via the dedicated Photo Bridge router (`/api/photos/ps|cad/:itemNo`).

### 2. Covering Indexes Strategy (planned)
`OrdHD` (~185k rows), `OrdDT` (~773k rows), `OrdTrackDT`, and the production step `{XX}SenDT`/`{XX}RecDT` tables are HEAP tables without order-number indexes.
- Planned indexes use `NONCLUSTERED`, `ONLINE=ON` (non-blocking), and `DATA_COMPRESSION=PAGE`.
- No clustered primary keys on the heaps, to avoid regression risk for the coexisting legacy desktop application. `OrdHD.OrdNo` and `OrdDT.(OrdNo, OrdLineNo)` also contain duplicates, so unique indexes are not possible.

---

## Central Analytical Database Views

### `dbo.VW_Web_SalesDashboard` (`sql/views/VW_Web_SalesDashboard.sql`)
The web-rule view (orders with a real PO number). Since 2026-12-18 no page reads it: the Top Item Gallery moved to `VW_Web_SalesAllOrders` (with the optional Exclude filter, which reproduces this view's numbers when all four PO values are excluded); Sales Summary and the Customer Matrix read `VW_Web_SalesAllOrdersHD` (amount, one row per order, cancelled orders counted, the legacy rule) and `VW_Web_SalesAllOrders` (quantity and items).

#### 📌 Business Logic & Data Normalization:
1. **Order Status:** Filters strictly for `ISNULL(OrdStatus, '') <> 'C'` (excludes canceled orders).
2. **Customer Status:** Filters strictly for `ISNULL(CustStatus, 'Y') = 'Y'` (active clients only).
3. **Order Prefix Exclusions:** Excludes `SUBSTRING(OrdNo, 1, 3) NOT IN ('BBP', 'BBK', 'BBS', 'BBL', 'BBT', 'BBD')` (filtering out internal, trial, or semi-finished jobs per finished goods reporting standards).
4. **Currency Standardization ($ USD):** Implements `ISNULL(DT.ItemExchAmnt, DT.ItemAmnt)` to convert foreign currencies (EUR, GBP, etc.) into USD using actual transaction rates, ensuring 100% reconciliation with corporate financial statements.
5. **Product Type Classification:**
   - `BBS`: Bracelet / Bangle
   - `BES`: Earring
   - `BNS`: Necklace
   - `BRS`: Ring
   - `Others`: Component parts and specialty accessories

#### 🎯 Financial Validation Benchmarks (Reconciled with 2025 Audit Reports):
- **Account `N044`:** 100% exact reconciliation
- **Account `N051`:** 100% exact reconciliation
- **Account `N066`:** 100% exact reconciliation
- **Account `U319`:** 100% exact reconciliation (Normalized Exchange Rate)
- **Account `N083`:** 100% exact reconciliation

---

## Usage Guidelines

- `views/VW_Web_SalesDashboard.sql` matches a production view (reference for disaster recovery; run only under DBA supervision).
- `indexes.sql` is planned, not deployed. `indexes-sales-analytics.sql` corresponds to the live `*_Dashboard_Fast` indexes (different names). Any index change is a DBA decision — see `docs/dba/index-gap-and-proposal.md`.
- `stored-procedures/` contains deprecated experimental scripts (**DO NOT RUN**).
- `_baseline/` holds unmodified legacy definitions preserved for rollback and schema verification.
