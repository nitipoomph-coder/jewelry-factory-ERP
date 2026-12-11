# Material Readiness (Planned)

> Status: **step 1 built** (backend 2026-12-02, frontend 2026-12-07; base tested by the user and committed in `acff487`). Overdue PO and past-due rules (section 16.2c) built 2026-12-08 on branch `feat/material-readiness-overdue`, tested by the user the same day. Design written 2026-12-01.
> Menu: Production group, right after `Production Forecast` (`pro-forecast`).
> Related memory/plan notes: findings (อะไหล่) + packaging only. Stone is out of scope for now.

## 1. Purpose (why this page exists)

The factory has a limited amount of findings (อะไหล่) and packaging in the warehouse, and many open orders that
all want to use them. The page answers one business question:

> **"With the material we have today, which order should we start first, which one can wait, and which one is
> blocked because we are short of something?"**

It is a **decision aid for ordering the work**, not a per-part stock report. The unit on screen is the **order
line** (`OrdNo` + `OrdLineNo`); the parts are the explanation behind each order's status.

**End goal (user, 2026-12-02): a day-by-day work plan, not only a status label.** The page should finally say
"on 3 Dec release orders A and B, on 5 Dec release C, D waits for parts until 10 Dec, so that everything is done by its
factory due date". Section 16 describes how we get there in four steps. Phase 1 (the buckets below) is step 1.

Typical sentences the page must let a planner say:

- "This order has all its parts and is due in 5 days: start it now."
- "This order also has all its parts, but it is due in 60 days: it can wait."
- "This order is due in 6 days and we are short of clasp `FS-CL001-001`: chase the purchase now."
- "This order is short of a part, but the PO arrives before the due date: just wait."
- "This order was already started / finished: tick it off, ignore it."

## 2. Scope

| In scope (phase 1) | Out of scope (later) |
|--------------------|----------------------|
| Findings (อะไหล่) from the **FD** system in `dbInventory` | Stone (`SN*`, `ST*`): the stone stock system is not real yet |
| Packaging from the **PK** system in `dbInventory` | Legacy `FT*` findings tables (14 years of history, kept for a possible future "usage trend" forecast) |
| Open orders from `dbGeneration` (`OrdHD` / `OrdDT`) | Writing anything to any database |
| Department workload: see section 15 (phase 2) | Hour-based capacity planning (needs data we do not have) |
| Release dates and the day-by-day plan: see section 16 (steps 2 and 3) | Writing the plan back to any system: the page only recommends |
| Bucketing, drill-down to the missing parts, "started / finished" status | Auto-creating purchase requests |

## 3. Hard rules (inherited from `CLAUDE.md`)

- **100% read-only database.** `SELECT` only, no DDL/DML, no new views or stored procedures.
- All grouping, allocation and bucketing happen in **Node.js** (backend) or React, never in SQL.
- Every display read uses `WITH (NOLOCK)` and `queryWithDeadlockRetry` (2 retries, then HTTP 503 "The database is busy right now...").
- No `SET TRANSACTION ISOLATION LEVEL`. No new indexes. `OrdNo` lookups scan the table, so **never loop per order**:
  fetch by date range / in bulk and join in memory.
- This page reads live data (no cache), like PO Tracker, because stock and issue status change all day.
- Deterministic output: every sort has a tie-breaker (`OrdNo`, `OrdLineNo`, part code).
- Standard envelope `{ ok, data?, error? }`, `try/catch` in every handler, parameterized queries only.

## 4. Data sources (verified read-only on 2026-12-01)

### 4.1 Findings (อะไหล่): FD system, `dbInventory`

| Need | Table / view | Columns used | Notes |
|------|--------------|--------------|-------|
| Which parts each order line needs | `FDOrdStockDT` | `OrdNo`, `OrdLineNo`, `ItemNo`, `ItemQty`, `FidCode`, `FidMat`, `FidDesc`, `FidUnit`, `FindingQty` (total needed), `IssQty` (issued), `ReqStatus`, `IssStatus` | ~8,000 rows, data since 2026-10-02, 1,469 items, 521 part codes |
| Order header for the FD rows | `FDOrdStockHD` | `OrdNo`, `DueDate`, `FidDueDate`, `CustCode`, `ProFac`, `DocuStatus`, `IssStatus` | |
| What was really issued | `FDOutStockDT` | `OrdNo`, `FidCode`, `IssQty` | Matches `FDOrdStockDT.IssQty` exactly in spot checks |
| Stock balance | `vwFDStockLedger` | `MoveType` (`IN` / `OUT`), `FidCode`, `Qty`, `DocuDate` | Balance = `SUM(Qty)` per `FidCode` (OUT rows are already negative). View starts 2026-10-07; **opening balances are `IN` rows with empty `RefFDPNo`** (section 6) |
| Purchase orders still open | `FDPurStockDT` | `FidCode`, `POQty`, `RecQty`, `RecStatus` (`N` / `P` open, `Y` done), `FidDueDate`, `DocuDate`, `VendorCode`, `OrdNo` | ~306,000 units open on 2026-12-01 |
| Vendor lead time | `FDVendorLeadTime` | `VendorCode`, `LeadDays` | Fallback when no better ETA exists |
| Shipment tracking / ETA | `FDPendingTrack` | `FDPurID`, `ListNo`, `EstArrivalCLLDate`, `ETA`, `IsDone` | Only 8 rows today; dates are strings, parse defensively |

Status meaning in `FDOrdStockDT`:

- `ReqStatus`: `Y` requisition raised, `P` partly, `N` not requested.
- `IssStatus`: `Y` issued to production, `N` not issued. **Remaining need of a row = `max(FindingQty - IssQty, 0)`**;
  rows with `IssStatus = 'Y'` need nothing more.

### 4.2 Packaging: PK system, `dbInventory`

| Need | Table | Columns used | Notes |
|------|-------|--------------|-------|
| Which packaging each order line needs | `PKReqStockDT` | `OrdNo`, `OrdLineNo`, `ItemNo`, `GoodCode`, `GoodType`, `GoodDesc`, `PackType`, `ItemQty`, `GoodQty`, `PurStatus`, `PurQty`, `SenQty`, `SenStatus` | 4,017 rows, 1,335 orders, 87 codes. Rows with empty `OrdNo` (e.g. shared Care Card) are not tied to an order: show them only in the parts view |
| Received | `PKInStockDT` | `GoodCode`, `GoodQty` | |
| Issued | `PKOutStockDT` | `GoodCode`, `GoodQty` | **No `OrdNo` column**: issue cannot be tied to an order |
| Open purchases | `PKPurStockDT` | `GoodCode`, `GoodQty`, `ReqQty`, `RefDocuNo`, `OrdNo` | Used for the incoming quantity |

- Balance = `SUM(PKInStockDT.GoodQty) - SUM(PKOutStockDT.GoodQty)` per `GoodCode`.
- `GoodCode` has **trailing spaces** (e.g. `"PKC04-002 "`): always `RTRIM` on both sides of every join.
- There is no balance table for PK; the balance is computed in Node.js.

### 4.2b Two databases, one connection

The page reads two databases through the single pool from `getPool()` (no second connection):

| Database | Holds | Used for |
|----------|-------|----------|
| `dbInventory` | FD findings, PK packaging | "What material we have and need" (phase 1) |
| `dbGeneration` | `OrdHD` / `OrdDT`, and the department Send/Receive tables (`GRSenHD`, `TBSenHD`, `ASSenHD`, `PLSenHD` ... 39 tables) | "What work there is" (phase 1 orders, phase 2 department workload) |

"FBE" is a factory code (`ProFac = 'FBE'`) inside `dbGeneration`, not a separate database. Other databases that contain
tables with similar names (`dbCanOrd`, `dbTmpGen`, `dbTGen`, `dbDemo` ...) look like copies or test data and are not used.
Cross-database reads use fully qualified names (`dbInventory.dbo.FDOrdStockDT`), as the existing procurement routes already do.

### 4.3 Orders: `dbGeneration`

| Need | Table | Columns |
|------|-------|---------|
| Header, due dates, customer, factory, closed flag | `OrdHD` | `OrdNo`, `CustCode`, `DueDate`, `CustDueDate`, `ProFac`, `CloseStatus` |
| Quantity and finished quantity | `OrdDT` | `OrdNo`, `OrdLineNo`, `ItemNo`, `ItemQty`, `FinishQty` |

- Same filters and customer-group mapping as `routes/productionForecast.js` (exclude `BBL`, `BBD`, `BBI`, `BBP` prefixes;
  factory filter FBE/FBD/CLL). Customer groups must come only from `config/customerGroups.ts` (do not copy code lists).
- **FD stock is one shared pool (decided 2026-12-08):** every FD document and the ledger is Location CLL, so stock is allocated across all factories by due date even when the page filters CLL or FBE. The filter only changes which lines are shown.
- **Three due dates exist; decided 2026-12-02 which one does what:**

  | Date | Meaning | Use on this page |
  |------|---------|------------------|
  | `OrdHD.DueDate` | Factory due: production must be finished by this day | **Primary**: decides "near due" and sorts the allocation order. Shown as "Factory Due" |
  | `OrdHD.CustDueDate` | Customer due: the customer must receive the goods | Shown in the table and drawer; drives the page only when the "Customer due" switch is on |
  | `FDOrdStockHD.FidDueDate` | Date the findings are needed | Not used to decide; show a warning when incoming parts arrive after it |

  Why: on 125 open orders the factory due date is on average 9 days earlier than the customer due date (0 to 17 days).
  Using the customer date would make orders look less urgent than they are.
  **Production Forecast uses `CustDueDate`**, so day counts will differ between the two pages. The column header says
  "Factory Due" and the page footnote explains it.
- `OrdHD.OrdNo` and `OrdDT.(OrdNo, OrdLineNo)` are not unique keys. Join defensively and de-duplicate in memory.

## 5. Definitions

- **Open order line**: `CloseStatus <> 'Y'` and `FinishQty < ItemQty`.
- **Started**: the line has FD rows and every one of them has `IssStatus = 'Y'` (findings already issued to production).
- **Finished**: `FinishQty >= ItemQty`, or the order header is closed.
- **Near due**: `DueDate (factory) - today <= nearDueDays` (default **30 days**, adjustable in the filter bar; decided 2026-12-02: vendor lead time is 7 days for almost every vendor and 14 at most, and a 14-day window would catch only 3 open orders today).
  Overdue lines (due date in the past) count as near due and carry an `Overdue` flag.
- **Part balance**: stock on hand for a part code (section 4).
- **Incoming**: open PO quantity (`POQty - RecQty` where `RecStatus` is `N` or `P`; PK: open purchase quantity) with an expected arrival date.
  Expected arrival = `FDPendingTrack.EstArrivalCLLDate` if present, else `FDPurStockDT.FidDueDate`, else `DocuDate + LeadDays`.
  (Exact priority to be confirmed against real rows before release.)
  A PO whose expected arrival is **before today** is overdue and is **not** counted as incoming (decided 2026-12-08, section 16.2c).
- **No recipe**: the order line has no row in `FDOrdStockDT` (orders from before 2026-10-02 are expected here). Never guess a recipe.
- **Stock not verified** (`noBaseline`, section 6): the balance of the part is negative or has issues without receipts, so it cannot be trusted yet.

## 6. Opening balance and the "stock not verified" flag (important)

### 6.1 How opening balances are stored (confirmed by the user and by the data, 2026-12-01)

Opening balances are **receipt rows in `FDInStockDT` that have no PO reference** (`RefFDPNo` is `NULL` or empty).
They flow into `vwFDStockLedger` as normal `IN` rows (the view contains every `FDInStockDT` row: 2,092 = 2,092), so
**the balance formula does not change**: `balance = SUM(Qty)` over the ledger.

What exists today:

| Doc | Date | Remark | Lines | Qty |
|-----|------|--------|-------|-----|
| `FDI26110004` | 2026-11-01 | `ยอดยกมา 01/11/2026 : FINDING_SILVER.xls` | 623 | 1,044,355.55 |
| `FDI26110005` | 2026-11-01 | `ยอดยกมา 01/11/2026 : FINDING_BRASS.xls` | 988 | 1,534,847.04 |
| `FDI26120002` | 2026-12-01 | (vendor `M088`, a one-line return `รับคืนจากPF2`) | 1 | 100 |

Notes:

- "No PO reference" also catches ordinary manual receipts such as the 2026-12-01 return, so **do not use it to decide
  "this part has an opening balance"**. It is only a way to tell where stock came from if we ever need to show it.
- Issues (`OUT`) only start on 2026-11-02, after the 2026-11-01 opening date, so the opening snapshot and the issues are consistent.
- Only 22 PO receipts (40,302 units) are dated before 2026-11-01, and 16 of those parts also have an opening row.
  If the opening snapshot already included them they would be counted twice. The effect is small; keep it in mind when
  checking numbers by hand (see open item 7).

### 6.2 What is still wrong after the opening balances

On 2026-12-01 the ledger has 1,733 parts and **206 still have a negative balance** (about 12%). 123 of them do have an opening
row, but it is smaller than what was already issued. 83 have no receipt of any kind. Example: `FB-CM003-003` has IN = 0 and
OUT = 118,668, so the balance is -118,668. `FTStockBalance` (legacy) does not agree with the FD ledger either.

Possible reasons: parts missing from the two spreadsheets, units that differ between sheet and order, stock issued that
was never received into FD. This is a data-quality issue in the stock system, not something this page can fix.

### 6.3 Rules so the page does not call an order "short" because of bad stock data

1. A part gets the flag **`noBaseline`** when its balance is `< 0` (`negative`), it has issues but no receipts in the ledger
   (`issuedNoReceipt`), or, for packaging only, it has no stock movement at all (`noRecord`).
   The flag is computed from the data, so it disappears by itself when the stock is corrected. **No code change is needed later.**
2. A `noBaseline` part is **excluded from the "short" decision**. A line whose only problem is a `noBaseline` part is
   shown as ready with a warning badge "stock not verified".
3. The same part is listed with the label "Stock not verified" in the parts view and in the line drill-down.
4. A banner at the top of the page shows how many parts are currently `noBaseline` (206 today), so users know how much to trust the result.

The same rule applies to PK parts (balance `< 0`). Today PK balances look sane (positive), but the rule costs nothing.

## 7. Bucketing and allocation algorithm

### 7.1 Buckets (the page's main grouping)

| # | Bucket | Rule | Planner action |
|---|--------|------|----------------|
| 1 | **Ready, due soon** | All parts covered (or only unverified) and near due | Start first |
| 2 | **Ready, time left** | All parts covered and not near due | Can wait |
| 3 | **Short, due soon** | Some part short, incoming does not arrive before the due date, and near due | Chase the purchase now |
| 4 | **Short, time left / waiting** | Some part short and (not near due, **or** incoming arrives before the due date) | Wait for incoming parts |
| 5 | **No recipe** | No FD rows for the line | Check manually |
| 6 | **Done** | Started or finished (shown with two separate ticks: *Started*, *Finished*) | Ignore |

Bucket 6 is evaluated first. Bucket 5 second. Then 1 to 4.

### 7.2 Allocation (stock is shared, so do not count it twice)

1. Build the list of open order lines with their remaining needs: findings (`FindingQty - IssQty`) and packaging (`GoodQty`).
2. Sort the lines by factory `DueDate` ascending, tie-breakers `OrdNo`, `OrdLineNo` (deterministic).
3. For every part code keep a running **available** quantity, starting at `max(balance, 0)`.
4. Walk the lines in order. A line is **covered** when, for every part it needs (findings **and** packaging),
   `available >= need`. A `noBaseline` part never blocks coverage.
   - If covered: subtract the needs from `available` (the line "reserves" the stock).
   - If not covered: it **still reserves** what is available (decided 2026-12-02). For each part the line takes
     `min(available, need)`, so a later line cannot take stock that an earlier (more urgent) order is already waiting for.
     The unmet part of the need is the line's shortage.
5. For an uncovered line, compute per part: `required`, `available at that moment`, `shortage`.
6. Second pass for incoming: add open PO quantity per part with its expected arrival date. A shortage is
   **covered by incoming** when the incoming quantity arriving on or before the line's due date is `>= shortage`.
   Incoming is also allocated in due-date order so two lines do not use the same PO twice.
7. Assign the bucket from section 7.1.

### 7.3 Order level vs line level

The bucket is calculated **per order line**. The order row in the UI shows the **worst** bucket of its lines
(order of severity: 3, 4, 5, 1, 2, 6) and expands to show the lines.

### 7.4 Units

Some findings are counted in length or weight (e.g. chain, `FidUnit` is not `PCS`/`PR`) and the needed quantity per
piece varies between orders. These parts are still allocated, but are tagged with their unit and a hint
"not counted in pieces" so nobody reads a chain length as a piece count.

## 8. API design (backend) — built 2026-12-02 (step 1)

Files:

| File | Purpose |
|------|---------|
| `backend/routes/materialForecast.js` | 7 bulk `SELECT ... WITH (NOLOCK)` reads, parameter checks, response envelope |
| `backend/services/materialForecastService.js` | Pure in-memory allocation and bucketing (no DB access, easy to test) |
| `backend/utils/deadlockRetry.js` | Shared `queryWithDeadlockRetry` + 503 message (same logic as the local copy in `routes/orderTracking.js`, which was left unchanged) |

Registered in `backend/server.js` (admin only):

```js
app.use('/api/material-forecast', authMiddleware, requireRole('admin'), requireMenu(['material-forecast', PRODUCTION_GROUP]), require('./routes/materialForecast'));
```

**One endpoint** returns everything the page needs (summary, lines with their parts, parts view), so the drill-down and the
parts tab need no extra request. The two extra endpoints planned earlier were dropped.

`GET /api/material-forecast`

| Param | Values | Default |
|-------|--------|---------|
| `dateFrom`, `dateTo` | `YYYY-MM-DD`, required, range at most 731 days | — |
| `dateBasis` | `factory` (`OrdHD.DueDate`) or `customer` (`OrdHD.CustDueDate`) | `factory` |
| `factory` | `ALL`, `FBE` (`ProFac` FBD/FBE), `CLL` (CLL or empty) | `ALL` |
| `material` | `both`, `findings`, `packaging` | `both` |
| `nearDueDays` | 0 to 365 | 30 |

Customer group filtering is done in the frontend with `config/customerGroups.ts` (each line carries `custCode`), so the
code lists are not copied into the backend.

Response `data`: `asOf`, `today`, `params`, `notes` (`packagingApproximate`, `packagingIncomingIgnored`),
`summary` (`lines`, `buckets` counts, `noBaselinePartsInUse`, `noBaselinePartsAll`, `partsShort`),
`lines[]` (order line, due dates, `daysLeft`, `overdue`, `bucket`, `started`, `finished`, `hasRecipe`, `readyDate`,
`shortParts`, `unverifiedParts`, `parts[]` with `need` / `allocated` / `shortage` / `incomingQty` / `eta` / `unverified` / `baselineReason`),
`parts[]` (per part: `balance`, `noBaseline`, `baselineReason`, `openNeed`, `allocated`, `shortage`, `incomingOpen`, `nextEta`, `lineCount`).

Reads (all bulk, joined in memory):

1. Lines on the page: `OrdHD` + `OrdDT`, not closed, due date in range, prefix and factory filters. Also every line due
   before the range and before today that is not finished, on an order with FD rows (column `InSelectedRange` = 0; section 16.2c).
2. Demand lines: every open order line whose order appears in `FDOrdStockDT` or `PKReqStockDT` (all dates, all factories),
   because stock is shared: an order outside the filter can still take stock first.
3. FD need (`FDOrdStockDT` + `FDOrdStockHD.FidDueDate`). 4. PK need (`PKReqStockDT` with an order number).
5. FD balance from `vwFDStockLedger`. 6. Open FD purchase lines (+ lead time, + latest open tracking row). 7. PK balance (in - out).

Measured on live data 2026-12-02: 5,502 lines for 2026-09-01..2027-03-31 in about 2 seconds.

Implementation facts learned while building (verified on live data):

- `FDOrdStockDT.FindingQty` is already in the **stock unit** (chain: metres, earrings: pieces), so it is compared with the
  ledger balance directly. Example: 45 cm chain x 25 items = `FindingQty` 11.25 (metres).
- Purchase lines with `POUnit = 'PR'` for a part stocked in `PC` are counted **x2** (1 pair = 2 pieces). Checked: `ReqQty`
  and the quantity received in the ledger are exactly 2 x `POQty` on those lines.
- Packaging codes with no stock movement at all (UPC / polybag labels `PKT01-…`, `PKT02-…`, printed per order) are
  flagged `noRecord` and treated as "stock not verified", otherwise they produced about 150,000 pieces of false shortage.
  **Replaced 2026-12-10 by the per-order PO rule in section 19** (the `noRecord` flag no longer applies to labels).
- `PKReqStockDT.OrdLineNo` is empty on 3,165 of 4,017 rows; packaging is matched to the first line of the same order + item.
- No "cancelled" status exists on `FDPurStockHD` (`N` / `P`), `PKInStockHD` or `PKOutStockHD` (`N` only), so no status filter is applied.
- ~~A purchase line whose expected arrival is already past is still counted as incoming (ready date = today).~~ Changed 2026-12-08:
  an overdue purchase line covers nothing; its open quantity is returned per part (`incomingOverdue`, `overdueEta`) and on
  each short line part (`overduePoQty`, `overduePoEta`) so the UI can show "PO overdue" (section 16.2c).

## 9. Frontend design

### 9.0 As built (2026-12-07)

Route `/dashboard/material-readiness`, menu id `material-forecast` (Production group, item role `admin`). The page uses the factory due date by default. A "Factory due | Customer due" switch in the filter bar (added 2026-12-09, page state only, not saved) sets `dateBasis`; when it is Customer, everything follows that date: range filter, allocation order, buckets, "due soon", days left, parts vs due, the past-due sentence and the labels. Each line carries `due` (the date in use), `factoryDue` and `custDue`; the screen decides on `due`. Pieces in the summary are the pieces still to produce (`itemQty - finishQty`).
Layout follows the user's earlier choice (Board with item photos + Timeline), with an executive summary on top and the table as drill-down.

| File | Purpose |
|------|---------|
| `src/pages/MaterialReadinessPage.tsx` | Page shell |
| `src/components/dashboard/materialReadiness/MaterialReadinessDashboard.tsx` | Filters (due basis, dates, factory, customer group, material, near-due days), data load, banner, view switch |
| `.../MaterialKpiStrip.tsx` | Headline sentence + one cell per bucket (lines and pieces); a cell opens the table filtered to that bucket |
| `.../MaterialBoard.tsx` | 4 status columns, item photos, at most 12 cards per column, "Show all N in table" |
| `.../MaterialTimeline.tsx` | Ready date vs factory due, at most 40 rows, today line, "PO overdue" and "unknown ready date" shown |
| `.../MaterialTable.tsx` | All lines, search, bucket filter, 100 rows per "Show more"; both due dates are columns, "Days left" names the one in use |
| `.../MaterialLineDrawer.tsx` | Parts of one line (findings and packaging), shortage, PO arrival, not-verified reasons |
| `.../MaterialPartsTable.tsx`, `MaterialPartDrawer.tsx` | Parts view (4th view) and the drawer of one part: who needs it, in due-date order, and who gets stock |
| `.../MaterialPhotoLightbox.tsx` | Enlarged photo shared by both drawers |
| `.../MaterialReadinessSkeleton.tsx`, `MaterialItemPhoto.tsx`, `materialFormat.ts` | Skeleton, lazy photo with fallback, date and quantity helpers |
| `src/services/materialForecastAPI.ts`, `src/types/materialForecast.ts`, `src/config/materialBuckets.ts` | API client, types (re-exported from `types/index.ts`), bucket ids, labels, colours, caps |

Decisions in the build:

- **Parts view** (built 2026-12-09, decided in grilling Q1-Q6): the 4th view after Board, Timeline and Table, using the same top filters. It lists the parts used by the lines in view (customer group, factory, dates, material), worst shortage first, 50 rows per "Show more" (each row has a part photo). The stock numbers (On hand, Open need, Short, PO open, status) come from `data.parts` and cover **all open orders**, because stock is shared across factories and dates; only "Lines in view" follows the page filters, and the toolbar says so. Columns: Part (photo, code, description up to 3 lines), On hand, Open need, Short, PO open (quantity, first date, overdue quantity), Lines in view, Status (OK, Short with PO covers / too small / overdue / no PO, Not verified). Search by code or description, chip "Short only". Clicking a row opens a drawer with the figures and the lines in view that use the part in due-date order (Needs, Gets, Short per line); a line opens the normal line drawer on top, and closing it returns to the part. A part with unverified stock shows "Not verified" and is never counted as short. Packaging follows the Material filter, with a "packaging" tag. Excel export is not built (postponed until purchasing asks). No backend change: the data was already in the response.
- Default date range is today - 30 days to today + 90 days (the API allows up to 731 days).
- The customer group is applied in the browser with `getCustomerGroupId`; KPI numbers, board and table all use the filtered lines.
- Item photos use the Photo Bridge (`psPhotoUrl`), `loading="lazy"`, and an icon when the file is missing.
  The frame has the photo's own 4:3 shape (width = 4/3 of the height) and shows the whole picture (`object-contain`, no zoom, no crop), like the Top Item Gallery. Every product photo is a 1024x768 template with white margins, a side view and a size label. A square frame with a zoom (tried 2026-12-08) cut tall pieces such as necklaces, so it was removed on 2026-12-09. Part photos use their own width. Clicking a photo still shows the full image.
  Type names come from `dbGeneration.dbo.GMGoodType`; the letter in the item number matches `OrdDT.ItemType` on all but 14 of about 31,000 lines.
- **Part (finding) photos** are in the drawer: a 48 px thumbnail per finding, click to enlarge. Source: `CostDB.dbo.Fitting_Code.FitImage` (binary), matched on `FitNum` = FD part code (checked 2026-12-07: 526 of 531 FD parts matched, all with a real, different JPEG; 8,270 of 8,280 open need rows covered). Served by `GET /api/photos/fitting/:code` (`backend/routes/fittingPhotos.js`): one parameterized `SELECT` per part, in-memory cache (400 parts) and browser cache. The old `GMGoodFitting.GoodPic` in `dbInventory` is not used: for FD parts it holds one identical placeholder image. Packaging has no photos. Board and Timeline are capped so a page never asks for more than about 50 photos at once.
- Refetch dims the content (`opacity-50 pointer-events-none`); the skeleton is only for the first load.
- Text is kept minimal (decided 2026-12-07 after the first browser test): the summary is numbers only, Board cards have three short lines (item and pieces, order and due, status without part codes), and the data notes sit in a collapsed "Data notes" control. Part codes and details are in the drawer.
- The data notes state which due date is used, how many parts are unverified and that packaging is approximate. The FD-issue warning is a visible bar at the top of the page (moved out of the data notes 2026-12-08) and appears only while fewer than 10% of lines with a recipe are marked started (thresholds and removal instructions in `config/materialBuckets.ts`).
- The near-due box applies on blur or Enter, so typing does not refetch.
- Money is not shown yet (needs `ItemPrice` in the backend line read).

### 9.1 Original design notes

Planned files (follow existing `productionForecast` naming):

| File | Purpose |
|------|---------|
| `src/pages/MaterialReadinessPage.tsx` | Page shell |
| `src/components/dashboard/materialReadiness/MaterialReadinessDashboard.tsx` | Filters, summary, list |
| `.../MaterialReadinessSkeleton.tsx` | Loading skeleton that matches the final layout |
| `.../MaterialBucketSummary.tsx` | One row of bucket counts that also acts as the bucket filter |
| `.../MaterialOrderTable.tsx` | Order lines grouped by bucket, resizable columns via `useColumnWidths` |
| `.../MaterialLineDrawer.tsx` | Drill-down for one line (missing parts) |
| `.../MaterialPartsTable.tsx` | Parts view (secondary tab) |
| `src/services/materialForecastAPI.ts` | API client (no `fetch` inside components) |
| `src/config/materialBuckets.ts` | Bucket ids, labels, colour tokens, order of severity (single source of truth) |
| `src/types/index.ts` | `MaterialBucket`, `MaterialLine`, `MaterialPartStatus`, etc. |

Page order (per the dashboard standard): `Filters -> Summary -> Explanation -> Details/Action`.

1. **Filters**: due-date range, customer group, factory, "near due (days)" (default 14), Findings / Packaging / Both.
2. **Banner** (only when relevant): "N parts have an unverified stock balance, results for those parts are not verified."
3. **Summary row**: count of lines per bucket (label, value, unit "order lines", period). Clicking a bucket filters the table.
4. **Main table**: order lines, grouped/sortable by bucket then due date. Columns: bucket, order, line, item, customer,
   due date, days left, qty, missing-parts summary, *Started* tick, *Finished* tick, warning badges.
5. **Line drawer** (click a row): the parts of that line with required / available / shortage / incoming + arrival date,
   and the flags `noBaseline`, "not counted in pieces".
6. **Parts view** (second tab): one row per part for people who want the stock angle.

UI rules to respect:

- Flat surface, spacing and hairlines only; **no frame inside a frame**.
- Theme tokens only (`--color-ui-*`, chart/table tokens); no hardcoded colours; check all three themes.
- No transitions or animations on table rows/cells. Resizable columns with `hooks/useColumnWidths.ts`.
- Loading: skeleton on first load that matches the layout; on refetch use the dim effect (`opacity-50 pointer-events-none`, ~450 ms), no spinners.
- Bucket colours must work without colour alone (label + icon from `lucide-react`); contrast at least 4.5:1.
- Responsive per the system standard: verify at 390x844, 1440x900, 2560x1440 in `royal-white`, `dark-gold`, `modern-dark`.
- Use `app-content-frame--dashboard-wide` (wide table).

## 10. Menu, routing and permissions (checklist)

- `src/config/menuConfig.ts`: add `{ id: 'material-forecast', label: 'Material Readiness', path: '/dashboard/material-readiness' }` after `pro-forecast`.
- `src/App.tsx`: route `/dashboard/material-readiness`.
- `src/config/breadcrumbs.ts` and `src/contexts/BreadcrumbContext.tsx`: breadcrumb entry.
- `src/components/admin/MenuPermissionsModal.tsx`: add the id to the Production list (next to `pro-forecast`).
- `backend/server.js`: mount the route with `requireMenu` (section 8).
- `backend/services/auditService.js`: add page/API path labels like the Production Forecast entries.
- Default roles: **admin only** (decided 2026-12-02). Use `roles: ['admin']` in `menuConfig.ts`; the Production group id still goes into `requireMenu`.
- Update `docs/auth/routing-and-permissions.md` (API to menu table) and `docs/api/endpoints.md`.

## 11. Edge cases

**Very few FD issue rows (observed 2026-12-07; the cause is not confirmed by the user).** `FDOutStockDT` went from 7,673 rows to 37 and `FDOrdStockDT.IssStatus = 'Y'` from about 7,660 rows to 35.
The two opening-balance documents (`FDI26110004`, `FDI26110005`) are unchanged, so negative balances disappeared (206 of 1,733 parts down to 1 of 1,681)
because the issue rows are gone, not because stock was recounted (this is our reading of the numbers). Consequences: parts balances are probably overstated, "Started" is almost empty,
and lines already in production now show as ready or short (buckets on 2026-12-07: ready due soon 1,207, short due soon 407, short waiting 366, done 575).
The page shows a note and does not work around it. The owner of the FD data is outside this project; fix at the source, or decide later on a cut-off date
for orders to include.

Update 2026-12-08: the table `FDOutStockDT_Bak_FDO26110005_20261202` (2,245 rows) shows that issue document `FDO26110005` was
taken out on 2026-12-02 after being backed up, so the removal looks deliberate (wrong entry). Only 4 issue documents remain and the
last is dated 2026-12-01: no issue has been keyed into FD since. Need, receipts (to 2026-12-08) and POs are current.
Decisions: the warning is now a visible bar at the top of the page and disappears by itself when issues are keyed again.
The user asks the warehouse whether issues are keyed into FD every day. Only if FD issues will **not** come back: mark FBE lines
as started from the first department Send document, and show CLL lines as "started: unknown" (not built).

| Case | Behaviour |
|------|-----------|
| Order line before 2026-10-02 (no FD rows) | Bucket 5 "No recipe", never guessed |
| Part balance negative / no receipts | `noBaseline`, never causes "short" (section 6) |
| Part code with different spellings or trailing spaces | `RTRIM`/`UPPER` on join keys |
| Duplicate keys in `OrdHD` / `OrdDT` | De-duplicate in memory by `OrdNo` + `OrdLineNo` |
| PK row without `OrdNo` | Parts view only, not used for order readiness |
| Packaging already issued but order not finished | `PKOutStockDT` has no order link (only free-text remarks such as `PO032_MMX KG`) and `SenQty` / `SenStatus` are empty on every row, so issue per order is unknowable. Packaging need is counted only for lines that are not Started / Finished, and packaging results carry the label "approximate" |
| Line with no packaging need in PK (added 2026-12-09) | `PKReqStockDT` has per-order rows only for tickets and labels (PKT); boxes, pouches and cards (PKC, PKA) have no order number. On 2026-12-09, 3,940 of 4,325 open lines (91%) had no PK need row, so the system cannot tell "needs none" from "never keyed". The page never calls such a line packaging-ready and shows it by order type (rule in `packagingRecordStatus()`, prefixes in `PK_ORDER_PREFIXES`, checked 2026-12-10 on open lines): **BBC** with no row = "No record" (a data gap to chase: 10% of 4,239 BBC lines have rows, newer order blocks far fewer, so rows are keyed late or in stages); any **other type** (BBQ, BBX, BBT, LBS, BBS, BBK, BBA, BBR, LBC, LBT: 0 of about 1,000 lines have rows) = "Not in PK" (expected, PK is not used for them). Table column "Packaging", drawer note and two data notes (counts) show this whenever Material is not "Findings". For one BBC item (BES36780F) the label codes per order match `Item_Package` for each ship-to; card, box and pouch slots are never created per order. A standard item-to-packaging list exists in `CostDB.dbo.Item_Package` (per item and ship-to, 16 slots T01-T04, C01-C08, A01-A04), but it covers only 388 of 2,721 open items; not used yet (next steps in the packaging plan) |
| PO row `RecStatus = 'P'` (partly received) | Incoming = `POQty - RecQty` |
| Due date null | Sorted last, never "near due", shown as "No due date" |
| Chain / length parts | Tagged "not counted in pieces" |
| Closed order (`CloseStatus = 'Y'`) | Excluded from open lines |

## 12. Open items (to confirm before or during build)

1. ~~"Near due" default~~ Decided 2026-12-02: 30 days, adjustable.
2. ~~"Done" split~~ Decided 2026-12-02: keep *Started* (FD `IssStatus = 'Y'`) and *Finished* (`FinishQty`) separate.
3. Incoming ETA priority (`FDPendingTrack` -> `FidDueDate` -> `DocuDate + LeadDays`): verify with real rows.
4. ~~Packaging `SenQty` / `SenStatus`~~ Checked 2026-12-02: always empty, so they cannot show issue per order. Packaging stays approximate (section 11).
5. ~~Default menu roles~~ Decided 2026-12-02: admin only.
6. ~~Short line reserves stock?~~ Decided 2026-12-02: yes, it reserves what is available (section 7.2).
7. ~~Opening snapshot vs October receipts~~ Answered 2026-12-02: the opening balance is last year's `IN` rows used as the opening, so it is separate from the October PO receipts and there is no double count. Still spot-check the 16 overlapping parts.

## 13. Build phases (phase 1 = step 1 of section 16)

1. **Backend first**: bulk queries, allocation, bucketing, the three endpoints. Check the numbers by hand against 5 real
   orders (FD/PK documents in the old system) **before** building the UI.
2. **Frontend**: types, service, config, page, table, drawer, skeleton, filters.
3. **Wiring**: menu, route, permissions, audit labels, breadcrumbs.
4. **Docs**: update this file, `docs/api/endpoints.md`, `docs/auth/routing-and-permissions.md`, the Business Modules table in
   `CLAUDE.md`; add to `docs/debug-history.md` only if a bug is found.
5. **Checks**: `npx tsc --noEmit -p tsconfig.app.json` and `npm run lint` (frontend), health check on the backend, visual
   check in three themes and three screen sizes.
6. **Commit only after the user has tested.**

## 14. Facts found while researching (2026-12-01)

- Opening balances (2026-11-01, silver + brass spreadsheets) are already in `FDInStockDT` as rows without `RefFDPNo`; 206 of 1,733 parts are still negative.
- `dbInventory` has 128 tables. Findings: `FD*` (new), `FT*` (legacy, 724,337 rows in `FTOrdStockDT` since 2012). Packaging: `PK*`. Stone: `SN*` / `ST*` (`SNOrdStockDT` is empty).
- Existing `Production Forecast` (`routes/productionForecast.js`) is order-based by `CustDueDate`; it has nothing to do with stock. This page uses the factory `DueDate` instead (section 4.3).
- `vwFDStockLedger` has no definition visible through `OBJECT_DEFINITION` (null), so treat it as a black box and verify totals against `FDInStockDT` / `FDOutStockDT` when testing.
- `FDOutStockDT.IssQty` equals the sum of `FDOrdStockDT.IssQty` for the same order and part in the samples checked.

## 15. Phase 2: department workload (planned, not designed in detail)

Question: **"How much work does each department have, and how much is about to arrive?"** It sits on top of the order buckets
and helps to avoid releasing an order into a department that is already overloaded.

### 15.1 Two measures

| Measure | Meaning | Reliability |
|---------|---------|-------------|
| **Work in progress now** | Pieces currently inside each department = received minus sent | Direct from the data |
| **Work about to arrive** | Pieces of orders in buckets 1 and 2 (material ready) that still have to pass each department | Estimate |

- Source for WIP: the department tables in `dbGeneration` (`{XX}SenHD/DT`, `{XX}RecHD/DT`), filtered by `ProFac`,
  same method as `docs/modules/fbe-order-tracker.md` (`balance = RecQty - SenQty`). The step list (Grind, Tumbling 1/2,
  Assemble 1/2, Laser 1/2, Filing 1/2/3, Polish 1/2, Epoxy, Lapping, Copper, IQC, Plating) comes from `routes/orderTracking.js`.
- "About to arrive" only counts pieces, not hours: the data has no time per step. Hours would need a rate per department
  (taken from history or typed in by a planner); not in scope until requested.
- `OrdWeekPlanHD` (weekly plan) may help; to be checked before design.

### 15.2 Open questions for phase 2

1. Show **pieces**, **orders**, or **days/hours** per department? (pieces and orders are possible now)
2. FBE only (17 steps) or every factory including CLL? CLL steps are not documented here yet.
3. Do all department tables contain complete data for the period? Only the table names were checked so far.
4. Show a warning on a ready order when its next department is overloaded? Needs a definition of "overloaded".

### 15.3 Build note

Do it after phase 1 is tested. It reuses the same filters and the same page; add a "Departments" tab and a per-department
strip, not a separate module.

## 16. From status to a day-by-day plan (release planning)

The page is a **forecast**: it looks forward in time and tells the planner what to do on which day. It only recommends.
Nothing is written to any database (read-only rule); the planner decides.

### 16.1 Four steps, ordered by how far we can trust the data

| Step | What the user gets | Data needed | Trust |
|------|--------------------|-------------|-------|
| 1 | Buckets (section 7) + **material ready date** + **days left to factory due** | Verified in sections 4 to 6 | High |
| 2 | **Release window**: earliest and latest day to release each order into production | Step 1 + a production duration per product category | Medium, always labeled "estimate" |
| 3 | **Daily calendar**: which orders to release on which day, with a daily limit on pieces | Step 2 + a daily limit typed by the planner | Medium |
| 4 | Department workload from real movements (section 15) | Department Send/Receive tables | Later |

### 16.2 Definitions for steps 2 and 3

- **Material ready date** (per order line): today if every part is covered; otherwise the latest expected arrival date among
  the short parts (section 5, "Incoming"). If there is no incoming quantity that covers the shortage the date is "unknown" and the line is flagged.
- **Earliest release** = material ready date (never earlier than today).
- **Latest release** = factory `DueDate` minus the production duration of the line's product category.
- **At risk** = earliest release is later than latest release. Show how many days late the line is expected to be.
- **Recommended release day**: walk lines by factory due date; place each on the earliest day inside its window where the
  daily piece limit is not exceeded; if no day fits, mark it "cannot fit".
- Output example: "Material ready 15 Dec, latest release 8 Dec: 7 days late, chase the purchase or accept the delay."

### 16.2b Built 2026-12-08: parts arrival vs factory due (no standard production days)

Planning has no standard production days (user, 2026-12-08: "the only rule is not to go past the due date"), so steps 2 and 3 below are **not built**. What is built needs only data we already trust:

- Rule: for a line still waiting for parts, compare **material ready date** with **factory due**. After due: "Parts N d after due" (red). Before due: "Parts in N d before due" (green). Two cases with no usable date: the missing parts have no PO that covers them, "No PO for missing parts" (amber); or a PO exists but its date has passed and the line is still short, "PO overdue, arrival unknown" (red). A line that is ready today shows only the normal days left.
- Helper: `dueMargin()` in `materialFormat.ts` (frontend only, no API change).
- Shown in: Board card (third row, right), Table (column "Parts vs due"), line drawer (under Material ready), and one summary sentence under the KPI strip (lines and pcs that get parts after due, and lines with unknown arrival). The Timeline already drew the same late / slack bars.
- If planning later gives standard days, add them in `src/config/` and extend `dueMargin()` with a "latest release" date; nothing built here needs to be undone.

### 16.2c Built 2026-12-08: overdue POs and past-due lines

Decided with the user 2026-12-08 (data checked the same day: 31 of 126 open FD PO lines were past their date, 23 of them by 1 to 7 days, none by more than 30;
2,097 open lines were past the factory due date, the 434 more than 90 days late had no FD recipe at all, the oldest from 2018).

- **Overdue PO covers nothing.** A PO lot whose expected arrival is before today is not allocated to any line, with no grace days.
  A line that depended on it has no material ready date, so when it is near due it moves to "Short, due soon". The lot's open quantity
  and earliest date stay visible: drawer "PO overdue since …", table "(PO overdue)", status "Short · PO overdue", Parts vs due "PO overdue, arrival unknown".
  `waitsOnOverduePo()` in `materialFormat.ts`. First run: 6 lines moved from "Short, waiting" to "Short, due soon" (5 others that had used an overdue PO were covered by a later PO that still arrives before due).
  A short line whose PO arrives today has ready date today and shows only its days left (before this change it showed "PO overdue" or "No PO").
- **Past-due lines always shown.** A line due before the From date (and before today), not finished, on an order with an FD recipe, is shown
  whatever the From date. Such a line is dropped when the line itself has no recipe, so stale unclosed orders do not fill "No recipe".
  First run (default range): +153 lines.
- **Past-due figures** (shortened 2026-12-11: a row of short figures "Lines: Past due N · Parts arrive late N · PO overdue N · No PO N" instead of four sentences; pieces and the full wording are in the tooltip; the provisional-numbers banner is one line and its second sentence moved into Data notes; in Packaging stock the long notes sit in a folded "How to read this list"). Under the KPI strip, "Past due N" (was: "N lines (N pcs) are past the factory due date"), counting lines that are overdue and not started
  or finished (`isOpenOverdue()`). Clicking it opens the Table filtered to those lines (chip "Past factory due ✕"); a bucket filter and this
  filter are never active together.

### 16.3 Production duration (decided 2026-12-02)

History cannot give a trustworthy duration (section 17), so:

1. **Standard duration per product category** (BBS, BES, BNS, BPS, BRS, BTS, ...), in days from release to finished, stored in
   `src/config/` (single source of truth, never hardcoded in components), editable per factory (CLL, FBD/FBE).
   Every shown estimate is labeled "standard duration set by planning".
2. **FBE only**: also compute the median and 90th percentile from the real department movements (first Send of the first
   department to last Receive of the last department) and show them as a **reference next to the standard value**, so
   planners can correct the standard. The factory code differs by table: `OrdHD.ProFac` says `FBD`, the step tables say `FBE`; map them explicitly.
3. **CLL**: standard duration only, until real department movements exist for CLL.
4. Open: who owns the standard values, and the first set of numbers (to be given by planning).

### 16.4 Daily limit

There is no department capacity in the data. Step 3 uses a **single daily limit of pieces to release**, typed by the planner in
the filter bar (stored per user, default: no limit). It becomes a per-department limit when step 4 exists.

## 17. Why history is not used for durations (checked 2026-12-02, read-only)

- `OrdHD.FinishDate` is set in batches: 567 orders share 2026-07-31, 533 share 2026-05-09, 420 share 2024-10-05.
  For recent orders it is 2026-12-02. It is a close/sync date, not the production finish date.
- `OrdHD.FPackDate` of most CLL orders is `2026-12-02 11:46:12` (a sync run). Computing "pack date minus plan date" gives
  durations around 23 days and "late" for 83 to 99 percent of orders, which is an artefact.
- Stage finish dates (`F...Date`) exist mostly for CLL Polish/QC/Pack (about 13,000 of 19,000 orders) and carry the same batch problem; Grind and Assemble are almost empty.
- CLL orders have no rows in the department Send/Receive tables (`GR`, `TB`, `AS`, `PL`, `IQ`); those hold FBE/FBD movements.
- FBE department movements are real documents: 1,503 orders passed Grind in the last 12 months. Only these can feed a data-driven duration.

**Rules:** never use `OrdHD.FinishDate`, `FPackDate` or other `F...Date` columns to measure durations or lateness.
Never claim "orders are usually late by N days" from these columns.

## 18. Search page (item / part / order / PO) with quantity, price and details (user request 2026-12-10)

**Decided 2026-12-10 (grill session, all answered "yes" to the recommendations):** one box, any code, results grouped (Item / Part / Order / PO) with counts; own menu item `material-search` ("Search", Production group, admin only); prices stay in each document's own currency and are never converted or added across currencies; starts-with match, minimum 3 characters; all orders (open and closed), newest first; FD and PK purchase orders both; details open in a right drawer and items and orders link to each other. Built in two rounds, tested by the user between them.

**Round 1 built (Item + Order):** `GET /api/material-search?q=` (items and orders that start with the text, 20 per group), `/item?itemNo=` (order lines newest first with a cap of 2,000, summary per customer and ship-to with quantity, price range and amount per currency, findings used with quantity per piece, standard packaging from `Item_Package` per ship-to, PK per-order codes) and `/order?ordNo=` (header, lines, findings and packaging need per line). Files: `backend/routes/materialSearch.js`, `frontend/src/components/dashboard/materialSearch/` (`MaterialSearch.tsx`, `SearchDetailDrawer.tsx`, `searchFormat.ts`), `services/materialSearchAPI.ts`, `types/materialSearch.ts`, `pages/MaterialSearchPage.tsx`. Measured on live data: search 0.2 to 0.3 s, item detail 0.35 s (BES36780F, 14 lines), order detail 0.05 s. The order drawer lists the need per line; it does not reuse the readiness line drawer (that one needs the allocation result), so no ready or short status is shown there.

**Round 2 built (Part + PO):** the search box now also returns parts (findings from the stock ledger and `Fitting_Code`, packaging from PK documents and `Packaging_MasterFile`) and purchase orders (FD `FDPurStockHD`, PK `PKPurStockHD`). `GET /api/material-search/part?code=` (a code starting with `PK` is packaging, anything else is a finding): stock on hand, open need by order (earliest factory due first), every PO line holding the part with price, and the items that use it (findings: quantity per piece; packaging: items whose standard list holds the code and items with a PK need per order). `GET /api/material-search/po?docuNo=` (FD first, then PK): header, lines with price, amount, linked order, due or arrival, and totals per currency. Files: `backend/routes/materialSearchPartsPo.js`, shared helpers in `backend/services/materialSearchShared.js`. The need queries read the order lines and the order headers apart, because joining `FDOrdStockDT` to `OrdHD` scans the header table once per row (3 s); apart they take about 0.25 s per part.

**Price facts checked 2026-12-10 on real values (read-only), and what the page does about them:**
- **FD purchase orders:** every one of the 349 headers says `CurrCode = Baht`, but the lines say RMB, BAHT, Baht or THB (sample: a line of 6,000 pieces at 0.035 RMB = 210, header total 210 "Baht"). The page reads the **line** currency and writes BAHT, Baht and THB as THB. Line amount = quantity times unit price on every row of the 15 largest currency and unit groups (the first 15 of 27 were inspected), but the price unit can differ from the order unit (for example price per G on a PC line): the unit is shown next to the price and nothing is converted.
- **PK purchase orders:** the header currency is empty on all 3,877 lines and only 558 lines carry a price. Since 2026-12-10 the page shows them as **THB** (the user confirmed all PK purchase orders are in baht; the constant is `PK_DEFAULT_CURRENCY` in `services/materialSearchShared.js`), so a PK total can now be added to other THB totals. FD currency is still read from each line. Received quantity is not kept (`SenQty` is empty), so a PK PO line counts as open until its document is closed (status Y) or `PKPendingTrack` shows an arrival.
- **Standard price from `CostDB.Fitting_Code` is not shown:** `Supp_UnitPrice` holds a unit word (Piece, Roll, Gram) and not a price, and `Supp_Curr` is empty on 2,413 of 6,926 rows. The price shown is the one on the PO lines (latest first).
- A stock figure is flagged, not hidden, when the part has no stock movement or the balance is negative (same idea as the readiness page).

(Original request and data map below.)

Goal: one place to type a code and see everything related, with quantity, price and details (customer, ship-to, and so on).
Not designed yet; the questions below must be answered first (grill session). Read-only rule applies.

Searches wanted:
- **Item**: which parts (findings) and packaging it uses; which open orders have it, with customer and ship-to.
- **Part / packaging code**: stock balance, open need by order, open POs (qty, date, supplier), price.
- **Order**: its lines, parts per line, packaging, customer, ship-to, due dates, prices.
- **PO** (spare-part and packaging purchase documents): lines, supplier, qty, arrival, price.

Where the data is (checked 2026-12-10, columns only, values not yet validated):

| Need | Source |
|---|---|
| Order price, currency, ship-to, customer | `OrdDT.ItemPrice`, `OrdDT.ItemExchPrice`, `OrdHD.CurrCode`, `OrdHD.CustCode`, `OrdHD.CustMultiAddr` |
| Part price (purchase) | `FDPurStockDT.PricePerUnit`, `PriceUnit`, `CurrCode`, `TotalAmount`; received price `FDInStockDT.PricePerUnit`, `CurrPrice`; standard price `CostDB.Fitting_Code.Supp_UnitPrice`, `Supp_Curr` |
| Packaging price | `PKPurStockDT.GoodPrice`, `GoodExchPrice`; currency in `PKPurStockHD.CurrCode` |
| Item to packaging standard | `CostDB.Item_Package` (388 of 2,721 open items) |
| Item to findings | no standard list found; only per-order need rows (`FDOrdStockDT`) |

Known limits to state on the page: packaging per order exists for labels only; "item uses X" for findings comes from past or open orders, not a standard recipe.

## 19. Packaging labels decided by their own PO (2026-12-10)

Labels (PKT: ticket, polybag label, other label) are printed and bought per order and show almost no stock movement (only
PKT04-016 has any), so a stock balance says nothing about them. Before this change 8 of 9 label codes were "Not verified" and
PKT04-016 looked 73,130 pieces short although every order's label had arrived.

Rule (`buildMaterialForecast`, `isLabelCode`): for each open order line and label code, take the PO lines of the **same order
and code** (`PKPurStockDT.OrdNo` + `GoodCode`; one PO line may name several orders separated by white space) and their arrival
(`PKPendingTrack` by `DocNo` + `ListNo`, latest row):
- **Arrived**: every such PO line has an arrival date in the tracking table, or tracking is marked done, or the PO document is closed (`DocuStatus = Y`). The label counts as available.
- **Waiting**: a PO line has not arrived and is not overdue. The line is short with "PO date" (expected date: tracking `EstArrivalCLLDate`, then `ETA`, then the PO `DeliDate`; no date = "PO open, no date").
- **Overdue**: every pending PO line has an expected date before today. It covers nothing (same rule as findings) and shows "PO overdue since ...".
- **No PO**: the order has a label need but no PO line for that code. Not verified (never "short"). Exception, **made in-house** (user, 2026-12-10): PKT04-003, PKT04-004 and PKT04-005 are made by the factory, so with no PO they count as covered and show "Made in-house" (list `IN_HOUSE_LABELS` in `services/materialForecastService.js`; 24 lines on 2026-12-10, 12 + 8 + 4, none changed bucket for lack of the label). Any other label with no PO stays "Not verified".
Quantities are not compared (a label PO is raised per order). Labels never take part in stock allocation. The Parts view shows "—" for On hand and the status "Waiting · PO open / overdue", "Not verified" or "OK".

Tracking dates are free text: DD/MM/YYYY (2,836 rows), DD/MM/YY (465), YYYY-MM-DD (284), and a few that are not dates ("SHIPPED" counts as not arrived; other non-date text counts as an arrival note). One reader (`trackingDate` in `backend/utils/pkTracking.js`) is used for labels, packaging stock, Search and the findings ETA. Until 2026-12-11 the findings ETA used its own `parseLooseDate`, which did not read DD/MM/YY; measured then: of 95 open FD PO lines only 6 have tracking text, 5 were read correctly and 1 was missed (FB-CF001-037, `08/12/26`, fell back to the PO due date 9 Dec, one day late). After the switch the readiness summary and every line were identical, only that part's overdue ETA moved to 8 Dec.

Measured on live data (2026-12-10, same inputs before and after): lines with a label that is arrived 984, overdue 6, no PO 24; `noBaselinePartsInUse` 8 to 0; 31 lines moved from "Short, due soon" to "Ready, due soon" (false shortage removed). Remaining label shortages: PKT01-006 2,706 pcs (PO due 7 Dec, no arrival recorded), PKT01-004 and PKT02-013 621 pcs each (due 30 Nov).

## 20. Customer, ship-to and cust item on order lines (2026-12-10)

Shown in the line drawer and as table columns (Group, Ship to, Cust item): customer code and customer group. **Customer names are never shown** on the readiness or Search pages (user rule, 2026-12-10; the existing customer search also shows the code only), and the endpoints do not send them, customer group (`config/customerGroups.ts`, the same groups as every page), ship-to (`OrdHD.CustMultiAddr`) and the customer's own item code.
Cust item comes from `CostDB.dbo.MasterFileProduct` (`Item_no`, `Ship_to`, `Cust_Code`, `CustItem`): exact match on item + ship-to; else the item's code at the same customer when all its ship-tos agree (marked "from another ship-to"); else empty ("not in CostDB"). 1,556 of 4,710 lines (33%) have one; some item and ship-to pairs hold several codes, shown together. `MasterFileProduct.CT_Group` (for example N066-CT03) is a CostDB category, empty on most rows, and is not the customer group; it is not used.

## 21. Standard packaging list per item and ship-to (2026-12-10)

**What it is.** `CostDB.dbo.Item_Package` (written by the Item Cost program) holds, per item and ship-to (`CustMultiAddr`, the same text as `OrdHD.CustMultiAddr`), one packaging code per slot: A01-A04 (PKA: polybag, bubble wrap, anti-tarnish paper, other), C01-C08 (PKC: card, box, pouch, care card, size sticker, Triman sticker, polybag, other) and T01-T04 (PKT labels). About 8,300 item and ship-to groups. Some slots hold two codes, and the same slot and code can be saved twice (shown once).

**What it is not.** There is **no quantity** per piece or per carton, and PK stock issues carry no order number, so a per-order need for cards, boxes, pouches and wrap cannot be built from the data. Test on 2026-12-10: assuming one packaging piece per item piece, then comparing with real issues (`PKOutStockDT`) since 15 Aug 2026 for 65 PKC/PKA codes gave a ratio (issued / computed) with median 1.47 and 10th to 90th percentile 0.23 to 5.8. Examples: PKA02-013 computed 51,094 and issued 2; PKC01-353 issued 3 times the computed figure. The standard also covers only 47% of the pieces on BBC orders (15% of the item and ship-to groups), and some of the most issued codes (PKA01-002/003, PKC04-019) are not in the standard of those orders. So **no need, missing or shortage is computed** (user decision 2026-12-10).

**What the pages show** (reference only, never changes a status, a bucket or a count):
- Readiness line drawer: section "Standard packaging" for the line's item and ship-to, loaded when the drawer opens (`GET /api/material-forecast/standard?itemNo=&shipTo=`), labels (PKT) left out because they are decided per order by their own PO (section 19). No entry shows "No standard on file for this item and ship-to".
- Search, item drawer: "Packaging: standard list" for every ship-to, labels included. Search, order drawer: a "Standard packaging" fold-out on each line (the order's ship-to). Codes open the part drawer.
- Per code: slot, code, description, master type, and stock = received (`PKInStockDT`) minus issued (`PKOutStockDT`). Stock states: **No stock record** (no movement at all), **Not verified** (balance below zero), **Low · min N** (balance under `Packaging_MasterFile.Min_Stock`; only 189 of 1,006 codes have a minimum), otherwise the balance. "Low" is information, not a shortage. Description comes from the master (`PackDes`), then the stock documents, then the type.

**Code.** `backend/services/packagingStandard.js` (`loadStandard`, `loadStandardOfItem`; three reads, all `WITH (NOLOCK)`, parameterized lists capped at 200 items and 400 codes). Frontend: `PackagingStandardList.tsx` (shared), `MaterialStandardSection.tsx` (readiness drawer).

**If a quantity is wanted later:** production or the warehouse must state the rule (for example pieces per box), or the Item Cost program must store a quantity; we cannot add a column.

## 22. Packaging stock against its minimum (2026-12-10)

**Question it answers:** "which packaging should purchasing look at?" It needs no per-order quantity (section 21 shows why that cannot be built), and it **does not change any order status or bucket**.

**Where:** Material Readiness, tab Parts, button "Packaging stock" (the other button, "Parts in view", is the old Parts list). Endpoint `GET /api/material-forecast/packaging-stock` (same menu permission as the page), code `backend/services/packagingStock.js`, UI `PackagingStockTable.tsx` and `MaterialPartsView.tsx`. It does not follow the page filters (stock is shared).

**Rules (decided 2026-12-10):**
- Only codes with a minimum (`Packaging_MasterFile.Min_Stock > 0`) are checked: 189 of 1,006 (PKC 167, PKA 18, PKT 4). No other threshold is guessed.
- Balance = received (`PKInStockDT`) minus issued (`PKOutStockDT`). States: **Low** (below minimum), **Not verified** (negative balance; 2 codes), **No stock record** (no movement at all; 61 codes, only counted, not listed as low), OK.
- Default list = codes that are **active** (master "Active" = Y) and **issued in the last 90 days**. Measured 2026-12-10: 44 codes are below the minimum, but 34 of them are inactive or unused for 90 days (balance 0 since March: dead codes); 10 are real (for example PKC06-016, PKC01-089, PKC05-073, PKC01-389 with balance 0). A button "Include unused and inactive (N)" shows the rest.
- Open PO per code: a PK purchase line has no received quantity, so it is open while its document status is not Y (closed) **and its tracking shows no arrival**, within the last 365 days. Tracking of cards, boxes and pouches (PKC/PKA) sits in `PKPendingTrack` per document and pack code with `ListNo = 0` (labels are per line), so it is joined by document + pack code. Arrival = a date or a note in `ArrivalCLLDate` (DD/MM/YYYY, DD/MM/YY or YYYY-MM-DD; "SHIPPED" is not an arrival) or `IsDone`; the shared reader is `backend/utils/pkTracking.js`. Checked 2026-12-10: of 186 non-label lines in unclosed documents, 145 had already arrived (121 with a date, 24 done) and only 41 are really open. The first version of this list ignored tracking and wrongly showed PKC01-098 as "PO open" (its PO arrived 28 Sep 2026); found by the review of 2026-12-10. Result now: none of the 10 active codes in use that are below their minimum has an open PO ("Low · no PO"). Shows quantity, next due date (`DeliDate`; tracking has no estimate for these), document numbers and lines past their due date.

**Open orders per code (2026-12-11, reference only).** Column "Open orders (standard)" in the Packaging stock list, and a list per code when the count is clicked (`GET /api/material-forecast/packaging-stock/orders?code=`, code `loadPackagingOrders`, UI `PackagingOrderUseList.tsx`; order and item open the Search drawers).
- Why the standard: the requisitions (`PKReqStockDT`) cannot answer it (checked 2026-12-11: only 1 row holds any of the 10 low codes in use, and it has no order number), so the only link is `Item_Package` (item + ship-to) joined to the open order lines.
- Rule: an order line counts when its order is not closed (`CloseStatus <> Y`), the line is not finished (`FinishQty < ItemQty`) and the order prefix is not BBL/BBD/BBI/BBP (as the readiness page). Count = distinct orders; "past due" = orders whose factory due date (`OrdHD.DueDate`) is before today.
- It is **not a need**: the standard has no quantity and covers only part of the items (section 21), so the list says "orders whose standard holds this code". "—" means none found, not that no order uses the code. Pieces left is the item pieces not finished, never a packaging quantity. No status, bucket or count of the readiness page changes.
- Measured 2026-12-11: 36 of the 189 codes with a minimum have open orders; of the 10 low active codes in use, PKC01-389 202 orders (63 past due), PKC06-016 149, PKC05-073 68, PKC01-089 66, PKC04-015 23, PKC01-098 5, PKT04-011 1, and 3 codes (PKA04-035, PKA04-027, PKC01-073) none. The stock list read takes about 1 s (one extra scan for all codes; QA run 2026-12-11), the per-code list under 1 s, capped at 300 lines (the counts are not capped).

**Codes in use with no minimum (2026-12-11, reference only).** Chip "In use, no minimum (N)" in the Packaging stock list (`noMinRows` of `GET /packaging-stock`, UI `PackagingNoMinimumTable.tsx`).
- Why: only the codes with `Min_Stock > 0` are watched, and that leaves most of the codes in use out. Measured 2026-12-11: 156 active codes were issued in the last 90 days, only 58 have a minimum (PKA 13, PKC 41, PKT 4); **98 have none** (PKC 82, PKA 13, PKT 3), so a code that runs out never shows in the list.
- Rule: active (`Active = Y`), minimum empty or 0, and at least one issue (`PKOutStockDT`, quantity > 0) in the last 90 days. Listed lowest balance first, then code. Columns: code, on hand (a negative balance reads "Not verified"), issued last 90 days, last issue, open PO (same rule as above). No minimum, no status and no order count.
- Nothing is guessed: the minimum is kept in the Item Cost program and cannot be set from this system, so the list only tells purchasing which codes still need a minimum there. No days-of-stock or suggested quantity (user decision 2026-12-11). Does not change any order status or count. Read time of the whole endpoint stays about 1 s warm.
