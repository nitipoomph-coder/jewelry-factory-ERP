# API Endpoints, Environment and Dev Workflow

> Moved from `CLAUDE.md` on 2026-11-25. Rules that apply to most tasks stay in `CLAUDE.md`.

## API Endpoints

### Authentication (Public — No token required)

| Method | Endpoint                  | Description                        |
|--------|---------------------------|------------------------------------|
| POST   | `/api/auth/login`         | Login (returns JWT + role)         |
| POST   | `/api/auth/verify-admin`  | Verify admin password (for registration flow) |

> ⚠️ All endpoints below (except Auth and Photo Bridge) require an `Authorization: Bearer <token>` header — requests without valid tokens receive 401 Unauthorized.

### PO Tracker (Protected)

| Method | Endpoint                                    | Description                           |
|--------|---------------------------------------------|---------------------------------------|
| GET    | `/api/orders`                               | Order list (aggregated, cached)       |
| GET    | `/api/orders/:ordNo`                        | Order detail (single or grouped)      |
| GET    | `/api/orders/by-po/:poNo`                   | Order detail by PO Number             |
| GET    | `/api/orders/group/:cust/:addr/:kind/:mat/:duedate` | Group detail across 5 axes    |
| POST   | `/api/orders/remarks`                       | Save remarks of one order line: `{ OrdNo, LineNo }` plus the changed remarks only (`RecRemark`, `EnaRemark`, `CryRemark`, `AsmRemark`, `ShfRemark`, `PkRemark`, `ProdRemark`). A field that is not sent stays as it is, an empty text clears it, no field = 400 |
| GET    | `/api/photos/ps/:itemNo` · `/api/photos/cad/:itemNo` | Item photos from network path (Photo Bridge, unauthenticated) — deprecated `/api/orders/photo/:itemNo` (base64) |

**Query Parameters for `/api/orders`:**

| Param      | Type   | Default   | Description                      |
|------------|--------|-----------|----------------------------------|
| `dateFrom` | string | 7 months ago | Start date (ISO format)       |
| `dateTo`   | string | today     | End date (ISO format)            |
| `dateType` | string | `All`     | SP selector: `OrdDate`, `DueDate`, `CustDueDate`, `FinDate`, `All` |
| `status`   | string | `pending` | `pending`, `finish`, or `All` |
| `noCache`  | string | —         | Flag to bypass cache             |

### Dashboard and Sales Analytics Details
Dashboard/report endpoint details moved to docs/sales/dashboard.md. Sales menu/navigation details moved to docs/sales/sales-menu.md.

`GET /api/dashboard/customer-summary` has one data basis, the legacy VB.NET rule (2026-12-18): amount from `VW_Web_SalesAllOrdersHD` (header total once per order, cancelled orders included, no PO filter), quantity and top items from `VW_Web_SalesAllOrders` (lines). No `basis` parameter (ignored). Optional `excludePo=blank,top,test,stock` leaves orders out by PO value on both sources (default none; an unknown value is a 400). `GET /api/dashboard/sales-orders` (Order List) was removed on 2026-12-18. `GET /api/items/top-gallery` also takes `excludePo` (same values) and reads `VW_Web_SalesAllOrders` since 2026-12-18. Details in docs/sales/dashboard.md.

### Subcontract (Protected, admin + VMD)

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/subcontract/aging?months=24` | Open lines of external send documents (`DocuType = SUB`, sent quantity not yet received back) with age and days past due. `months` 1-60 (default 24). Read-only, live, no cache. See docs/modules/subcontract.md |

### Auto Jobs (Protected, admin only; database: SELECT only, plus the controlled silver rate save)

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/admin/auto-jobs/status` | Per job: today's status (waiting / running / retrying / sent / skipped / failed / disabled / not run / not today = the job works on some days only and today is not one of them), step progress with times, silver price sent, attempts, next run, the mail server answer per To/CC/BCC address; plus the last 100 history rows (a `round` time for jobs with several runs a day) and `configError`. Every job also has `savesToDb` (the job saves a value to the database: its `dbWrite.enabled` is true; flag only), `times` and `rounds[]` (one entry per run of the day: its own status, steps, attempts, next run, `summary` = orders/qty/USD/EUR/silver weight (g)/window of an Approve Date round, `sales` = target/achieved/remaining/percent/month/from/to of a Sales Target run, recipients); the top-level fields are those of the round that matters now. Read live from `backend/data/auto-jobs-state.json` and `config/autoJobs.json`. No SMTP settings in the payload |
| POST | `/api/admin/auto-jobs/scheduler` | Scheduler On/Off switch, body `{ "enabled": true \| false }` (400 when not a boolean). Saves the choice in `backend/data/auto-jobs-scheduler.json` on this machine (gitignored, no database); the scheduler reads it on its next tick, no restart. Turning it off never stops an attempt that is already running. Returns `{ schedulerEnabled }`. Logged with the admin's username. `status.schedulerEnabled` = saved choice, else `AUTO_JOBS_ENABLED` |
| GET | `/api/admin/auto-jobs/silverRate/baht-table` | Baht table switch of the silver mail: `{ enabled, changedAt, changedBy }` (`enabled` is true when nothing was saved). Read only. |
| POST | `/api/admin/auto-jobs/silverRate/baht-table` | Baht table On/Off of the silver mail, body `{ "enabled": true \| false }` (400 when not a boolean). Saves the choice in `backend/data/silver-mail-options.json` on this machine (gitignored, no database); every silver mail from then on follows it (08:00, Run now, test mail, Preview), no restart. Off = no THB/KG table and no rate read for it; the database save is not changed. Returns the saved `{ enabled, changedAt, changedBy }`. |
| POST | `/api/admin/auto-jobs/:id/run` | Manual run, body `{ "action": "mail" \| "save" \| "both" }` (`approveDate`, `salesTarget` and `oldPending` only accept `mail`; `approveDate` takes the orders from the last round time until now, `salesTarget` sends the month to date of today on any day (only its scheduled run is Friday only), `oldPending` sends every group's mail of today's old pending orders on any day; none of them writes to the database). REALLY sends the mail and/or saves the rate (CLAUDE.md exception 4: ITSP and CLLDBS only, needs `dbWrite.enabled`) using the latest Kitco price and the current Thai time. The manual save ignores a row the day already has (adds one more); the 08:00 run still skips. One per 20 seconds per job (429 otherwise). For `silverRate` the press shares one lock with the scheduled round (409 while the round works, and a refused press starts no cooldown), a press that really did its work after the round time ends today's round (the schedule then sends and saves nothing more that day, and the answer ends with a sentence saying so) and every press that worked adds a history line; the other jobs write nothing to the state file or history. Logged with the admin's username |
| GET | `/api/admin/auto-jobs/:id/preview` | The mail as it would be sent now (subject + a whole HTML page with the chart images embedded, latest Kitco price). Read only: nothing is sent, saved or written to the history, no recipients needed. Shown by the Preview Mail button of the Auto Jobs page (Mail tab) and the Preview button of the Test Mail page. 404 = the job has no preview, 429 = it is being built already. For `approveDate`: the mail of the open window (last round time until now), with `orderCount`. For `salesTarget`: the mail of the month to date (500 with the reason when the month has no target in the config). For `oldPending`: the mail of the first group (in config order) that has old pending orders now, with `orderCount`; 500 when no group has any. For `exchangeRate`: the mail of this month (rate table + five chart images embedded, `chartCount`); 500 with the reason when the month is not keyed in `CostDB.dbo.ExchangeRate` yet |
| GET | `/api/admin/auto-jobs/approveDate/excel-switch` | Excel file switch of the Approve Date mail: `{ enabled, changedAt, changedBy }` (`enabled` is false when nothing was saved). Read only. |
| POST | `/api/admin/auto-jobs/approveDate/excel-switch` | Excel file On/Off of the Approve Date mail, body `{ "enabled": true \| false }` (400 when not a boolean). Saves the choice in `backend/data/approve-date-options.json` on this machine (gitignored, no database); every Approve Date mail from then on follows it (scheduled rounds, Run now, test mail), no restart. The Download Excel button and the ledger do not read it. Returns the saved `{ enabled, changedAt, changedBy }`. |
| GET | `/api/admin/auto-jobs/:id/peek` | `silverRate`: current Kitco hourly bar (open/high/low/close, partial flag, change vs the previous trading day 08:00) and today's rows of `Info_UpMatCurr` (SELECT only), for the Run by Hand tab. `approveDate`: `since` day, round name, `alreadyMailed` and `skippedApprovers` counts, summary and the order list (order no, customer code, qty, currency, amounts, silver) the next mail would hold = approved by Sales, not mailed yet (SELECT on `OrdRecHD` / `OrdRecDT` only). `salesTarget`: `{ dateThai, nowThai, month, from, to, sales: { target, achieved, remaining, percent } \| null, error }` for today's month to date (SELECT on `VW_Web_SalesAllOrders` only; `error` says why `sales` is null: no target in the config, or a database problem). `oldPending`: `{ dateThai, nowThai, from, to, minMonths, prefixes, orders, sales: [{ name, orders, group, excel }], mails: [{ group, orders, subject, attachmentNames, to, cc, bcc, error }], groupErrors, error }` = the sales names that have old pending orders now, the group (mail) each one goes in and its Excel file name (`group` / `excel` null = no group, no mail), and the mails a send now would make (SELECT on `OrdHD` / `OrdDT` only, no customer names, no Excel file built). `exchangeRate`: `{ dateThai, nowThai, month, rates: { USD, EUR, RMB, HKD, TWD } \| null, error }` = this month's rates (null = not keyed), SELECT on `CostDB.dbo.ExchangeRate` only (no page panel calls it yet) |
| GET | `/api/admin/auto-jobs/:id/excel` | `approveDate` only (404 `This job has no Excel file` for the others): downloads the Excel file (`Order_Approve_<yyyy-MM-dd>_<12|18>.xlsx`, one sheet "Order" with the columns Order, Cust, QTY for the BBC orders) of the orders the next mail would hold, the same file the mail carries. Read only (SELECT on `OrdRecHD` / `OrdRecDT`; nothing is sent or saved, the ledger is not touched). 404 `No new BBC orders waiting` when no BBC order is waiting. One at a time (429). Used by the Download Excel button on the Run by Hand tab |
| POST | `/api/admin/auto-jobs/:id/test` | Sends ONE test mail of the job (the same mail as the real one, no `[TEST]`; `oldPending`: one per sales group with orders) **only to the test address**: the one set on the Test Mail page (`test-address` below), else `testTo` in `config/autoJobs.json`; never to the job's to / cc / bcc (400 when there is no test address). No state, history, ledger, sent file or database row is written. One per minute per job, counted from the press (429 with the seconds left otherwise, also while a test or a Run now of the same job is working). Returns `{ status, message }`: `ok` = a mail went out, `skipped` = no mail went out and `message` says why. Used by the Send Test button of the Test Mail page |
| GET | `/api/admin/auto-jobs/test-address` | The test address: `{ address, changedAt, changedBy, configTo, effective, source }` (`address` = saved on the page or null, `configTo` = `testTo` in the config or null, `effective` = the address a test mail goes to now, `source` = `page`, `config` or null). Read only. |
| POST | `/api/admin/auto-jobs/test-address` | Sets the test address of every job, body `{ "address": "name@clljewelry.com" }`; an empty address clears it (`testTo` is used again). Exactly one company address (`allowedDomains`): a list, comma, semicolon, space, bad or outside address gives 400 with the reason. Saved in `backend/data/auto-jobs-test-to.json` on this machine (gitignored, no database), read on every test, no restart. A script's `--to=` still wins over it. Returns the same shape as GET. |

Page: Security & Audit > Auto Jobs (`/admin/auto-jobs`; reads the API above; sample states only with `?preview=1`). Scheduler: `backend/jobs/` (the timer always runs; the Scheduler switch on the page, else `AUTO_JOBS_ENABLED=true` as the default, decides if it does anything; on one machine only).

### System Notice (Protected, any signed-in user, no database)

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/system-notice` | `{ active, message }` for the "Testing in progress" banner under the topbar. `active` is true only when `SYSTEM_TEST_NOTICE=true` and the user is not admin. Read at backend start (restart after changing .env) |

### Documents — Unified DocumentLayout (Protected)

| Method | Endpoint                              | Description                        |
|--------|---------------------------------------|------------------------------------|
| GET    | `/api/procurement/documents/:docType` | Procurement document list (`SPA`/`SRA`/`SRB`/`SIR`) |
| GET    | `/api/procurement/document/:docNo`    | Procurement document detail (header + lines) |
| GET    | `/api/procurement/next-number/:docType` | Next document number (`PREFIX + YYMM + running no.`) |
| GET    | `/api/procurement/summary/:docType`   | Document count / total value summary |
| PUT    | `/api/procurement/document/:docNo`    | Update header fields — ⚠️ writes `DocuDate`, `VendorCode`, `CurrCode`, `ExchRate`, plus `DueDate`/`BuyName` (SPA) and `RefDocuNo` (SRA/SRB/SIR); the read-only policy allows only `BuyName`/`RefDocuNo` |
| GET    | `/api/requisition/documents/:docType` | Requisition document list (`SOA`/`SIA`/`SIB`/`SIP`/`SIS`) |
| GET    | `/api/requisition/document/:docuNo`   | Requisition document detail        |
| GET    | `/api/requisition/next-number/:docType` | Next document number (read without NOLOCK) |
| GET    | `/api/requisition/order/:ordNo`       | Order lookup used to prepare SOA / issue documents |
| GET    | `/api/sample/documents/:docType`      | Sample room document list (`SSA`/`SIM`) |
| GET    | `/api/sample/document/:docuNo`        | Sample room document detail (header + lines) |
| POST   | `/api/lock/acquire`                   | Acquire document edit lock (in-memory, auto-release after 15 min) |
| POST   | `/api/lock/release`                   | Release document edit lock         |
| GET    | `/api/lock/status/:docNo`             | Check document lock status         |

Routers: `procurementReceiving.js`, `orderLinesIssues.js`, `sampleDepartment.js` (all `requireRole('admin')`), and `lock.js` (any signed-in user).

### Photo Bridge (Network File Server → HTTP)

| Method | Endpoint                    | Description                              |
|--------|-----------------------------|------------------------------------------|
| GET    | `/api/photos/ps/:itemNo`    | PS Photo (Cost) from `\\<FILE_SERVER>\Photo\Cost` |
| GET    | `/api/photos/cad/:itemNo`   | CAD Photo from `\\<FILE_SERVER>\Photo\Mold(CAD)` |
| GET    | `/api/photos/fitting/:code` | Part (finding) photo: one `SELECT` of `CostDB.dbo.Fitting_Code.FitImage` by `FitNum` (= FD part code), cached in memory and in the browser (ETag, 24 h), unauthenticated like the other photo routes. Exception to the "no binary photos" rule, only for parts, because no photo folder exists for them |
| GET    | `/api/photos/:itemNo`       | Legacy endpoint (backwards compatibility) |

### Search & System

| Method | Endpoint       | Description               |
|--------|----------------|---------------------------|
| GET    | `/api/search`  | Global search             |
| GET    | `/api/health`  | Health check (API + DB)   |

### Environment Setup

```bash
# 1. Clone repository
git clone <repo-url>

# 2. Frontend setup
cd "Jewelry Factory System/frontend"
npm install

# 3. Backend setup
cd "../backend"
npm install
cp .env.example .env
# Configure .env with actual credentials (DB_HOST, DB_USER, DB_PASS, DB_NAME)

# 4. Run both concurrently (using 2 separate terminals)
# Terminal 1: Backend
cd "Jewelry Factory System/backend"
npm run dev

# Terminal 2: Frontend
cd "Jewelry Factory System/frontend"
npm run dev
```

## Environment Variables

### Backend `.env`

```env
DB_HOST=<SQL Server hostname or IP>
DB_PORT=1433
DB_NAME=<database name>
DB_USER=<username>
DB_PASS=<password>
API_PORT=3001
JWT_SECRET=<random secret key for JWT signing>
APP_ADMIN_PASSWORD=<admin login password>
APP_SALES_PASSWORD=<sales login password>

# Outgoing mail (Auto Jobs) — company server, port 25 with STARTTLS (465/587 are closed)
SMTP_HOST=mail.clljewelry.com
SMTP_PORT=25
SMTP_USER=<sending mailbox, e.g. your-mailbox@example.com>
SMTP_PASS=<password of the sending mailbox — never logged>
MAIL_FROM=<From address, defaults to SMTP_USER>
BBL_API_KEY=<Bangkok Bank developer portal subscription key — silver TT rate, never logged>
ALLRATES_API_KEY=<allratestoday.com key — fallback for the silver TT rate, never logged>
AUTO_JOBS_ENABLED=true           # DEFAULT of the Auto Jobs Scheduler switch when no choice is saved (default off; on for ONE machine only)
SYSTEM_TEST_NOTICE=true          # show the "Testing in progress" banner to every signed-in user except admin (restart after changing)
SYSTEM_TEST_NOTICE_TEXT=<optional banner message>
# Recipients (To/CC/BCC), run time and retry rules are NOT in .env: see backend/config/autoJobs.json
# (copy of config/autoJobs.example.json, not in git, company addresses only, one block per job).
# Temporary workarounds while the company mail server is old (remove when IT fixes it):
SMTP_AUTH=false                  # send without SMTP login (office network only; login returns 535)
SMTP_LEGACY_TLS=true             # server speaks only TLS 1.0
SMTP_PINNED_CERT_SHA256=<64 hex> # trust only this self-issued certificate fingerprint; refuses to send on mismatch
```

> ⚠️ Never commit actual `.env` files — use `.env.example` as the distribution template.

## Development Workflow

### Day-to-Day Development

1. **Open 2 terminals** — Backend (`npm run dev`) + Frontend (`npm run dev`).
2. **Vite Dev Server** (port 3000) automatically proxies `/api/*` to Backend (port 3001).
3. **Hot Reload**: Frontend supports HMR; Backend automatically restarts with nodemon.
4. **Test API**: Inspect with browser DevTools Network tab or direct `curl` requests to `:3001`.
### Theme Development

1. Theme variables declared in `src/index.css` → `@theme { ... }` block.
2. Theme overrides defined in `@layer base` → `.theme-<name> { ... }`.
3. Toggle themes via `ThemeContext` → `useTheme()` hook.
4. All components must reference theme tokens — hardcoded color values are strictly prohibited.
