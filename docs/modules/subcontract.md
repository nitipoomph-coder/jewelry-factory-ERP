# Subcontract Management

> Moved from `CLAUDE.md` on 2026-11-25. Rules that apply to most tasks stay in `CLAUDE.md`.
> Data survey added 2026-12-11 (read-only queries against `dbGeneration`). Backend exists for the Aging Report only (`routes/subcontract.js`).

## Status: 🟡 Aging Report built (1/3, user testing); Vendor Performance is UI preview only; Vendor Price History is a placeholder

Sidebar menu group `subcontract` (icon: `handshake`) includes 3 entries:
- `/subcontract/vendor-performance` — **`VendorPerformanceDashboardPage.tsx`** implements the layout reference (Filters, KPI tiles, Chart cards, Detail table with grouped headers and Grand Total), but all values display `N/A` empty states with a top banner indicating "Live data connection pending". **Never introduce fabricated mock values** until a real backend is integrated.
- `/subcontract/vendor-price-history` — Currently `PlaceholderPage.tsx`.
- `/subcontract/aging-report` — **built** (`AgingReportPage.tsx` → `components/dashboard/subcontractAging/`), see "Aging Report page" below.

## Target Design Reference

Design blueprint based on the companion **"PCC System: Subcontract Management"** interface:
- Flat icon-circle KPI tiles without gradients or glassmorphism (following PO Tracker design patterns).
- Filter section showing all filter controls at once (Date Range, Subcontract, Department, Process, Item Group) rather than hiding them behind toggles.
- Vendor Performance Dashboard: KPI row + 3 horizontal bar charts (On-Time Delivery %, Avg Lead Time, Defect Rate) + Detail table with grouped headers and Grand Total row.
- Vendor Price History: Multi-series line chart (vendor pricing over time) + Latest Price Comparison table + Price History Detail table with pagination.
- Aging Report: KPI row (Aging buckets; built with 0-3 / 4-7 / 8-14 / 15-60 / over 60 days) + paired Donut and Bar charts + Detail table.

## Data Source (survey 2026-12-11)

The data exists in `dbGeneration`. The earlier note "no tables exist" was wrong.

| Table | Purpose | Rows |
|-------|---------|------|
| `GMSub` | Subcontractor master: `SubID`, `SubCode`, `SubName`, `SubAddr` | 195 |
| `SBSenHD` / `SBSenDT` | Send documents (header / lines) | 100,505 / 447,327 |
| `SBRecHD` / `SBRecDT` | Receive documents | 98,276 / 436,560 |
| `SBRetHD` / `SBRetDT` | Returns | 72 docs (last 2024-12) |
| `SBRepHD` / `SBRepDT` | Repairs | 1 doc |
| `SBPayHD` / `SBPayDT` | Payments | 1,192 / 10,103 |

Rules:
- **Read with direct `SELECT ... WITH (NOLOCK)`.** The legacy `SB_Gen_OrdDate_SubSum` and `SB_Gen_DueDate_SubSum` procedures need 7 parameters, which breaks the 2-parameter rule, so they are not called.
- **External vendors only: `SBSenHD.DocuType = 'SUB'`** (12,344 docs since 2016). `EMP` (88,161 docs) is work sent to in-house employees and is not subcontract.
- **Always bound `DocuDate`.** `EMP` documents contain dates up to the year 2202, and receive documents contain dates up to 2026-12-25.
- Join: `SBSenDT.SBSenID = SBSenHD.SBSenID`; `SBSenHD.SubCode = GMSub.SubCode`; receive to send: `SBRecHD.RefDocuNo = SBSenHD.DocuNo` (no empty refs in the last 12 months).
- All `SUB` send documents are in THB.
- Scale, last 12 months, `SUB`: 1,287 send docs, about 7,000 lines, 23 vendors, about 3.2M pcs sent, 3.09M pcs received.

### Fields by page

| Need | Field |
|------|-------|
| Quantity sent | `SBSenDT.SubQty` |
| Quantity received so far | `SBSenDT.RecQty` (running total kept on the send line, no join to receive docs needed) |
| Open quantity | `SubQty - RecQty` |
| Sent date | `SBSenHD.DocuDate` |
| Due date | **`SBSenHD.DueDate`** — `SBSenDT.DueDate` is NULL on every line checked (7,062 of 7,062 in the last 12 months) |
| Unit price / amount | `SBSenDT.SubPrice` / `SubAmnt` |
| Item reference | `ItemNo`, `ItemType`, `ItemMat`, `OrdNo`, `WorkNo` |
| Received date (on-time, lead time) | `SBRecHD.DocuDate` via `RefDocuNo` |
| Defect | `RepQty`, `RetQty` exist, but are empty in practice (not usable) |

### Status codes (observed, last 12 months of `SUB`)

| Field | Value | Observed meaning |
|-------|-------|------------------|
| `SBSenHD.DocuStatus` / `SBSenDT.RecStatus` | `Y` / `F` | Fully received. 0 open lines. Treat as closed. |
| | `N` | Nothing received yet. 392 of 393 lines open. |
| | `P` | Partly received. 70 of 199 lines still open. |
| | `O` | Unknown (3 lines, 0 open). **Ask the team who uses the legacy program.** |

The DocuStatus `P` (199 lines) and RecStatus `P` (69 lines) counts differ, so use **`SubQty - RecQty > 0`** as the open test and do not rely on the status code alone. `RetQty` was 0 on every line in the period, so it does not change the open quantity.

## Aging Report page

- **API:** `GET /api/subcontract/aging?months=24` (`backend/routes/subcontract.js`; admin + VMD; menu `sub-aging` or group `subcontract`). `months` is 1-60, default 24. Returns one row per open send-document line (`DocuType = 'SUB'`, `DocuDate` from today minus `months` up to today, `SubQty - RecQty > 0`), capped at 5,000 rows (`truncated`). Live data, no cache, `NOLOCK`, deadlock retry.
- **In the browser:** age cells, summary figures and both tables are computed from the same rows, so every number agrees. Age buckets are in `config/agingBuckets.ts`: 0-3, 4-7, 8-14, 15-60 and over 60 days since the send date.
- **Page:** filters (sent in the last 6/12/24 months, vendor, all open or past due), a summary line, five age cells that filter the table, and two views: Lines (oldest first, 50 at a time) and Vendors (open lines per vendor; a vendor opens its lines).
- **Units:** open lines are in PCS or PAIRS (about 80 of 512 lines are pairs). Quantities are shown per unit and never added across units.
- **Vendor name** is shown with the code (a subcontractor is not a customer).
- **Not shown:** status code (meaning of `O` unknown), price, defects.
- Row cap: if more than 5,000 lines match, the oldest are kept and the newest are dropped (not reachable today: 703 lines at 60 months).
- Live check 2026-12-11 (24 months): 512 open lines, 17 vendors; 83 / 37 / 152 / 133 / 107 lines across the five age cells; 330 lines past their due date.

## What each page can show

| Page | Feasibility | Notes |
|------|-------------|-------|
| Aging Report | Good | Open quantity and age are directly computable. Over the last 24 months (2026-12-11): 0-3 days 83 lines, 4-7 days 37, 8-14 days 152, 15-60 days 133, over 60 days 107 (512 in total). |
| Vendor Price History | Good | `SubPrice` per vendor, item and send date. |
| Vendor Performance | Partial | On-time and lead time work (sample of 1,187 docs: 556 on time, 303 late 1-7 days, 328 late over 7 days). Defect rate cannot be built because return and repair data is nearly empty. |

## Open points

- Meaning of status `O`.
- Whether the vendor name may be shown. The customer-name rule (`no-customer-names`) covers customers, not subcontractors. Decide with the user before building.
- Which receive date counts for "on time" when a send line is received in several batches (first receive, last receive, or per-batch).
