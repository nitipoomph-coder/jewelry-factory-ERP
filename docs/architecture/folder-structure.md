# Folder Structure and Tech Stack

> Moved from `CLAUDE.md` on 2026-11-25. Rules that apply to most tasks stay in `CLAUDE.md`.

## Folder Structure

```
gemstone-lifecycle-management/
├── claude.md                          # Short rules file (links to the docs/ files below)
├── README.md                          # 📖 Public project overview
├── start.md                           # 🤖 AI onboarding guide (entry point to docs/)
├── DATA_FETCHING_NOTES.txt            # 📝 Top Orders / Customer Sales data fetching notes
├── docs/
│   ├── debug-history.md               # 🔧 Debug history and resolution log
│   ├── GIT_WORKFLOW_GUIDE.md          # Multi-device Git workflow
│   ├── architecture/
│   │   └── folder-structure.md        # ← This file (folder tree + tech stack versions)
│   ├── api/
│   │   └── endpoints.md               # API endpoints, .env, environment setup, dev workflow
│   ├── auth/
│   │   └── routing-and-permissions.md # Role home, login return path, menu permissions
│   ├── database/
│   │   ├── baseline-and-indexes.md    # SP baseline, live indexes, NOLOCK / deadlock policy
│   │   └── order-prefixes.md          # Order number prefixes (active / inactive)
│   ├── modules/                       # Per-module notes: po-tracker, top-item-gallery, fbe-order-tracker,
│   │                                  #   period-and-customer-groups, production-summary, cctv-audit, subcontract
│   ├── history/
│   │   └── refactor-notes-2026.md     # 2026 refactor notes
│   ├── design/
│   │   ├── DESIGN.md                  # 🎨 Design system (canonical)
│   │   ├── PRODUCT.md                 # 📋 Product overview document
│   │   └── data-visualization-standard.md # Dashboards, charts, document page standard
│   ├── sales/
│   │   ├── dashboard.md               # Dashboard / report screens
│   │   ├── sales-menu.md              # Sales Analytics menu, naming, breadcrumbs
│   │   └── sales-db-views.md          # Sales SQL view preparation (TEST DB only)
│   ├── dba/
│   │   ├── index-gap-and-proposal.md  # 🗄️ Live index state + proposed indexes for the DBA (not executed)
│   │   ├── sp-all-restore-2026-11-30.sql          # Restore of PC_Show_OrdTrack_Sum_All to the 2-param baseline (run by the team 2026-11-30)
│   │   └── sp-all-rollback-current-2026-11-30.sql # Undo of that restore (exact version live before it)
│   └── legacy/
│       ├── LEGACY_PCC_SYSTEM_ARCHITECTURE.md
│       ├── LEGACY_PO_TRACKER_ARCHITECTURE.md
│       ├── PO_TRACKER_REVAMP_PLAN.md
│       └── production_stages_mapping_log.md  # 📋 Production stages mapping reference
│
└── Jewelry Factory System/
    ├── .gitignore
    │
    ├── frontend/                      # ⭐ React + Vite + TypeScript
    │   ├── index.html                 # HTML entry point
    │   ├── vite.config.ts             # Vite config (proxy /api → :3001)
    │   ├── tsconfig.json              # TypeScript root config
    │   ├── tsconfig.app.json          # App-specific TS config
    │   ├── tsconfig.node.json         # Node TS config (vite.config)
    │   ├── eslint.config.js           # ESLint flat config
    │   ├── package.json
    │   │
    │   └── src/
    │       ├── main.tsx               # React entry (ThemeProvider wraps App)
    │       ├── App.tsx                # Route definitions (BrowserRouter + ProtectedRoute)
    │       ├── index.css              # 🎨 Global styles, theme variables, animations
    │       │
    │       ├── components/
    │       │   ├── layout/
    │       │   │   ├── SystemNoticeBanner.tsx # "Testing in progress" strip under the topbar (non-admin only, from /api/system-notice)
    │       │   │   ├── AppLayout.tsx        # Shell layout (Sidebar + Topbar + Outlet)
    │       │   │   ├── DocumentLayout.tsx   # 🏗️ Unified Document Layout (IoC/Slot Injection)
    │       │   │   ├── Sidebar.tsx          # Left nav sidebar (role-based menu filtering)
    │       │   │   └── Topbar.tsx           # Top bar (theme switcher, breadcrumb) — no global search box
    │       │   ├── dashboard/
    │       │   │   ├── StatCard.tsx              # Dashboard stat card component
    │       │   │   ├── CardDetailPanel.tsx       # Dashboard card drill-down panel (YoY comparison)
    │       │   │   ├── OrderTable.tsx            # PO Tracker order summary table (display-only)
    │       │   │   ├── overview/
    │       │   │   │   └── FactoryOutputTrendChart.tsx  # Custom HTML bar chart (not recharts)
    │       │   │   ├── customerSales/
    │       │   │   │   ├── CustomerSalesChart.tsx       # ComposedChart (Bar + Line) for customer sales
    │       │   │   │   ├── OrderExcludeFilter.tsx/.css  # Filter bar control: leave out orders by PO value (Blank PO / TOP / Test / Stock), staged + Apply
    │       │   │   ├── productionSummary/
    │       │   │   │   ├── ProductionSummaryChart.tsx   # ComposedChart for production output by group
    │       │   │   │   ├── ProductionSummaryTable.tsx   # Data table for production output
    │       │   │   │   ├── ProductionSummaryToolbar.tsx # Toolbar component
    │       │   │   │   └── ProductionDashboardSkeleton.tsx # Loading skeleton
    │       │   │   ├── materialReadiness/       # Material Readiness (Board, Timeline, Table, line drawer, standard packaging list, Parts tab with packaging stock, skeleton, photo, format helpers)
    │       │   │   ├── subcontractAging/        # Subcontract Aging Report (age cells, Lines and Vendors tables, skeleton, format helpers; config/agingBuckets.ts, types/subcontract.ts)
    │       │   │   ├── autoJobs/                # Auto Jobs status page (live from the API; sample states only with ?preview=1): AutoJobsDashboard (the status, the chosen mail, which mail has a Run by Hand tab or a switch), AutoJobsMascotBand (one flat row: Clawd + one-sentence status + Scheduler switch), SchedulerSwitch (On/Off switch with confirm: the Scheduler, also the two mail switches below), AutoJobRoutineList (left list of routines), JobPanel + JobTabs (the right side, one shell for every mail: the answer, then the tabs), RoundSheet (tab Today: steps down, rounds across), JobMailTab (tab Mail: preview, Test Mail link, switch, readers), JobHistory (tab History, and the last run), useHandRun + HandRunParts (shared by every Run by Hand tab), SilverHandRun (three buttons, locked unless a round has trouble (silverManualLock.ts) or Unlock is pressed), ApproveHandRun, SalesHandRun, PendingHandRun, jobStory (state, sentence and pose of a mail; the backend's messages taken apart), SilverBahtTableSwitch (Baht table On/Off of the silver mail; services/silverMailOptionsAPI.ts), ApproveDateExcelSwitch (Excel file On/Off of the Approve Date mail; services/approveMailOptionsAPI.ts), MailPreviewDialog / MailPreviewFrame (the previewed mail in a sandboxed frame), ClawdMascot / clawdPoses / clawdRig / clawd.css / clawdClock (pixel mascot, 12 poses: component, names, drawing, moves, one slow clock), mascotSpeech (today's runs and the sentence of the band), AutoJobsSkeleton, autoJobFormat, autoJobs.css + jobPanel.css; config/autoJobFacts.ts, config/autoJobPreview.ts, types/autoJobs.ts, services/autoJobsAPI.ts. Same folder, the Test Mail page: TestMailDashboard, TestMailAddress (the one test address of every job, set here or `testTo` in the config), TestMailJobList, TestMailAction (question, Preview, Send Test, countdown), TestMailViewer (the mail), ClawdScene (big Clawd with a sentence), TestMailSkeleton, useTestMailRuns + testMailState (sends and previews, one record per job), testMail.css; config/testMailNotes.ts, services/testMailAPI.ts
    │       │   │   ├── productionForecast/
    │       │   │   │   ├── ProductionForecastChart.tsx  # ComposedChart for forecast
    │       │   │   │   ├── ProductionForecastDashboard.tsx # Dashboard wrapper
    │       │   │   │   ├── ProductionForecastTable.tsx  # Data table for forecast
    │       │   │   │   └── ProductionForecastSkeleton.tsx # Loading skeleton
    │       │   │   ├── orderTracking/
    │       │   │   │   └── OrderTrackStepper.tsx        # FBE 17-step stepper
    │       │   │   ├── poTracker/
    │       │   │   │   ├── OrderTable.tsx               # PO Tracker table (legacy path)
    │       │   │   │   └── ViewPickerMenu.tsx/.css      # Row-click menu: open the Detail as Production / Sales / All columns
    │       │   │   ├── fbeOrderTrack/                   # FBE order tracking components
    │       │   │   └── topAnalytics/                    # Top analytics components
    │       │   ├── period/
    │       │   │   └── PeriodSetupPanel.tsx             # ⭐ Centralized period filter popover (used across all dashboards)
    │       │   ├── topOrders/                            # Top orders gallery sub-components
    │       │   ├── orderDetail/
    │       │   │   ├── LineDetailDrawer.tsx      # Order line slide-over: photo, remarks edit, fields not in the table
    │       │   │   ├── LineDetailDrawer.css      # Its flat styles
    │       │   │   ├── OrderLineTable.tsx        # Order lines data table
    │       │   │   ├── PhotoGalleryModal.tsx     # Photo gallery lightbox modal
    │       │   │   └── format.ts                 # Number/date formatting utilities
    │       │   ├── report/
    │       │   │   ├── CustomerReportFilters.tsx # Customer report filter panel
    │       │   │   └── CustomerReportTable.tsx   # Customer report matrix table
    │       │   ├── ui/
    │       │   │   ├── CustomSelect.tsx     # ⭐ Shared custom dropdown (SSOT)
    │       │   │   └── usePhotoHoverPreview.tsx # Shared 260 px item-photo preview on hover (PO Tracker + Order Detail)
    │       │   └── navigation/
    │       │       └── NavGroup.tsx         # Collapsible nav group component
    │       │
    │       ├── pages/
    │       │   ├── admin/
    │       │   │   ├── AutoJobsPage.tsx       # Auto Jobs status (/admin/auto-jobs, admin only; sample states with ?preview=1)
    │       │   │   └── TestMailPage.tsx       # Test Mail (/admin/auto-jobs/test-mail, admin only): look at an automatic mail and send it to the one test address
    │       │   ├── audit/
    │       │   │   └── CCTVAuditPage.tsx      # 🛡️ CCTV IT Audit Report (/audit/cctv-report)
    │       │   ├── login/                     # Authentication page feature folder
    │       │   │   ├── LoginPage.tsx          # Page composition only
    │       │   │   ├── LoginPage.css          # Login-only layout, fields, modals, and responsive styles
    │       │   │   ├── login.constants.ts     # Copy, languages, images, and registration types
    │       │   │   ├── hooks/
    │       │   │   │   └── useLoginController.ts # Auth state and API workflow
    │       │   │   └── components/            # Forms, cover, language control, fields, and modals
    │       │   ├── Dashboard.tsx              # Factory Overview page (/dashboard/overview, admin only)
    │       │   ├── DashboardDetail.tsx         # Dashboard detail drilldown
    │       │   ├── SalesDashboard.tsx          # ⭐ Sales Summary By Rep
    │       │   ├── CustomerDashboard.tsx       # ⭐ Yearly Sales By Customer (metric: amount | qty)
    │       │   ├── CustomerReportPage.tsx      # ⭐ Customer Report (Matrix Table)
    │       │   ├── TopOrdersGalleryPage.tsx    # ⭐ Top Orders Gallery
    │       │   ├── TopOrdersAnalyticsPage.tsx  # Top Orders Analytics (draft)
    │       │   ├── POTrackerAdvanced.tsx       # ⭐ PO Tracker main (list view)
    │       │   ├── POTracker.css               # PO Tracker layout (flat surface, summary row, pager)
    │       │   ├── OrderDetailPage.tsx         # Order detail (by ord/po/group)
    │       │   ├── OrderDetail.css             # Order detail layout: left summary panel (collapsible) + table
    │       │   ├── ProductionSummaryPage.tsx   # ⭐ Production Summary (chart + table, period-aware)
    │       │   ├── ProductionForecastPage.tsx  # Production Forecast (wrapper)
    │       │   ├── MaterialReadinessPage.tsx   # Material Readiness (admin): findings + packaging vs due date
    │       │   ├── FBEOrderTrackPage.tsx       # ⭐ FBE 17-step order tracker
    │       │   ├── PlaceholderPage.tsx         # Placeholder for unimplemented modules
    │       │   ├── NoAccessPage.tsx            # Shown at /no-access when a user has no permitted page
    │       │   ├── document/
    │       │   │   ├── ProcurementDocPage.tsx   # 🏗️ Procurement and Receiving (SPA, SRA, SRB, SIR)
    │       │   │   ├── RequisitionDocPage.tsx   # 🏗️ Orders and Requisitions (SOA, SIA, SIB, SIP, SIS)
    │       │   │   └── SampleDocPage.tsx        # 🏗️ Sample Room (SSA, SIM)
    │       │   └── subcontract/
    │       │       ├── AgingReportPage.tsx                 # Aging Report (admin + VMD): open external send lines by age (wrapper)
    │       │       └── VendorPerformanceDashboardPage.tsx  # 🟡 UI Preview only (no backend)
    │       │
    │       ├── services/
    │       │   ├── authAPI.ts              # 🔐 Authentication (login, verify-admin)
    │       │   ├── poTrackerAPI.ts          # PO Tracker endpoints
    │       │   ├── orderAPI.ts             # Order detail endpoints
    │       │   ├── dashboardAPI.ts         # Dashboard/sales/customer stats
    │       │   ├── customerSummaryAPI.ts   # Customer summary fetch
    │       │   ├── itemYearlySummaryAPI.ts # Item yearly comparison
    │       │   ├── orderTrackingAPI.ts     # FBE order tracking
    │       │   ├── materialForecastAPI.ts  # Material Readiness (/api/material-forecast)
    │       │   ├── materialSearchAPI.ts    # Search page (/api/material-search)
    │       │   ├── subcontractAPI.ts       # Subcontract Aging Report (/api/subcontract/aging)
    │       │   ├── productionSummaryAPI.ts # Production summary (year/month/week/day)
    │       │   ├── procurementAPI.ts       # Procurement document endpoints
    │       │   ├── requisitionAPI.ts       # Requisition document endpoints
    │       │   └── sampleAPI.ts            # Sample room endpoints
    │       │
    │       ├── hooks/
    │       │   ├── useCctvAuditForm.ts          # CCTV audit form state (localStorage + import/export + holidays)
    │       │   ├── useColumnWidths.ts           # User-resizable table columns, saved per user (Order List, PO Tracker, Order Detail lines)
    │       │   ├── useTopbarRefresh.tsx         # Standard Refresh button in the Global Topbar (Material Readiness/Search, admin pages, document pages)
    │       │   ├── usePeriodSetup.ts            # ⭐ Centralized period filter state management
    │       │   ├── useCustomerSalesData.ts      # Customer sales data hook
    │       │   ├── useCustomerReportData.ts     # Customer report data hook
    │       │   ├── useCustomerPageFilters.ts    # Customer page filter state (period + manual group list + excludePo)
    │       │   ├── useGroupSelection.ts         # Group selection: default = the period's Active groups
    │       │   ├── usePOTrackerAdvanced.ts      # PO Tracker data hook
    │       │   └── useTopOrdersGalleryData.ts   # Top orders gallery hook
    │       │
    │       ├── config/
    │       │   ├── api.ts                  # API base URL config
    │       │   ├── breadcrumbs.ts          # Breadcrumb definitions
    │       │   ├── cctvAuditConfig.ts      # CCTV audit defaults (columns, ✓/✗ options, signatures)
    │       │   ├── menuConfig.ts           # Sidebar menu structure definition (role-based)
    │       │   ├── formConfigs.ts          # Document form field configurations (all doc types)
    │       │   ├── customerGroups.ts       # SSOT for customer group mapping (N008, MLT, etc.)
    │       │   ├── autoJobFacts.ts         # What the Auto Jobs page knows about each mail and the status does not say (its days, weekend rest, preview note), by job id
    │       │   ├── testMailNotes.ts        # What the Test Mail page says about each mail (holds, rules of a test), by job id
    │       │   ├── poExclusions.ts         # Exclude-by-PO options (ids match PO_EXCLUSIONS in backend/utils/dateFilters.js)
    │       │   ├── orderDetailColumns.ts   # Order detail table column definitions
    │       │   └── productionSummaryConfig.ts # Production step/group/mode definitions
    │       │
    │       ├── contexts/
    │       │   ├── PageExportContext.tsx  # Holds the Excel export the current page registered (in AppLayout)
    │       │   ├── pageExportStore.ts     # usePageExcelExport (page) / usePageExcelExportAction (Global Topbar)
    │       │   └── ThemeContext.tsx    # Theme provider (dark-gold/royal-white/modern-dark)
    │       │
    │       ├── types/
    │       │   └── index.ts           # Shared TypeScript interfaces
    │       │
    │       ├── utils/
    │       │   ├── fetchWithAuth.ts          # 🔐 Fetch wrapper with JWT Bearer token injection
    │       │   ├── authRedirect.ts           # 🔐 Role home, role route guard, safe login returnTo (SSOT)
    │       │   ├── cctvAuditForm.ts          # CCTV audit pure helpers (generate / edit / validate / export JSON)
    │       │   ├── periodUtils.ts            # Period helper functions (getDefaultCompareYear, parseMonths, monthRange)
    │       │   ├── navigationUtils.ts        # Navigation utility helpers
    │       │   ├── photoUrl.ts               # Photo URL builder (psPhotoUrl, attachPhotoFallback)
    │       │   ├── printChart.ts             # Print chart utility
    │       │   ├── errors.ts                 # getErrorMessage, ApiError (an API error that keeps its HTTP status), getErrorStatus
    │       │   ├── exportPOTrackerExcel.ts   # 📊 Excel export for PO Tracker data
    │       │   ├── exportOrderDetailExcel.ts # 📊 Excel export for Order Detail data
    │       │
    │       └── assets/                # Static assets (images, icons)
    │           └── hero.png           # Login page hero image
    │
    └── backend/                       # ⭐ Express + MSSQL
        ├── server.js                  # Express app entry (+ Photo Bridge routes)
        ├── db.js                      # SQL Server connection pool (singleton)
        ├── .env                       # 🔒 Local env (gitignored)
        ├── .env.example               # Env template
        ├── package.json
        │
        ├── config/
        │   ├── roles.js               # 🔐 PCCUser username → web role (admin / vmd / sales); VMD_USERS list
        │   ├── autoJobs.example.json  # Auto Jobs template: per job enabled, time (Thai), retry rules, to/cc/bcc (copy to autoJobs.json)
        │   └── autoJobs.json          # Real Auto Jobs recipients and times (gitignored, company addresses only)
        │
        ├── middleware/
        │   ├── authMiddleware.js      # 🔐 JWT verification + requireRole / requireMenu / requireMenuByPath / hasMenu
        │   └── apiMenuRules.js        # 🔐 API → menu permission map (ids match frontend menuConfig)
        │
        ├── routes/                    # Mount prefixes and guards are set in server.js
        │   ├── auth.js                # 🔐 /api/auth — Login, permissions, admin verification, register (rate limited)
        │   ├── adminAudit.js          # 🛡️ /api/admin/audit — Audit logs, sessions, IP bans (admin, Zero-DB)
        │   ├── adminUsers.js          # 👥 /api/admin/users — User management + per-user menu permissions (admin)
        │   ├── poTracker.js           # ⭐ /api/orders — PO Tracker list (SP), order/PO/group detail, remarks
        │   ├── productionDashboard.js # /api/dashboard — Factory Overview (/, /years, /detail/:cardType, /sales-summary)
        │   ├── customerReportMatrix.js # /api/dashboard/customer-summary — Sales Summary + Customer Report Matrix
        │   ├── productionSummary.js   # /api/production-summary — Production Summary (year/week/month/daily, holidays)
        │   ├── productionForecast.js  # /api/production-forecast — Production Forecast
        │   ├── materialForecast.js    # /api/material-forecast — Material Readiness (FD findings + PK packaging vs due date; /standard = standard packaging of a line; /packaging-stock = packaging below its minimum, /packaging-stock/orders = open orders whose standard holds one code, admin)
        │   ├── materialSearch.js      # /api/material-search — search box, item and order lookup with quantity, price, ship-to (admin)
        │   ├── materialSearchPartsPo.js # /api/material-search/part and /po — part and purchase order lookup (admin)
        │   ├── subcontract.js         # /api/subcontract/aging — Subcontract Aging Report (open lines of external send documents, admin + VMD)
        │   ├── orderTracking.js       # /api/order-tracking — FBE Order Tracker (/suggest, /track)
        │   ├── fittingPhotos.js       # /api/photos/fitting/:code — part (finding) photo from CostDB.Fitting_Code (cached, read-only)
        │   ├── topOrdersGallery.js    # /api/items — Top Item Gallery + item yearly summaries + salespersons
        │   ├── search.js              # /api/search — Global search (results filtered per user)
        │   ├── procurementReceiving.js # /api/procurement — Procurement & Receiving documents (SPA/SRA/SRB/SIR, admin)
        │   ├── orderLinesIssues.js    # /api/requisition — Requisition documents (SOA/SIA/SIB/SIP/SIS, admin)
        │   ├── sampleDepartment.js    # /api/sample — Sample Room documents (SSA/SIM, admin)
        │   ├── lock.js                # /api/lock — Document edit locks (in-memory)
        │   ├── autoJobs.js            # /api/admin/auto-jobs — Auto Jobs status, scheduler switch, manual run, test mail (admin)
        │   └── systemNotice.js        # /api/system-notice — "Testing in progress" banner flag (all roles; admin always inactive)
        │
        ├── services/                  # Shared backend logic (only Auto Jobs files listed here)
        │   ├── mailService.js         # 📧 sendMail({ to, cc, bcc, subject, html, text, attachments }) through company SMTP (port 25 + STARTTLS), no DB (inline cid images supported)
        │   ├── silverPriceService.js  # Silver USD/oz at 08:00 Thailand from Kitco hourly archive (01:00 UTC bar), read-only
        │   ├── silverHistoryService.js # SELECT-only London Fix history (CostDB.dbo.Info_UpMatCurr, last row of each day) for the mail charts
        │   ├── chartImage.js          # Line chart → SVG → PNG (@resvg/resvg-js) for mail images
        │   ├── exchangeRateChart.js   # Year-on-year line chart (this year vs last year, Jan-Dec) → PNG for the Exchange Rate mail
        │   ├── exchangeRateService.js # SELECT-only read of CostDB.dbo.ExchangeRate (Item Cost program rates): one row per month, 0 = not keyed
        │   ├── approveOrdersService.js # SELECT-only read of the orders Sales approved (OrdRecHD, silver from OrdRecDT) + summary totals for the Approve Date mail
        │   ├── salesTargetService.js  # SELECT-only month-to-date sales from VW_Web_SalesAllOrdersHD + target lookup + the four figures for the Sales Target mail
        │   ├── oldPendingService.js   # SELECT-only read of the open BBC/BBQ orders in the age window (OrdHD, OrdDT) + assignToGroups (a group with "sales": "*" takes every name no other group lists)
        │   ├── bankRateService.js     # Bangkok Bank USD Buying TT from the bank's own API (BBL_API_KEY), else the AllRatesToday API (ALLRATES_API_KEY) (silver rate Curr_Usd when dbWrite.ttFromBankApi is on, and the exchange rate row of the silver mail's baht table)
        │   └── silverRateDbService.js # Silver rate save: INSERT Info_UpMatCurr + UPDATE Mat_CllRange in one transaction (ITSP and CLLDBS only, off by default, CLAUDE.md exception 4)
        │
        ├── jobs/                      # ⏰ Auto Jobs (Scheduler switch on the page, default from AUTO_JOBS_ENABLED; one machine only)
        │   ├── scheduler.js           # Ticks every 30 s (Thai time): per job and run time (slot): run, retry, catch up, give up; state in data/auto-jobs-state.json (a job with `times` has one state entry per round); `runManual` = the Run now lock and record for a job with `manualRunEndsRound`
        │   ├── schedulerSwitch.js     # Scheduler On/Off choice saved in data/auto-jobs-scheduler.json (else AUTO_JOBS_ENABLED)
        │   ├── silverMailOptions.js   # Baht table On/Off of the silver mail, saved in data/silver-mail-options.json (no file = on)
        │   ├── jobConfig.js           # Loads config/autoJobs.json, validates To/CC/BCC (company domains only); recipientsFor: a test mail goes only to testTo
        │   ├── mailFormat.js          # Shared number/text formats of the mails (money, fixed2, whole, esc)
        │   ├── mailTheme.js           # Every mail colour and font by role (REPORT, SILVER), footer, reportMail, titleBand, previewPage
        │   ├── sendJobMail.js         # Sends one job mail, reports the Send/Accepted steps, per-address answers
        │   ├── jsonFile.js            # Small data files: readJson, writeJsonAtomic (temp file + rename)
        │   ├── registry.js            # List of all jobs (add a job here + a block in config/autoJobs.json)
        │   ├── statusView.js          # Builds the Auto Jobs page payload from config + saved state
        │   ├── thaiTime.js            # Thailand time and date helpers (UTC+7): thaiNow, todayThai, addDays, month names, date formats, clock12
        │   ├── runDays.js             # Shared run days of a job (`runDays: [5]` = Fridays only, `runDates` = days of the month): scheduler does not wake it on other days, page shows Not today (see docs/modules/auto-jobs.md)
        │   ├── approveDateJob.js      # Approve Date mail, two rounds a day (jobs.approveDate.times): orders approved since the previous round (SELECT only), summary + order table, Preview and Run now
        │   ├── approveWindow.js       # Calendar helpers of the rounds (weekend, previous working day, round names)
        │   ├── approveMailOptions.js  # Excel file On/Off of the Approve Date mail, saved in data/approve-date-options.json (no file = off)
        │   ├── testMailOptions.js     # Test address set on the Test Mail page (one company address), saved in data/auto-jobs-test-to.json; testOverrides in jobConfig.js: --to=, then this, then testTo
        │   ├── approveExcel.js        # Excel file of the Approve Date mail (`Order_Approve_<yyyy-MM-dd>_<12|18>.xlsx`: one sheet "Order": Order, Cust, QTY of the BBC orders, exceljs); attached to the mail and downloaded from Run now
        │   ├── excelFormat.js         # Helpers for jobs that attach an Excel file (exceljs colours, file name from the subject, attachment object)
        │   ├── approveLedger.js       # Ledger file of the orders the Approve Date mail already carried (data/approve-date-ledger.json) and the order picking
        │   ├── exchangeRateJob.js     # Exchange Rate mail, once a month (jobs.exchangeRate.dayOfMonth / time, off by default): rate table + USD - THB chart + four small charts (SELECT only)
        │   ├── salesTargetJob.js      # Sales Target mail, Fridays 18:15 (jobs.salesTarget): Target, Achieved month to date, Amount to achieve, % to Target (USD, SELECT only), Preview and Run now
        │   ├── oldPendingJob.js       # Old Pending Orders mail, Fridays 08:00 (jobs.oldPending, off by default): one mail per group, totals per customer code per sales name; widths, font sizes and headings in one block at the top; data/old-pending-sent.json = groups already mailed today
        │   ├── oldPendingExcel.js     # Excel files of the Old Pending mail, one per sales name (Old_pending_<sales>_<d>_<Mon>_<yyyy>.xlsx, exceljs); only with jobs.oldPending.attachExcel (off by default)
        │   └── silverRateJob.js       # Silver rate mail 08:00 (Kitco → email; weekends skipped; declares its steps and reports progress; mail + baht table (THB/KG from the Bangkok Bank rate) + three London Fix charts (1 Week / this month / 1 Year, SELECT only), never writes to a DB)
        │
        ├── utils/
        │
        ├── scripts/
        │   ├── test-bank-rate.js      # Offline checks of the bank rate parsing; --live asks the API; --plan --lf shows the row (SELECT only)
        │   ├── test-silver-db.js      # Shows the row the silver rate save would write (--lf --usd); --write really saves (ITSP and CLLDBS only)
        │   ├── test-approve-date.js   # Checks of windows, totals, mail and the two-round scheduler (no mail, no DB write); --db also reads real orders (SELECT only)
        │   ├── test-sales-view.js     # Read-only check of the Sales amount rule: VW_Web_SalesAllOrdersHD vs OrdHD header total, and the customer-summary handler vs the view; exit 1 on failure
        │   ├── test-top-gallery.js    # Read-only check of the Top Item Gallery source: handler totals vs VW_Web_SalesAllOrders, and with all four excludes vs the old VW_Web_SalesDashboard; exit 1 on failure
        │   ├── test-run-days.js       # Checks of the shared run-days helper (weekday, next run day, label, bad values, status view); no DB, no mail
        │   ├── test-exchange-rate.js  # Checks of the Exchange Rate job with stubbed mail and database; --db reads the real rates (SELECT only) and writes tmp/exchange-rate-preview.html
        │   ├── test-sales-target.js   # Checks of the Sales Target job with stubbed mail and database (no mail, no DB write); --db reads the real month to date (SELECT only)
        │   ├── test-old-pending.js    # Checks of the Old Pending Orders job (settings, groups and "*", mail, Excel files, sent file, peek) with stubbed mail and database; no mail, no DB write
        │   ├── test-manual-run.js     # Checks of the Run now buttons with the scheduler: shared lock, a press that really worked ends the round, real steps and history (fake jobs, temp state file; no mail, no DB)
        │   ├── test-order-remarks.js  # Checks of saving order line remarks: only the changed fields are written and logged (fake database and audit log, the real ones are never touched)
        │   ├── test-mail-colours.js   # Check: no hard-coded mail colour outside jobs/mailTheme.js
        │   ├── test-test-address.js   # Checks of the test address: which one wins (--to=, page, testTo), one company address only, damaged file = fallback (temp folder, no mail)
        │   ├── test-silver-rounds.js   # Checks of the silver 08:00 / 09:00 rounds: price hour per round, the 09:00 round adds one row and never a second on a retry (stubs, no network, no DB, no mail)
        │   ├── test-silver-baht-table.js # Checks of the baht table of the silver mail and its On/Off switch: formula (divide by 31.1), rounding from the printed numbers, rows, source line, the reader's table look (size, black grid, same rows), no rate = no table (no network, no DB, no mail)
        │   └── test-silver-mail.js    # Manual test of silverRateJob: the real mail, only to testTo or --to (--dry-run prints, sends nothing; still reads Kitco and SELECTs the chart data)
        │
        └── sql/                        # 🗄️ SP baselines, views, and planned index scripts
            ├── views/                  # View definitions the owner runs in SSMS (VW_Web_SalesDashboard, VW_Web_SalesAllOrders, VW_Web_SalesAllOrdersHD); agents never run them
            ├── indexes.sql             # Planned index set (NOT deployed — see docs/dba/index-gap-and-proposal.md)
            ├── stored-procedures/      # Current SP baseline (stripped base64 blobs → returns SampleItemNo)
            ├── _baseline/              # Original SP/column/index snapshot (rollback + reference)
            └── README.md               # Application guide + change summary
```

## Tech Stack (versions)

### Frontend

| Technology        | Version | Purpose                              |
|-------------------|---------|--------------------------------------|
| React             | 19.x    | UI Library                           |
| TypeScript        | 6.x     | Type Safety                          |
| Vite              | 8.x     | Build Tool & Dev Server              |
| Tailwind CSS      | 4.x     | Utility-First CSS (via `@tailwindcss/vite`) |
| React Router DOM  | 7.x     | Client-Side Routing                  |
| Lucide React      | 1.x     | Icon Library                         |
| Recharts          | 2.x     | Charting Library (Bar/Line/Pie)      |
| ExcelJS           | 4.x     | Excel File Export                    |
| FileSaver         | 2.x     | Client-Side File Download            |
| React Draggable   | 4.x     | Draggable UI Elements                |

### Backend

| Technology | Version | Purpose                         |
|------------|---------|----------------------------------|
| Node.js    | —       | Runtime                          |
| Express    | 5.x     | HTTP Framework                   |
| mssql      | 12.x   | SQL Server Driver (Connection Pool) |
| jsonwebtoken | 9.x  | JWT Authentication               |
| dotenv     | 17.x   | Environment Variable Management  |
| cors       | 2.x    | Cross-Origin Resource Sharing    |
| nodemon    | 3.x    | Dev Auto-Restart (devDependency) |
| nodemailer | 10.x   | Outgoing email (Auto Jobs)       |
| exceljs    | 4.x    | Excel attachments of Auto Jobs mails |

### Database

| Technology      | Details                               |
|-----------------|---------------------------------------|
| Microsoft SQL Server | Production: `<DB_HOST>` (formerly: `<DB_SERVER>`) — SQL Server 2012 Enterprise |
| Connection      | TCP/IP, Port 1433, No Encryption     |
| Database        | `dbGeneration` (Order/Production), `dbInventory` (Procurement/Stock) |
| Key Tables      | `OrdHD`, `OrdDT`, `GMCust`, `GMItemPhoto`, `OrdTrackDT`, `OrdWeekPlanHD` |
| Stored Procedures | `PC_Show_OrdTrack_Sum_*` (OrdDate, DueDate, CustDueDate, FinDate, All) — Accepts 2 parameters per Baseline: `@FromDate`, `@ToDate` (Status filtering handled In-Memory) |

### Design System

| Design System | Details                                         |
|---------------|--------------------------------------------------|
| Theme Engine  | 3 themes via `ThemeContext` + CSS custom properties |
| Themes        | `modern-dark` (default), `dark-gold`, `royal-white` |
| Color System  | OKLCH color space                                |
| Fonts         | **Cinzel** (logo), **Roboto** (headings, body, and dense tables) |
| 60-30-10 Roles | `--color-ui-canvas` 60%, `--color-ui-surface` / `--color-ui-raised` 30%, `--color-ui-interactive` 10% |
| Interaction Color | Brand token only; semantic and chart colors never represent generic selection/action |
| Chart Colors  | `--color-chart-1` ~ `--color-chart-6` (semantic, complete across all themes) |
| Table Colors  | `--color-table-header`, `--color-table-row-alt`, `--color-table-footer` |
| Animations    | Skeleton shimmer and short state transitions only; no decorative continuous motion |
| Login Page    | Standard surface-based form with protected registration flow and fixed `royal-white` theme for predictable contrast. |
