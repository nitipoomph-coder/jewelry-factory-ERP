# Debug History & Lessons Learned

## Issue: White Screen / Syntax Errors after UI Modifications
**Date:** 2026-06-20
**Component:** `CustomerReportPage.tsx`

### Symptoms:
The user experienced a "white screen" (app crash) or the app failed to compile after I attempted to remove the "View Controls" dropdowns and refactored the "Growth Comparisons" code.

### Root Cause 1: Broken JSX Structure (Unclosed Tags)
When using regex or text replacements to remove blocks of JSX (like the `Compare 2 Years` dropdowns), I accidentally deleted the closing `</div>` tag of a wrapper element.
This caused a cascading syntax error down the entire file (`TS17015: Expected corresponding closing tag for JSX fragment`), resulting in a compilation failure and white screen.

### Root Cause 2: Unmatched State Variables
When running scripts to refactor state (`growthYearA` to `growthComparisons`), the regex/string replacements failed to catch all instances because of slight indentation mismatches. The `growthYearA` variable was left undefined in the table rows and footers, causing runtime crashes (`Cannot find name 'growthYearA'`).

### Prevention & Lessons Learned:
1. **Always Verify JSX Hierarchy:** When deleting or replacing UI components, meticulously trace the opening and closing tags. If deleting a component, ensure the parent wrapper is either closed properly or deleted entirely if it's no longer needed.
2. **Use Strict Verification:** After every significant file modification, always run `npm run build` or `npx tsc --noEmit` to verify that there are no syntax or type errors before returning to the user.
3. **Avoid Loose Replacements on Large Files:** When refactoring a variable across a massive file, use AST-based tools or careful `multi_replace_file_content` chunks rather than a single massive `.cjs` replace script that might silently fail on whitespace mismatches.
4. **Subagent Testing:** If an issue is suspected, spawn a browser subagent to visually confirm the page loads without React errors in the console.
## Issue: Inline CSS Variables for Fonts Not Applied in Tailwind
**Date:** 2026-06-24
**Component:** Topbar.tsx

### Symptoms:
After standardizing the Topbar.tsx component, the user noticed the fonts looked different. The title text reverted to the browser default font rather than using `var(--font-display)` and `var(--font-logo)`.

### Root Cause:
I attempted to apply the font by adding `font-display` to the Tailwind className. However, `font-display` and `font-logo` were not actually configured as utility classes in Tailwind. Because Tailwind didn't recognize the class, it did nothing.

### Prevention & Lessons Learned:
1. **Always Verify Tailwind Config for Custom Classes:** Do not assume that because a CSS variable like --font-display exists, a corresponding Tailwind class `font-display` also exists.
2. **Use Inline Styles for Unconfigured Variables:** If a custom font or CSS variable is not mapped to a Tailwind class, use inline styles (e.g., style={{ fontFamily: 'var(--font-display)' }}) to guarantee it is applied correctly, mirroring how the rest of the codebase handles it.

## Issue: Dangling Code Fragment Causes Severe Syntax Error
**Date:** 2026-06-24
**Component:** `TopOrdersGalleryPage.tsx` and `LoginPage.tsx`

### Symptoms:
After restoring the missing `return` statement in `TopOrdersGalleryPage.tsx`, another severe syntax error appeared around line 265 (`Unexpected token. Did you mean '{'}' or '&rbrace;'`). Simultaneously, the `LoginPage.tsx` typo (`awai \n t`) reappeared, crashing the build.

### Root Cause:
1. **Dangling Code Fragment:** In `TopOrdersGalleryPage.tsx`, the previous corrupted regex replacement left behind a dangling fragment of code (`/>color-danger-500)',...`) from the old `showFilters` UI block right after the `<Topbar />` component. This fragment broke the JSX structure.
2. **Reverted Fixes:** The fix for `LoginPage.tsx` was accidentally reverted (likely by IDE undo history or auto-save conflicts), bringing back the typo.

### Prevention & Lessons Learned:
1. **Clean Up Dangling Blocks:** When recovering from a corrupted file or doing manual string replacements, always check for trailing fragments of code that were cut off in the middle of a CSS string or JSX block.
2. **Monitor File Sync:** Be aware of concurrent edits or IDE auto-saves that might silently revert recent bug fixes. Always re-run `tsc --noEmit` after all edits.

## Issue: TS6133 Unused Variables and TS2786 Component Return Type Errors
**Date:** 2026-06-24
**Component:** TopOrdersGalleryPage.tsx and 4 other files

### Symptoms:
After restoring the missing braces in TopOrdersGalleryPage, the npm run build process still failed with multiple TS6133 (unused variables) errors across 5 files (Topbar.tsx, CustomerReportTable.tsx, CustomerReportPage.tsx, DashboardDetail.tsx, ItemDetailPage.tsx). Additionally, TopOrdersGalleryPage failed with TS2786 (TopOrdersGalleryPage cannot be used as a JSX component).

### Root Cause:
1. **Misplaced Return Statement:** During the previous automated refactor of TopOrdersGalleryPage.tsx, the primary component's return statement was accidentally injected *inside* the getRankStyle helper function. This caused the component to return void instead of JSX.Element, breaking the app compilation.
2. **Strict TypeScript Config:** The project is configured to reject unused locals. Previous UI simplifications left behind unused declarations (like useNavigate, icons, and React imports).

### Prevention & Lessons Learned:
1. **Careful Regex Placements:** Always verify the lexical scope when injecting code via string replacement. Restoring a return statement must happen at the component body level, not inside nested helper functions.
2. **Aggressive Cleanup:** When removing components (like Back buttons), always remember to also remove their imports to prevent the strict TS compiler from halting the build.

## Issue: PO Tracker SP Latency, Missing Indexes, and Silent SP Failures
**Date:** 2026-07-02
**Component:** `PC_Show_OrdTrack_Sum_*` (dbGeneration), `routes/orders.js`, `backend/sql/`

> ⚠️ **Current Status (2026-10-08):** Indexes (Fix #2) **remain active and in production use** — however, all SP modifications (Fix #1, #3) and passing `@Status` (Fix #4) **were rolled back** because they broke the legacy VB.NET system. The database stored procedures reverted to original versions, backend passes only `@FromDate`/`@ToDate`, filtering status in memory, and the current project policy is **100% Read-Only Database**.

### Symptoms:
The primary goal was removing base64 image retrieval (VARBINARY from `GMItemPhoto`) from the query flow and improving SP execution speed. Real-world inspection prior to modifications uncovered several latent issues.

### Root Causes (Discovered During Production Inspection):
1. **Completely Missing Indexes (Only `PK_GMCust` remained):** Tables `OrdHD` (176k rows), `OrdDT` (755k rows), `OrdTrackDT`, and `OrdWeekPlanHD` were heap tables with zero indexes. The SP performed full table scans and correlated subqueries per row, creating the actual performance bottleneck (despite documentation claiming indexes had been created).
2. **`GROUP BY` on Massive VARBINARY(MAX) Blobs:** The SP `LEFT JOIN`ed `GMItemPhoto` and executed `MAX(CAST(ItemPhoto AS VARBINARY(MAX)))` across every aggregate CTE. The outer query further grouped by this blob, transmitting multi-megabyte payloads of base64 data to Node on every request.
3. **`_All` SP Failed to ALTER:** Referenced `LEFT JOIN VPC_OrdSum_Detail`, a broken view with binding errors (referencing tables `MasterFileProduct`/`Item_Head` that disappeared after database restoration). Consequently, `_All` was silently broken and unable to run.
4. **`@Status` Parameter Drift:** Only the `_OrdDate` SP declared `@Status`. The remaining SPs (`_DueDate`, `_CustDueDate`, `_FinDate`, `_All`) were older revisions lacking this parameter. However, the backend passed `@Status` to all of them, resulting in silent "too many arguments" errors for any date type other than Order Date.

### Fixes:
1. **Removed Images from All 5 SPs:** Replaced `MAX(CAST(...ItemPhoto...))` with `MIN(OrdDT.ItemNo) AS SampleItemNo`, removed the `GMItemPhoto` join, and eliminated the blob from `GROUP BY`. (Verified `GMItemPhoto` has 1:1 cardinality, ensuring `SumQty`, `SumItem`, `SumAmnt`, and row counts matched perfectly—pure performance gain).
2. **Created 9 Covering Indexes:** (`NONCLUSTERED`, `ONLINE=ON`, `DATA_COMPRESSION=PAGE`) — Avoided touching heap/clustered structures to minimize risk to the legacy VB.NET application (`backend/sql/indexes.sql`).
3. **Eliminated Dead Join to `VPC_OrdSum_Detail`:** In `_All` (the `LEFT JOIN` selected no columns, functioning as a no-op because the `GROUP BY` deduplicated rows), restoring functionality to `_All`.
4. **Backend Passed `@Status` Only to `_OrdDate`:** (`if (spName.endsWith('_OrdDate'))`), restoring execution for other date types.
5. Preserved SP, index definitions, and baselines as physical files in `backend/sql/` as a Single Source of Truth (SSOT) to prevent loss during database restorations.

### Prevention & Lessons Learned:
1. **Always Verify Real Production Schema First (dump SP + `sys.indexes` + `sys.columns` + counts):** Prior documentation claimed all indexes were present, but actual inspection revealed only one index existed. Never rely solely on documentation without live verification.
2. **Verify Cardinality Before Removing Joins from Aggregations:** If `GMItemPhoto` had a 1-to-many relationship, removing the join would alter `SUM` totals. Here, confirmed 1:1 cardinality with `HAVING COUNT(*) > 1` beforehand.
3. **Modify SPs Incrementally & Compare Row Counts/Sums Before and After:** Testing each SP individually caught the broken `_All` view and the `@Status` parameter drift.
4. **Create Indexes with `ONLINE=ON` on Enterprise Editions:** Check for LOB columns first (which would block online index builds on SQL Server 2012). The target tables here contained no LOB columns.

## Issue: Over-engineering UI and Unimported Variables Cause React Crash & Hidden Elements
**Date:** 2026-07-07
**Component:** `LineDetailDrawer.tsx` and `OrderDetailPage.tsx`

### Symptoms:
1. Opening the Line Detail Drawer caused a complete app crash (White Screen).
2. After fixing the crash, clicking the photo thumbnail inside the Drawer appeared to do nothing (the full-screen photo didn't show up).
3. The user expressed confusion over a completely new dark-mode design that they never requested.

### Root Cause:
1. **Unimported Function:** While attempting to fix a date formatting bug, I replaced `formatColumnValue` with `formatV` but forgot to add `formatV` to the import statement at the top of `LineDetailDrawer.tsx`. This caused a `ReferenceError: formatV is not defined` when React attempted to render the component, resulting in a white screen.
2. **z-index Conflict:** I moved the photo Lightbox logic to the parent `OrderDetailPage.tsx` and gave it a `zIndex` of 1000. However, the `LineDetailDrawer` had a `zIndex` of 9001. When the photo was clicked, the Lightbox opened successfully but rendered *behind* the Drawer, making it invisible to the user.
3. **Misinterpreting User Intent:** The user provided a screenshot of the existing UI and asked to "design it better and make the photo viewing match the top gallery." I misinterpreted this as a request for a complete UI overhaul and hallucinated a complex dark-mode layout, completely overwriting their functional component.

### Prevention & Lessons Learned:
1. **Always Verify Imports:** Whenever replacing or adding function calls via automated text replacement, rigorously check the import block to ensure all dependencies are available. A missing import in React causes fatal runtime crashes.
2. **Double-Check Stacking Contexts (z-index):** When implementing global overlays (like Modals or Lightboxes), always verify the `zIndex` against other elevated components like Drawers or Navbars to prevent z-index wars and hidden overlays.
3. **Don't Over-engineer:** Stick strictly to what the user asks for. If a user asks for a specific fix (like photo zooming behavior), do not rewrite the entire component layout unless explicitly instructed to do so.
4. **Git Checkout for Quick Recovery:** When a component is hopelessly over-engineered or broken, using `git checkout` to revert to the last working state and starting fresh is safer and faster than trying to patch the broken new code.

## Issue: Missing "Group" Column in PO Tracker (FBD+PF1+PL3)
**Date:** 2026-07-08
**Component:** `PC_Show_OrdTrack_Sum_*` SPs and `OrdTrackDT`

### Symptoms:
The user noticed that the "Group" column (which showed values like `FBD+PF1+PL3`, `PF1+PL1`) was missing in the new PO Tracker. Initial assumption was that this string was dynamically concatenated in the Stored Procedure based on pending quantities.

### Root Cause:
After reviewing the old VB.net source code (`PC_Face_OrdTrack_Sum.vb`), we discovered that the "Group" column was actually a direct mapping to the `OrdMaker` field. The user confirmed that `OrdMaker` is physically stored in the database within the `dbo.OrdTrackDT` table.
The new SPs (`PC_Show_OrdTrack_Sum_*`) simply omitted selecting `OrdTrackDT.OrdMaker`, which is why the column disappeared.

### Prevention & Lessons Learned:
1. **Don't assume dynamic logic for legacy fields:** What looks like a dynamically calculated string (`FBD+PF1+PL3`) might just be a hardcoded/pre-calculated value stored in a physical database column (`OrdMaker`).
2. **Verify against the source DB:** Always check the related tables (`OrdTrackDT`) for missing columns before attempting to recreate complex grouping logic in Node.js.

## Issue: Mixed Dashboard API/Route File Grew Into Multiple Domains
**Date:** 2026-07-16
**Component:** frontend services and backend dashboard/items routes

### Symptoms:
1. dashboardAPI.ts contained dashboard core, customer summary, customer sales analytics, top items, and item yearly summary clients.
2. backend/routes/dashboard.js contained dashboard core, customer summary, sales analytics, top items, and detail endpoints.
3. backend/routes/items.js contained only item yearly summary behavior, but the generic file name made ownership unclear.

### Root Cause:
New analytics endpoints were added into the nearest existing dashboard files. That was fast initially, but it made ownership unclear and increased the risk of accidental edits across unrelated domains.

### Fixes:
1. Split frontend service clients into customerSummaryAPI.ts, customerSalesAPI.ts, and itemYearlySummaryAPI.ts.
2. Kept dashboardAPI.ts focused on dashboard core and added compatibility re-exports so existing imports can migrate gradually.
3. Split backend routes into customerSummary.js, customerSales.js, and itemYearlySummary.js while preserving existing URL prefixes.
4. Kept routes/items.js as a compatibility wrapper and mounted the new routers in server.js.

### Prevention & Lessons Learned:
1. Split by domain responsibility before renaming files. If one file still contains multiple domains, extract the domains first.
2. Preserve endpoint URLs during structure refactors unless the change is explicitly planned as a breaking API migration.
3. For draft pages like TopOrdersAnalyticsPage.tsx, keep changes limited to import boundaries until the final UX/data model is confirmed.

## Issue: Deselected Customer Group Chip Retained a Dark Border
**Date:** 2026-07-23
**Component:** `SalesCustomerGroupAnalytics.tsx`

### Symptoms:
After selecting a customer group and then clicking `All`, the previously selected chip retained a dark frame. It looked like a stuck focus ring, but browser inspection confirmed that neither `:focus` nor `:focus-visible` was active.

### Root Cause:
The base React inline style used the `border` shorthand, while the selected state conditionally overrode only `borderColor`. When the chip changed from selected to inactive, React removed the conditional `borderColor`, but the unchanged `border` shorthand was not reapplied. The border color therefore fell back to `currentColor`, making the chip's text color become its border color.

### Fix:
Replaced the `border` shorthand with explicit `borderWidth`, `borderStyle`, and `borderColor` properties in the base styles. The selected state now overrides the same `borderColor` property, so React reliably restores `var(--color-border-light)` when the chip becomes inactive. The same correction was applied to month options that used the same pattern.

### Verification:
A browser interaction test simulated `N051 Group -> All`. After deselection, the computed border color matched `--color-border-light`, the outline was `none`, and both focus states were false.

### Prevention & Lessons Learned:
1. Do not mix CSS shorthand and longhand properties across conditional React inline-style states.
2. Keep the same property keys in base, active, hover, and disabled style objects.
3. When a visual state appears stuck, inspect computed styles and pseudo-classes before assuming it is a focus problem.
4. Test the complete state transition, not only the initial selected appearance.

## Issue: 60-30-10 Role Tokens Did Not Follow the Active Theme
**Date:** 2026-07-29
**Component:** `src/index.css` theme and role tokens

### Symptoms:
`body` had the correct theme class, but `--color-ui-canvas`, `--color-ui-surface`, and `--color-ui-interactive` still resolved to Modern Dark values in Royal White and Dark Gold.

### Root Cause:
The role aliases were declared only on `:root` by Tailwind's `@theme`. Their references to palette tokens were resolved at the root scope before the palette overrides on the themed `body` element applied.

### Fix:
Redeclared the 60-30-10 role aliases on `body`, the same element that receives the theme class. Each role now resolves against the active theme palette. Focus-ring opacity and semantic status tokens were also adjusted to meet contrast requirements.

### Verification:
Headless browser tests confirmed distinct computed canvas, surface, and interaction values for all three themes. Text/status contrast passes 4.5:1, focus indicators pass 3:1, and desktop/mobile pages have no document-level horizontal overflow.

### Prevention & Lessons Learned:
1. Declare alias tokens on the same element that owns palette overrides, or repeat aliases inside each theme scope.
2. Test computed custom-property values after switching themes; checking class names alone is insufficient.
3. Verify focus and semantic colors as composited contrast, including alpha transparency.

## Issue: High-Resolution Screens Looked Undersized And Loading Replaced The App Shell
**Date:** 2026-07-29
**Component:** `AppLayout.tsx`, `ThemeContext.tsx`, shared page layouts, and `src/index.css`

### Symptoms:
1. At 2560x1440, some pages kept a narrow fixed composition or used CSS scaling, leaving large unused areas and making the interface feel unlike 1920x1080.
2. Mobile layouts inherited desktop widths, causing crowded controls or page-level horizontal scrolling.
3. Loading and theme changes could cover the full screen, including navigation that was already available.

### Root Cause:
Pages used unrelated fixed widths, nested `100vh` containers, and in one case CSS `zoom` instead of sharing a responsive shell. Loading states were implemented as page or theme overlays rather than data-region states.

### Fix:
1. Added one `100dvh` app shell with container-based reflow, shared content-frame variants, mobile sidebar overlay behavior, and local overflow for wide tools and tables.
2. Removed whole-page CSS `zoom`, stabilized the compact ERP type scale, and enforced zero letter spacing across the interface.
3. Replaced full-screen and spinner-only loading with footprint-matched skeletons inside each page outlet. Theme changes now apply immediately.

### Verification:
Representative Sales, PO Tracker, Order Detail, Item Detail, document, vendor, placeholder, and login screens were checked at 390x844, 1440x900, and 2560x1440. Tested app screens had no document-level horizontal overflow, and all three themes resolved their own role tokens.

### Prevention & Lessons Learned:
1. Do not solve monitor differences by scaling the whole application; let layouts add columns or reflow around the available content width.
2. Keep navigation mounted during loading and skeleton only the data that has not arrived.
3. Test actual screenshots plus computed overflow at mobile, standard desktop, and high-resolution desktop sizes.

## Issue: Login Fields Showed Double Or Retained Focus Borders
**Date:** 2026-07-30
**Component:** `src/pages/LoginPage.tsx` and `src/index.css`

### Root Cause:
1. The focused floating fieldset already used a 2px brand border, while a page-level style added a second 2px focus `box-shadow` around it.
2. The border rule grouped `:focus` with `:not(:placeholder-shown)`. A filled field therefore kept the brand border after focus moved to another field.

### Fix And Verification:
Removed the redundant shadow and limited the 2px brand border to `:focus`. Filled but unfocused fields now return to the default 1px border while their labels remain floated. Browser state-matrix verification covered empty blur, empty focus, filled focus, focus transfer, and filled blur; only the active field retained the brand border.

## Issue: Frontend Compilation And React Lifecycle Errors
**Date:** 2026-07-30
**Component:** frontend application shell, dashboards, PO Tracker, document pages, and shared UI

### Symptoms:
1. TypeScript could not parse `App.tsx` and `Sidebar.tsx` because duplicated and incomplete code blocks had been left in both files.
2. ESLint reported 74 errors from unsafe `any` values, conditional hooks, state resets inside effects, mixed Fast Refresh exports, and untyped browser APIs.
3. The project color-token check failed on hardcoded Login and dashboard colors.

### Root Cause:
Partial merges left the app shell structurally invalid. Several pages also stored values that could be derived from route or request keys, then synchronized those values with immediate `setState` calls in effects. Table configuration and React components shared one module, which broke Fast Refresh boundaries.

### Fix:
1. Rebuilt the damaged app shell while preserving all existing routes, including Executive Overview.
2. Replaced effect-driven state synchronization with route-keyed and request-keyed state, added cancellation guards, and typed API/document records and error handling.
3. Moved PO table column configuration into `orderTableConfig.tsx` and split the theme hook from its provider.
4. Added Login palette tokens and replaced hardcoded component colors with design tokens.

### Verification:
`npm run lint` and `npm run build` both pass. The production build transforms 2,396 modules successfully; only the existing bundle-size advisory remains. The running frontend on port 3000 returns HTTP 200.

### Prevention & Lessons Learned:
1. Run TypeScript and ESLint after resolving large or interrupted merges.
2. Derive loading from a request key instead of synchronously resetting loading state in an effect.
3. Keep shared constants and hooks in modules separate from Fast Refresh component exports.
4. Add new palette values to `src/index.css` before using them in UI code.

## Issue: Login Form Was Undersized And Misaligned On Mobile
**Date:** 2026-07-30
**Component:** `src/pages/LoginPage.tsx`

### Symptoms:
The mobile Login page split the viewport between a decorative cover and the form, while the inner form stage remained 500px tall. The result was cramped vertical space, narrow or clipped content, and excessive empty space after scrolling past the cover.

### Root Cause:
The mobile breakpoint reused the desktop split-panel model with fixed `35vh` and `65vh` sections. That conflicted with the fixed-height form stage and its desktop padding. The shared `.parchment-form` surface color also painted a separate rectangular block inside the parchment page.

### Fix:
Mobile now uses one full-height form surface, hides the decorative cover, applies safe-area padding and a bounded responsive form width, and allows the longer registration state to scroll. Inputs and the primary action keep usable touch heights, while the desktop split layout remains unchanged.

### Verification:
CDP viewport checks at 320x568, 384x768, 390x844, and 1366x768 confirmed no horizontal document overflow. The registration form remains vertically scrollable on short screens, focus borders return to 1px after blur, and both `npm run lint` and `npm run build` pass.

## Issue: Login Floating Labels Did Not Align With The Outline
**Date:** 2026-07-30
**Component:** `src/pages/login/LoginPage.css` and `src/index.css`

### Root Cause:
Floating-field rules existed in both the global stylesheet and the Login feature stylesheet. The two copies used different negative offsets for the fieldset while sharing the same label transforms, so source order determined which outline position won. The hidden legend also inherited a different font from the visible label, making the border gap width inaccurate.

### Fix:
Removed all global floating-field rules from `src/index.css` and kept one scoped implementation under `.parchment-form` in `LoginPage.css`. The 11px legend now offsets the fieldset by half its height, and the visible label uses a 24px line box with matching center-based transforms. The legend uses the same font and font size as the scaled label, plus 5px clearance on each side.

### Verification:
Browser state checks covered empty blur, Username focus, Username filled blur, and Password focus. Empty labels center within the 57px input, floated label centers align with the top outline, legend gaps are exactly 10px wider than their labels, and both fields use identical relative positions. `npm run lint` and `npm run build` pass.

## Issue: Matrix Table Ignored Global Toolbar Filters
**Date:** 2026-08-07
**Component:** `CustomerReportPage.tsx` and `CustomerDashboardLayout.tsx`

### Symptoms:
The user selected specific filter values (e.g., Months: Jan, Feb) in the global toolbar popover, but the Customer Matrix table still rendered columns for unselected months (Jun, Jul, Aug, Sep).

### Root Cause:
The `CustomerReportPage.tsx` component originally had its own local sidebar filter component (`CustomerReportFilters.tsx`). When the local sidebar was removed to comply with UI design rules (Toolbar + Popover + Chips), the local states (`selMonths`, `selGroups`, `baseYear`) in `CustomerReportPage.tsx` were left initializing from `searchParams` only once on mount. They were never wired up to the `useOutletContext` provided by the new `CustomerDashboardLayout.tsx` which managed the global toolbar state.

### Fix:
1. Removed all unused local state definitions from `CustomerReportPage.tsx`.
2. Imported `useOutletContext` and mapped the global `selectedYears`, `selectedMonths`, and `selGroups` directly to the active variables used by the Matrix table.
3. Cleaned up remaining unused imports across the frontend project to ensure `npm run build` completed successfully.

### Prevention & Lessons Learned:
1. **Context Mapping After UI Refactors:** When moving local component filters to a global layout toolbar, always ensure child Outlets are updated to consume the new `useOutletContext` instead of relying on stale local state or one-time URL parsing.
2. **Comprehensive Build Checks:** Always run `npm run build` in addition to `tsc --noEmit` to catch unused imports and variables across the entire project after deleting files.

## Issue: Popover Dropdown Clipped inside Topbar by Responsive `overflow-x: auto`
**Date:** 2026-08-24
**Component:** `index.css`, `CustomerDashboardLayout.tsx`, `Topbar.tsx`

### Symptoms:
The "Customer Groups" and "Period" dropdown popovers were trapped and vertically cropped inside the Topbar frame on smaller screen widths, whereas the "UI Themes" dropdown floated normally.

### Root Cause:
In responsive `@container` media queries, `.app-topbar__page-actions` had `overflow-x: auto` applied. In CSS, any non-visible overflow creates a scroll/clip boundary that traps `position: absolute` child elements. The `.app-topbar__system-actions` container where "UI Themes" lived had `overflow: visible`, which is why it floated freely.

### Fix:
1. Changed `overflow-x: auto` to `overflow: visible` on `.app-topbar__page-actions`.
2. Ensured `.sales-summary-popover` and `.sales-gallery-period-menu` have `z-index: 1000` to float above all table and card elements.

### Prevention & Lessons Learned:
1. **Never place `overflow-x: auto` or `overflow: hidden` on a toolbar container that hosts absolute popovers.** If scrolling is needed, wrap only the non-popover buttons in a dedicated scroll track.
2. **Test popovers at multiple viewport widths (mobile, tablet container, desktop) to ensure stacking contexts are not broken by container queries.**

## Issue: Metric Toggle ($ Sales vs # Qty) Caused Full Page Remount & Chart Flickering
**Date:** 2026-08-24
**Component:** `CustomerDashboard.tsx`

### Symptoms:
Clicking the `$ Sales` / `# Qty` segmented control caused the entire chart and KPI cards to violently flicker and blink without smooth transition.

### Root Cause:
1. `switchMetric` invoked `navigate('/dashboard/customer?...')`, triggering a full route navigation that unmounted the page component.
2. The KPI card container had `key={`kpis-...-${metric}`}`, forcing React to destroy and recreate the DOM on every metric switch.
3. The Recharts `<Bar>` components lacked explicit `isAnimationActive` and `animationDuration` configuration.

### Fix:
1. Changed `switchMetric` to use `setSearchParams(nextParams, { replace: true })` in-place without page remount.
2. Removed `-${metric}` from the KPI card key so React updates values smoothly.
3. Added `isAnimationActive={true}`, `animationDuration={600}`, and `animationEasing="ease-in-out"` to `<Bar>` components.

## Issue: Color Token Linter Failures (Hex & Literal Colors in UI)
**Date:** 2026-08-24
**Component:** `DeliveryAndDepartmentOutlook.tsx`, `OrderVolumeSummaryPage.tsx`, `SalesCustomerGroupDetail.tsx`, `SalesDashboard.tsx`, `TopOrdersGalleryPage.tsx`, `Sidebar.tsx`

### Symptoms:
`npm run lint` failed due to `scripts/check-color-tokens.mjs` catching hardcoded hex colors (`#f59e0b`, `#10b981`, `#fff`), named colors (`white`), and Tailwind palette utility classes (`hover:text-white`).

### Root Cause:
New component development introduced direct literal colors instead of referencing CSS variable tokens defined in `src/index.css`.

### Fix:
1. Replaced all literal hex and named colors with design tokens:
   - Warning: `var(--color-warning-50)`, `var(--color-warning-500)`, `var(--color-warning-600)`
   - Success: `var(--color-success-50)`, `var(--color-success-500)`, `var(--color-success-600)`
   - Danger: `var(--color-danger-50)`, `var(--color-danger-500)`, `var(--color-danger-600)`
   - Text & Inverse: `var(--color-text-primary)`, `var(--color-text-inverse)`, `var(--color-overlay-text)`, `var(--color-sidebar-text-active)`
## Issue: Sales Monthly Analytics API 500 Error (`Invalid column name 'ExportAmnt'`)
**Date:** 2026-08-24
**Component:** `backend/routes/orderVolumeSummary.js` and `dbo.VW_Web_OrderTrends`

### Symptoms:
The Order Trends page displayed a red banner: `Sales monthly analytics API error: 500`.

### Root Cause:
The backend route was querying `v.ExportAmnt` and `v.ProductType`. However, the physical database view `dbo.VW_Web_OrderTrends` created on MS SQL Server contains `ItemPrice`, `ItemAmnt`, `ItemQty`, and `ExportQty`, but not `ExportAmnt` or `ProductType`. SQL Server threw `RequestError: Invalid column name 'ExportAmnt'`.

### Fix:
1. Updated `backend/routes/orderVolumeSummary.js` to compute `shippedAmount` inline using `ISNULL(v.ExportQty * v.ItemPrice, 0)`.
2. Extracted `productTypeCode` dynamically using `CASE WHEN LEFT(v.ItemNo, 3) IN ('BBS', 'BES', 'BNS', 'BRS') THEN LEFT(v.ItemNo, 3) ELSE 'OTHERS' END`.
3. Verified all 5 endpoints (`sales-monthly-analytics`, `sales-type-analytics`, `sales-weekly-analytics`, `sales-delivery-outlook`, `sales-orders`) returning HTTP 200 with authentic data.

### Prevention & Lessons Learned:
1. **Always verify physical columns on MS SQL Server via `INFORMATION_SCHEMA.COLUMNS` before referencing them in backend query templates.**
2. **When views are updated or simplified, ensure all query projections match the exact column schema.**

## Issue: Bar Charts Showing Gaps Despite barGap={0}
**Date:** 2026-10-01
**Components:** `ProductionSummaryChart.tsx`, `CustomerSalesChart.tsx`, `InfographicSalesTrends.tsx`

### Symptoms:
User reported bars within the same group still had visible gaps even after setting `barGap={0}` on the chart container.

### Root Cause:
The `<Bar>` components had `maxBarSize` props (e.g., `maxBarSize={38}`, `maxBarSize={calculatedMaxBar}`, `maxBarSize={30}`) that capped the width of individual bars. When the available chart width was larger than the total of all max-sized bars, recharts rendered the bars at their max width with empty space between them — making it look like there was still a gap.

### Fix:
Removed all `maxBarSize` props from every `<Bar>` component across the system. Bars now expand to fill the allocated category space naturally and sit flush against each other.

### Prevention & Lessons Learned:
1. **`barGap` alone is not sufficient** — `maxBarSize` can override bar width and create visual gaps even when `barGap={0}`.
2. When standardizing chart spacing, audit **both** the chart container props (`barGap`, `barCategoryGap`) **and** the individual `<Bar>` component props (`maxBarSize`, `barSize`).

## Issue: Recharts `radius` Prop on `<Cell>` Causes TS Errors
**Date:** 2026-10-01
**Components:** `RiskCustomerChart.tsx`, `ProductionForecastChart.tsx`

### Symptoms:
TypeScript compilation errors: `Property 'radius' does not exist on type 'IntrinsicAttributes & CellProps'`.

### Root Cause:
The `radius` prop was being passed to individual `<Cell>` components inside `<Bar>`. In recharts, `radius` is only valid on the parent `<Bar>` element, not on `<Cell>`.

### Fix:
Moved `radius={[0, 0, 0, 0]}` to the parent `<Bar>` component and removed `<Cell>` mapping entirely (since it was only used for radius). Cleaned up unused `Cell` imports.

### Prevention & Lessons Learned:
1. **Recharts type constraints**: `radius` belongs on `<Bar>`, not `<Cell>`. When applying corner radius, always set it on the parent bar element.
2. After removing component usage, always clean up the corresponding import statement.

## Issue: Production Summary Table Avg Row Showing "0" Instead of "-"
**Date:** 2026-10-01
**Component:** `ProductionSummaryTable.tsx`

### Symptoms:
The "Avg.(Day/Pcs)" row in the Production Summary table displayed `0` for months with no data, while all other rows correctly showed `-`.

### Root Cause:
The `renderCell` function had a special `isAvg` parameter that bypassed the zero-check: `if (val === 0 && !isAvg) return '-'`. This was intentionally designed so that average rows would always show a number, but the user found `0` misleading for empty months.

### Fix:
Simplified `renderCell` to a single check: `if (!val || val === 0 || isNaN(val)) return '-'`. Removed all `isAvg` parameter usages. Now all zero values display `-` consistently across the entire table.

### Prevention & Lessons Learned:
1. **Consistent zero-handling**: Use a single rendering function for all cells without special cases per row type. If a row needs different formatting, create a separate formatter rather than overloading a boolean flag.

## Issue: Deep Links Lost After Login & Factory Overview Bound to Root `/`
**Date:** 2026-11-09
**Component:** `App.tsx` (`ProtectedRoute`), `useLoginController.ts`, `fetchWithAuth.ts`, `menuConfig.ts`

### Symptoms:
1. Opening a shared link (e.g. `/po-tracker/po/12345`) while signed out redirected to `/login`; after signing in the user landed on the role home instead of the requested page.
2. When a token expired mid-session, the 401 handler sent the user to `/login` and the working page was lost after re-login.
3. Factory Overview lived at `/`, so the root URL meant both "app home" and "admin-only page". Sales users opening `/` were treated as accessing a forbidden route.

### Root Cause:
- `ProtectedRoute` and `fetchWithAuth` redirected to a bare `/login` without recording the requested location.
- The post-login destination was hardcoded (`admin ? '/' : '/dashboard/customer'`).
- Role home and the Factory Overview page were coupled to the same URL.

### Fix:
- Added `src/utils/authRedirect.ts` as the SSOT for role home, role route guard, and `returnTo` sanitizing.
- `ProtectedRoute` and the `fetchWithAuth` 401 handler now redirect to `/login?returnTo=<path>`; login resolves the destination with `resolvePostLoginPath` (safe + role-permitted, else role home).
- Moved Factory Overview to `/dashboard/overview`; `/` now redirects to the role home. `/login` redirects authenticated users into the app.

### Prevention & Lessons Learned:
1. **Never trust `returnTo` as-is**: allow only same-origin relative paths (reject `//host`, `https://`, backslashes, control characters) to prevent open redirects, and re-check role permission before navigating.
2. **Keep "home" as an alias, not a page**: generic home buttons navigate to `/`, and one function decides the role landing page, so changing the landing page later touches a single file.

## Issue: FBE Order Tracker Deadlock ("lock | communication buffer resources")
**Date:** 2026-11-09
**Component:** `backend/routes/orderTracking.js` (`GET /api/order-tracking/track`)

### Symptoms:
Searching an order in FBE Order Tracker intermittently showed: *"Transaction (Process ID …) was deadlocked on lock | communication buffer resources with another process and has been chosen as the deadlock victim."* It happened mostly while the factory was actively posting send/receive documents.

### Root Cause:
1. One search runs 35 queries (order header + 17 steps × Send/Receive), all **without NOLOCK**, against tables the legacy VB.NET system writes continuously.
2. The lookup column `OrdNo` has no usable index on `dbGeneration`: `OrdHD`/`OrdDT` are heaps with only `IX_*_Dashboard_Fast`, and every `{XX}SenDT`/`{XX}RecDT` has no index (e.g. `PTSenDT` 767k rows). Each query scans whole tables, so it is slow, goes parallel ("communication buffer"), and holds shared locks long enough to collide with writers.
3. The step loop used `catch (err) {}` for every error, so a deadlock inside a step query was swallowed and the step was shown as **Pending (0)** — silently wrong data.

### Fix:
- `WITH (NOLOCK)` on every `/track` read (display-only page; dirty reads are acceptable and a re-search corrects them).
- `queryWithDeadlockRetry`: retry error 1205 twice (200 ms, 600 ms), then return **503** with a friendly "database is busy" message.
- Step loop skips only error 208 (missing table); any other error now fails the request.
- `ordLineNo` validated as numeric → **400** instead of a raw SQL conversion error (500).
- Verified: responses identical to the pre-fix baseline for real orders; old vs new median 0.93 s vs 0.89 s; simulated deadlock/error cases pass. `OPTION (MAXDOP 1)` was measured ~2x slower and dropped.

### Prevention & Lessons Learned:
1. **Never swallow all errors in a data loop**: catch only the specific, expected error code; anything else must surface, or users see confident but wrong data.
2. **Display-only reads on legacy-written tables use NOLOCK** — but never on a read that feeds a write (e.g. PO Tracker remark update).
3. **Measure before adding query hints**: `MAXDOP 1` looked safe on paper but doubled latency on unindexed scans.
4. **Verify documented indexes against the live catalog** (`sys.indexes`) before reasoning about performance — the documented index set was not present.

**Follow-up (2026-11-09):** Global search API (`routes/search.js`, not yet called by any page) moved to `WITH (NOLOCK)` on all OrdHD/OrdDT/GMCust reads. Verified with the same terms before/after: result counts equal, every PO/order row still matches its predicate, deterministic terms identical; latency unchanged (median 1.06 s → 0.95 s). Note: `TOP 10` without `ORDER BY` already made results vary between identical calls before this change.

**Follow-up 2 (2026-11-09):** NOLOCK applied system-wide to display-only reads (92 table references in 7 route files) — excluded: PO Tracker remark read-before-UPDATE, requisition next-number, auth/admin users, SP calls. Verified by calling 42 GET endpoints on old vs new code: 35 identical; 5 differences reproduced by the OLD code against itself (rank ties without tie-breakers, live data changing during the test, floating-point summation order); 1 caused by scan order (`/api/items/salespersons` returns `JESSICA` instead of `Jessica` — same name stored with two casings); 1 pre-existing 500 in both versions (`/api/items/yearly-summary` GROUP BY bug, endpoint unused). Lesson: when inserting table hints with a regex, guard against backtracking onto a table that already has a hint after its alias (`FROM T WITH (NOLOCK) a WITH (NOLOCK)` is a syntax error) and exclude comments and CTE names.

---

## Issue: Order Trends / Order List left out General customers (2026-11-18)

### Symptoms:
- Order Trends with every customer group ticked (the default) showed 2026 qty 3,539,690 instead of 4,993,630 (−29.1% qty, −42.7% amount).
- Order List opened from the **General** row of Customer Report (group mode) showed orders of **every** customer.

### Root Cause:
Both pages sent `customers=` built from `CUSTOMER_GROUPS[].prefixes`. General is not in `CUSTOMER_GROUPS` and has no code list, so:
1. Any selection containing General sent only the named groups' 37 codes → `CustCode IN (...)` dropped every General customer (e.g. A003, Q032, Q036, U319, N082).
2. General alone produced an empty list → no customer filter at all.

### Fix:
- New `getGroupCustomerFilter(groupIds)` in `config/customerGroups.ts`: General selected → `excludeCustomers` (codes of unselected named groups); otherwise `customers`; all/none → no filter.
- `buildSalesFilters` supports `excludeCustomers` → `ISNULL(CustCode,'') NOT IN (...)`.
- Verified (read-only, real handlers, 2026): all groups = no filter (4,993,830); sum of the 7 groups queried one by one = total; General alone 1,453,940; General+N008 = General + N008; N044 unchanged; `/sales-orders` General rows all map to General (1,224 rows, 0 wrong).

### Prevention & Lessons Learned:
1. A "catch-all" group (General) cannot be expressed as an include list — express it as an exclusion, so new customer codes are covered without code changes.
2. When a filter maps UI choices to an API list, test that the groups queried one by one add up to the unfiltered total.

**Same page, second bug (2026-11-18): Order Trends did not reload on Day / Week / date-basis changes or Topbar Refresh.**
- Cause: `loadOverviewData` (`useOrderVolumeSummaryData.ts`) sent `startDate`, `endDate`, `wStart`, `wEnd`, `dateField` but its `useCallback` dependencies held only years + months. The Day preset changes only `dateFrom` / `dateTo`, so the data stayed on the previous period. The Topbar Refresh button only bumps `refreshCounter`, which the page did not read, so nothing reloaded and `isRefreshing` stayed true.
- Fix: those period fields added to the `useCallback` dependencies; `refreshCounter` added to the `useEffect` that runs the load (same pattern as Sales Summary / Customer Report).
- Lesson: when a request is built from an object, every field sent must be a dependency — lint warnings about missing dependencies on data loaders are real bugs.

---

## Issue: Dark Styles Mixed Into the Light Theme After Logout / Login
**Date:** 2026-11-19
**Component:** `pages/login/hooks/useLoginController.ts`, `contexts/ThemeContext.tsx`

### Symptoms:
After logging out of `modern-dark` / `dark-gold` and logging in again, the page used royal-white colors but some controls used their `dark:` styles (e.g. Topbar workspace switcher: near-white text, dark icon tile, gray hover). F5 fixed it. Picking the previous dark theme from the menu did nothing.

### Root Cause:
The login page forced royal-white by editing `body` classes and `localStorage` directly. It did not remove the Tailwind `dark` class (set on `html` / `body` by `ThemeContext`) and did not update the `ThemeContext` state. Logout uses `navigate('/login')` (no reload), so the old dark state and `dark` class survived into the next session.
Verified by rendering the switcher with the built CSS in headless Chrome: royal-white + `dark` class reproduces the screenshot; royal-white alone renders correctly.

### Fix:
The login page calls `setTheme('royal-white')` from `useTheme()`, so state, body classes, the `dark` class and `localStorage` change together.

### Prevention & Lessons Learned:
1. Change the theme only through `ThemeContext` — never edit theme classes or `app-theme` directly.

---

## Issue: SQL Injection Through the Day-Range Dates of Sales APIs
**Date:** 2026-11-21
**Component:** `backend/utils/dateFilters.js` (`buildDateRangeCondition`)

### Symptoms:
Found while reading the code for the Order List fix; no attack was observed. Any signed-in user could put SQL text in `startDate` / `endDate` (for example `2026-03-01' OR 1=1--`) on `/api/dashboard/customer-summary`, `/api/dashboard/sales-orders`, `/api/items/yearly-summary`, `/api/items/:styleNo/yearly-summary` and `/api/items/top-gallery`.

### Root Cause:
The day range is mapped onto every selected year, so the helper writes the dates into the SQL text (`'${startDate} 00:00:00'`) instead of sending them as parameters, and it did not check their format. Years, months and week numbers were already safe (parsed to integers).

### Fix:
`buildDateRangeCondition` accepts only a real calendar date in `YYYY-MM-DD` form (regex + calendar check, strings only) before writing it into SQL; anything else throws an error with `statusCode = 400`. The five routes answer `err.statusCode || 500`. Valid requests return the same results as before (Order List / Sales Summary reconciliation re-run: all pass).

### Prevention & Lessons Learned:
1. Prefer `request.input()`. When a value must be written into SQL text, validate it against a strict format first (integer, whitelist, or exact date pattern).
2. When reviewing a shared SQL helper, check every caller's input path, not only the helper.

---

## Issue: Order List Table Stutters While Scrolling
**Date:** 2026-11-21
**Component:** `components/sales/SalesDenseTable.css`, `pages/SalesCustomerGroupDetail.tsx`

### Symptoms:
Scrolling the Order List table was not smooth, mostly while the mouse moved over the rows.

### Root Cause:
Measured in headless Chrome with the real N098 2026 data (5,922 lines, 30 rows x 27 columns per page), CPU throttled 4x, mouse wheel + mouse movement over the table:
- Every row had an entrance animation that kept its `transform` (`salesDenseRowIn ... both`), and every cell had a 140 ms `transition` on background / color / border. Each hover change while scrolling restarted transitions on 27 cells.
- Result: about 290-305 style recalculations (1.2-1.7 s) and 44-71 frames over 33 ms per test run.
- Layout count during scrolling was 0, so column widths were not the cause.

### Fix:
Removed the row entrance animation (and the `--searching` class that only switched it off) and the per-cell transitions. After the fix: 53 style recalculations (86-117 ms) and 0-14 slow frames per run (3 runs). Also pinned the `OrdNo` column (`sales-dense-table--sticky-first`) so rows stay identifiable when scrolling sideways.

### Prevention & Lessons Learned:
1. Do not animate or transition table rows / cells in large data tables; hover feedback should change instantly.
2. Measure scrolling with mouse movement over the rows, not only with the wheel — hover is what triggers the extra work.

---

## Issue: Every Period Filter Defaulted to 2027
**Date:** 2026-11-21
**Component:** `backend/routes/productionDashboard.js` (`GET /api/dashboard/years`), `hooks/usePeriodSetup.ts`

### Symptoms:
Sales Summary, Customer Report, Top Item Gallery and the other period filters opened on 2027 (in November 2026), and 2021 disappeared from the year list.

### Root Cause:
One order was saved in the legacy system with a mistyped order date: `BBC2617062` (U379, PO `JB26_1613`) has `OrdDate` 2027-01-11 but `DueDate` 2026-12-28. The years API returned every distinct `YEAR(OrdDate)` (newest six), and `usePeriodSetup` uses the newest year as the default base year.

### Fix:
The years API returns only years up to the current server year (`YEAR(OrdDate) <= YEAR(GETDATE())`). The order date itself must be corrected in the legacy system (the web app does not write to the database).

### Prevention & Lessons Learned:
1. Lists built from `DISTINCT` values of user-entered dates need a sanity bound; one bad row can change every page's default.

---

## Issue: PO Tracker Column Resize Lagged Behind the Mouse
**Date:** 2026-11-24
**Component:** `components/dashboard/poTracker/OrderTable.tsx`, `pages/POTrackerAdvanced.tsx`, `components/orderDetail/OrderLineTable.tsx`, `hooks/useColumnWidths.ts`

### Symptoms:
Dragging a PO Tracker column wider felt slow (laggy): the column followed the mouse with a visible delay. The Order Detail line table resized the same way.

### Root Cause:
1. Every PO Tracker cell had `transition: 'all 0.2s'`, so each width change animated for 200 ms on every cell instead of following the pointer. Rows and headers also had background transitions (the same pattern fixed on Order List on 2026-11-21).
2. Each `mousemove` during a drag called `setColWidths`, re-rendering the whole table (e.g. 50 rows x 30+ columns). Every cell also recomputed its pinned `left` offset with `slice/filter/reduce`, and every cell carried `width/minWidth/maxWidth`.
3. `OrderLineTable.tsx` used the same per-mousemove state update.

### Fix:
- Both tables use `hooks/useColumnWidths.ts` (widths on `<col>` + `table-layout: fixed`; during a drag only the `<col>` and the table width change, saved once on release, remembered per user). The hook gained `keys` (visible columns, for tables that show/hide columns) and `stickyKeys` (pinned columns). Order List behaviour is unchanged.
- Pinned `left` offsets: first tried as CSS variables on the `<table>`; measured, this forced a style recalculation of every cell on every frame (13–15 s of style work for one drag at 4x CPU throttle). Replaced with one `<style>` rule per pinned column (`stickyClass(key)` on its cells), so a drag touches only that column's cells.
- Removed `position: relative` and `z-index` from non-pinned cells (each cell was its own stacking context, which made every frame repaint and re-layer the whole table).
- Removed all row/cell/header transitions from the PO Tracker table, the Customer Report Matrix (row entrance animation + 140 ms cell transitions) and the small tables (Factory Overview panels, Top Items Qty, admin pages, BOM Print, DocumentLayout, Stone PO workspace).
- Verified: `tsc` clean, `npm run lint` 0 errors (same 22 pre-existing warnings as HEAD), production build passes.
- Measured in headless Chrome (Playwright, 1920x1080, 50 rows x 29 columns, mocked API with synthetic rows — no backend or DB access), 80-step drag:

  | Scenario | Before (HEAD) | After |
  |----------|---------------|-------|
  | Drag a normal column, 4x CPU throttle | script 32 s, 162 slow frames (>33 ms) | script 76 ms, style 0.42 s, 84 slow frames |
  | Drag a normal column, normal CPU | 83 slow frames | 5 slow frames, max 42 ms |
  | Drag a pinned column, normal CPU | 83 slow frames, max 142 ms, style 3.2 s | 82 slow frames, max 50 ms, style 0.6 s |
  | Scroll + hover, 4x CPU throttle | 71 slow frames | 28 slow frames |

- Remaining cost (accepted 2026-11-25): while dragging, cells to the right of the column move, so the browser repaints ~1,450 cells per frame (~20–25 ms), plus layer work for ~300 pinned cells. Removing borders, backgrounds, text or images one at a time did not change it noticeably. Options if it becomes a problem: a guide-line preview applied on release (no repaint while dragging), or fewer pinned columns.

### Prevention & Lessons Learned:
1. Never put `transition: all` on table cells — it also animates widths.
2. Resizable columns must use `useColumnWidths`; never set React state on every mouse move for a drag.
3. Do not drive per-cell values from a CSS variable on a large ancestor during a drag — changing it re-styles every descendant. Use a class + one stylesheet rule.
4. Do not give every cell `position`/`z-index`; only sticky cells need them.
5. Rule added to `claude.md` → Frontend Rules → "Data Tables — Performance".

---

## Issue: Customer Report Matrix KPI Put MLT Sales Under General
**Date:** 2026-11-25
**Component:** `frontend/src/hooks/useCustomerReportData.ts` (`groupKpis`)

### Symptoms:
On Customer Report Matrix in By Group mode, the MLT Group KPI card showed $0.00 and the General card showed General + MLT (e.g. $15,736,540.66 vs $13,809,838.00 in the table; the difference equals the MLT row total). The table itself was correct. By Customer mode was correct.

### Root Cause:
`groupKpis` found each row's group with `getCustomerGroupId(row.id)`, which matches customer-code prefixes. In By Group mode `row.id` is the group id, not a customer code. N008, N044, N051 and N098 worked by accident (their group id is also one of their prefixes); `MLT` matches no prefix (MLT customers are U411–U426), so it fell through to General.

### Fix:
In By Group mode the row id is used directly as the group id; the prefix lookup is used only for customer rows (`aggregationMode` added to the memo dependencies).

### Prevention & Lessons Learned:
1. `getCustomerGroupId()` takes a customer code only. Never pass a group id to it.
2. When a summary is rebuilt from table rows, check what the row id means in every aggregation mode.

---

## Issue: Customer Report Matrix Day View Total Row Showed 0
**Date:** 2026-11-25
**Component:** `frontend/src/components/report/CustomerReportTable.tsx`

### Symptoms:
In the Day view (Period preset Day) every day cell of the Total row showed 0, while the rows above had values. The Week view "no customers" row also spanned the wrong number of columns when Growth columns were shown.

### Root Cause:
Each view had its own copy-pasted header, body and footer markup. The Total row was summed from a fixed list of keys (months, quarters, weeks, year totals); the day keys (`<year>_D_<MM-DD>`) were never summed. The Week view empty-row `colSpan` left out the Growth columns.

### Fix:
Found during the 2026-11-25 matrix redesign. All views are now built from one column list (`buildColumns`); the body, the Total row and the empty row read the same list, and the Total row sums every field a column uses. The unreachable Quarterly branch was removed (no Period preset selects it).

### Prevention & Lessons Learned:
1. When one table has several views, build them from one column list instead of copying markup per view.
2. A Total row must sum the same fields the body shows, taken from the same column definitions.

---

## Issue: Customer Report Matrix Total Row Text Overlapped
**Date:** 2026-11-26
**Component:** `frontend/src/components/report/CustomerReportTable.tsx`

### Symptoms:
In the Year view with 2+ years, the numbers in the pinned Total row at the bottom of the table overlapped with the numbers of the rows scrolling behind it, mostly in the Growth columns.

### Root Cause:
The Total row is sticky (`bottom: 0`) over the scrolling rows. Growth cells set their own inline background from `GrowthHelpers.tsx`; when the tint was `transparent` (or a see-through color-mix), it replaced the opaque footer background, so the rows behind showed through the text.

### Fix:
`growthCellStyle()` makes Total row growth cells opaque: the tint is laid over the header background (`linear-gradient(tint, tint), var(--matrix-header-bg)`), and a transparent tint keeps the CSS footer background.

### Prevention & Lessons Learned:
1. Every cell of a sticky row must have an opaque background; never let an inline style replace it with a transparent one.
2. Check pinned rows while the table is scrolled, not only at the top.

---

## Issue: Order List Counted Inactive Customers, Matrix Did Not
**Date:** 2026-11-26
**Component:** `backend/routes/orderVolumeSummary.js`

### Symptoms:
The Order List opened from a Customer Report Matrix group could show a higher total than the Matrix number it was opened from.

### Root Cause:
`/api/dashboard/customer-summary` (Matrix) keeps only active customers (`ISNULL(CustStatus, 'Y') = 'Y'`); `/api/dashboard/sales-orders` (Order List) had no such filter, although its header comment said it used the same filters. Orders of closed customers were counted only in the Order List.

### Fix:
`/api/dashboard/sales-orders` now adds `AND ISNULL(v.CustStatus, 'Y') = 'Y'` (read-only, no database change), and the comment states the rule.

### Prevention & Lessons Learned:
1. A drill-down must use exactly the filters of the number it explains; compare the WHERE clauses, not the comments.
2. Check a drill-down by opening it from a Matrix cell and comparing the totals.

## Issue: Order List Mixed the Matrix Compare Year Into Its Totals
**Date:** 2026-11-27
**Component:** `components/report/CustomerReportTable.tsx`, `pages/SalesCustomerGroupDetail.tsx`

### Symptoms:
With Compare 2025 on in the Customer Report Matrix, clicking a group / customer name opened the Order List with both 2026 and 2025. Its Ordered Amount (then "Sales Amount") was the two years added together and matched no Matrix number.

### Root Cause:
The name link copied the Matrix query as is, including `years=2026,2025`; the compare year is only for the Matrix side-by-side view.

### Fix:
The name link now sends the main (newest) year only. The Order List has a `Year` dropdown (one year at a time) to see another year, and the KPI is renamed `Ordered Amount` (ordered value, not shipped).

### Prevention & Lessons Learned:
1. A drill-down link must carry one comparable scope; do not pass on comparison settings that only make sense in the source view.

## Issue: Customer Report Matrix Day View Showed No Daily Numbers
**Date:** 2026-11-27
**Component:** `backend/routes/customerReportMatrix.js`, `frontend/src/hooks/useCustomerReportData.ts`

### Symptoms:
With Period = Day (e.g. 01/07/2025 - 31/07/2025) the Matrix showed the Total, but every day column (1 Jul, 2 Jul, …) was empty, with Order Date and with Due Date. Sales Summary showed numbers because it only shows totals.

### Root Cause:
Two gaps, both there since the first commit:
1. `/api/dashboard/customer-summary` grouped by year, month and week only; it never returned `daily` / `dailyQty`.
2. `useCustomerReportData` wrote day values to `${year}_D1`…`D31` (day of month), but the Day columns read `${year}_D_MM-DD`.

### Fix:
1. With `startDate` + `endDate` the query adds `DAY(date)` to the temp table and one more read-only recordset (customer, year, month, day totals); the route returns `daily` / `dailyQty` keyed `'MM-DD'`, using the selected date basis. No database change.
2. The hook reads those values for each displayed day into `${year}_D_MM-DD`.
Checked on live data (July 2025 vs 2024, both date bases): the daily values of every customer add up to its Total, amount and qty.

### Prevention & Lessons Learned:
1. When a view reads row keys, check that the producer writes the same keys; a column that is always empty is easy to miss when the Total looks right.

## Issue: Sales Summary and Matrix Showed $0 for a Day Period Opened From a Link
**Date:** 2026-11-27
**Component:** `frontend/src/hooks/usePeriodSetup.ts`

### Symptoms:
Opening `…?years=2025&preset=day&dateFrom=2025-07-01&dateTo=2025-07-31` showed $0.00 for every group on Sales Summary (KPI cards and chart). Picking Day right after Year looked fine; picking it after a Month choice gave partial totals.

### Root Cause:
The API returned July correctly, but the pages add up the monthly values over the committed `selectedMonths`. Day (and Week) never set `selectedMonths`: from a link it became the current month (November), after Year it stayed January–December, after Month it stayed that month. July data summed over November = 0.

### Fix:
`committedMonths()` in `usePeriodSetup.ts`: Day and Week always commit all 12 months (Apply, `applyChanges` and loading from the URL), since the API already filters by the date range / weeks. No backend or database change. Sales Summary's unused `presets` override was removed (the panel always offers Year / Month / Week / Day).

### Prevention & Lessons Learned:
1. When the server already filters a period, the client must not filter it again with a second, independent selection.

---

## Issue: PO Tracker Row Photo Not in the Order Detail (2026-11-27)

### Symptoms:
On the PO Tracker list the photo of a row often showed an item that was not in the Order Detail opened from that row. Rows of one PO split by metal / ship-to / due date all showed the same photo.

### Root Cause:
`GET /api/orders` picked the photo with `MIN(d.ItemNo)` grouped by `PONo` over every order with that PO number (any metal, ship-to, kind, due date, older orders reusing the PO number). The Detail page shows only the row's own orders, by OrdNo then OrdLineNo.

### Fix:
`routes/poTracker.js`: one read-only SELECT returns the first ItemNo (by OrdLineNo) of each order of those POs (`ROW_NUMBER() OVER (PARTITION BY OrdNo ...)`); after grouping, each row takes the item of its smallest OrdNo that has one, which is the first line of its Detail. Checked on live data (read-only): 25/25 orders matched the Detail's first line; the old rule differed on 24 of them. No SP or database change.

### Prevention & Lessons Learned:
1. A representative value for a grouped row must come from the same records the drill-down shows, with the same sort.

---

## Issue: PO Tracker PO2 Missing or Not Searchable (2026-11-30)

### Symptoms:
The PO filter could not find a PO2, and rows that merge several orders showed one PO2 or none (N098 "PM SAMPLE", 41 orders, PO2 empty).

### Root Cause:
The PO filter matched only PONo and OrdNo. `PC_Show_OrdTrack_Sum_*` returns a single `EXNo` per row even when the row's orders have different PO2 values.

### Fix:
The filter and the page search also match `EXNo`. `routes/poTracker.js` reads `OrdHD.EXNo` per order in the existing row-photo SELECT (read-only, by PONo) and joins every PO2 of the row. Live check (All dates, 1,347 rows): 7 rows changed, every other PO2 unchanged; photos and timing unchanged. "Group PO By ShipTo" rows still use the SP value (open item: a per-OrdNo read would scan OrdHD).

### Prevention & Lessons Learned:
1. An SP that aggregates rows may drop per-order text fields; check the field against the base table before filtering on it.

---

## Issue: PC_Show_OrdTrack_Sum_All Still Has @Status on the Live DB (2026-11-30)

### Symptoms:
PO Tracker "All Dates" showed orders from any year, "Group PO By ShipTo" rows, and never any closed order. The SP the team had saved (2 parameters, Order Date filter) did not match what the page returned.

### Root Cause:
On 2026-09-25 the PO Tracker SPs were altered to take a 3rd parameter `@Status`, which broke the legacy VB.NET app. The team lead restored `_OrdDate`, `_DueDate`, `_CustDueDate` and `_FinDate` (16:56–16:57) but not `_All`, which is still the 13:14 version: `@Status Varchar(20) = 'pending'`, no date filter, N044 added. Read-only checks: parameters from `sys.parameters`, text from `OBJECT_DEFINITION`; the four restored SPs match `backend/sql/_baseline/*.sql` exactly, `_All` does not (22,534 characters live vs about 6,600 in the baseline file).

### Fix:
The web project prepared `docs/dba/sp-all-restore-2026-11-30.sql` (baseline body) and `docs/dba/sp-all-rollback-current-2026-11-30.sql` (exact previous version, for undo); the team ran the restore in SSMS on 2026-11-30 10:14. Read-only check: all 5 SPs now have 2 parameters and match `backend/sql/_baseline/*.sql`; the list route returns "All Dates" normally. The legacy VB.NET app does not call `_All` (its call is commented out), so only the web was affected. Details in `docs/database/baseline-and-indexes.md`.

### Prevention & Lessons Learned:
1. After restoring SPs, compare every live definition with the saved baseline (`OBJECT_DEFINITION` vs `sql/_baseline`) and check `sys.parameters`, not only the ones that broke.
2. An SSMS "Script As" header shows when the script was made, not which server it came from; check `@@SERVERNAME` and `modify_date`.

---

## Issue: PO Tracker "All Dates" Counted PO Totals Again and Mixed Customers (2026-12-01)

### Symptoms:
With Date = All Dates, one PO split into several rows (different Cust Due, ship-to or customer) showed the same quantities on every row, e.g. N098 `SP27` Replen: three rows of -107,558 pending; Total Qty for 2024–2027 was 68.2 M. The Order No. list of a row held other customers' orders, e.g. N082 `BBI2600369` in the N098 `SU27` row, while the row's Detail (by customer) did not. The legacy app shows six identical `SU27` rows for Order Date; the web's other date types were already correct.

### Root Cause:
`PC_Show_OrdTrack_Sum_All` aggregates `OrdDT` by `PONo, OrdKind, OrdMat` and builds the Order No. list by the same three keys, without customer, Cust Due or ship-to. The other four SPs group by `CustCode, CustDueDate, PONo, OrdKind, OrdMat, CustMultiAddr`. The web grouping took one SP row's totals per row, so the PO total landed on every row of that PO.

### Fix:
`routes/poTracker.js` `recountAllDatesRows`: for `_All` only, one read-only SELECT (`OrdHD` LEFT JOIN `OrdDT`, NOLOCK, same Order Date range and prefix set as the SP) returns the line sums per order; Node rolls them up per row key and replaces the row's quantities and Order No. list. The SP is not changed. Live check (2024-01-01 → 2027-12-31): Total Qty 68,204,970 → 16,195,508; other-customer orders in Order No. 1,285,022 → 0; `SP27` Replen now 101,608 + 5,270 + 680 (= the old 107,558 total); `SU27` Replen 15,154 like the legacy row. 57 groups still show equal quantities on two rows, all with different orders (same size by chance). The extra read takes about 1.6 s.

### Prevention & Lessons Learned:
1. When one SP of a family groups by fewer keys than the others, compare the totals row by row, not only the row count.
2. Check that a row's Order No. list and its Detail page return the same orders.

## Issue: Sales Summary / Matrix total did not match the legacy yearly report
**Date:** 2026-12-18
**Component:** `routes/customerReportMatrix.js`, `VW_Web_SalesAllOrders`, Sales Target mail

### Symptoms:
The legacy VB.NET "Yearly Sales Summary By Customer" showed 33,561,289.55 USD for 2026; the web showed 33,590,628.91 USD (All orders view). I had told the user the new view "matches the legacy system exactly" after checking only 1 to 18 Dec 2026.

### Root Cause:
The legacy report sums the order header total `OrdHD.SumOrdExchAmnt` once per order and does not exclude cancelled orders. The web summed the line amount `ISNULL(ItemExchAmnt, ItemAmnt)` over the lines and the view dropped cancelled orders. In 2026, 79 of 21,796 orders have a header total different from their line sum (net about -34,169 USD), and one cancelled order (BBC2601303, 4,830.00) is counted by the legacy report. A one-month check had hidden both.

### Fix:
The owner created `VW_Web_SalesAllOrdersHD` (one row per order, header total, cancelled included, no PO filter). Amount of `/api/dashboard/customer-summary` and the Friday sales-target mail now read it; quantity and Top Item still read the lines. The Orders with PO / All orders switch and the Order List page (its line totals could not match) were removed. `node scripts/test-sales-view.js` checks the view, the handler and the 2026-12-17 legacy reference (33,561,289.55 USD, 22,443 orders).

### Prevention & Lessons Learned:
1. Compare a new number with the legacy screen over a whole year and per customer, not one month, before saying it matches.
2. When two totals should be equal, find the one order that differs (here a cancelled order and orders whose header and lines disagree) instead of accepting a small gap.

## Issue: Approve Date mail missed most orders (noon mail held 1 order, the legacy mail 55)
**Date:** 2026-12-18
**Component:** `services/approveOrdersService.js`, `jobs/approveDateJob.js`, `jobs/approveLedger.js`

### Symptoms:
The 12:00 mail of 18 Dec 2026 carried 1 order (36 pcs, $183.60). The legacy hand-made mail "SSA_PO_01_Order Approve Daily" sent at 12:04 carried 55 orders (25,359 pcs, $174,602.16, 3,850.69 g). The 55 orders were in the database with `ProAppvStatus = 'Y'` and `OrdHD.CreateDate` 13:01:11, an hour after the legacy mail was sent. Earlier, the 22 orders the manager approved on 15 Dec evening had `CreateDate` 16 Dec 08:43.

### Root Cause:
The job picked orders by `OrdHD.ProAppvStatus = 'Y'` and a time window on `OrdHD.CreateDate`. Both are the wrong clock. The legacy mail is made right after Sales finishes approving (`PCCAudit` type `SAP`, 11:51-12:02) and before the manager approves (type `MAP`, 13:01-13:02, the moment the order is copied into `OrdHD` and `CreateDate` is written); Production approves later still. `CreateDate` is also rewritten when a batch is approved again (an ADMINISTRATOR approved 22 orders a second time on 16 Dec 08:43), so an order can land in the wrong day.

### Fix:
Orders are read from `OrdRecHD` (`SalesAppvStatus = 'Y'`, `SalesAppvDate` from the previous working day) and a small ledger file (`data/approve-date-ledger.json`) remembers the order numbers already mailed, so every order goes out once and an order that missed a round goes out in the next. Orders whose Sales approver is Sales Assistant or ADMINISTRATOR (BBI/BBD one-click orders, all three steps within a second) are left out like the legacy mail. Checked with SELECT only against the legacy mails of 10, 15, 16, 17 and 18 Dec 2026 (orders, pieces, dollars and silver weight exact; this also explained the old 9.35 g silver gap of 16 Dec).

### Prevention & Lessons Learned:
1. Find out WHEN the old process runs in its own workflow (here the audit table `PCCAudit` has every approval with its time) before choosing a time window.
2. A time stamp written by the legacy program (`CreateDate`) can be rewritten; do not use it to decide which batch an order belongs to. Remember what was sent instead.
3. When a new rule is claimed to match, compare it over several days, orders AND amounts AND weight, and look at the orders that differ.

## Issue: Silver Run now panel read Kitco and the database every second
**Date:** 2026-12-22
**Component:** `frontend/src/components/dashboard/autoJobs/SilverRateManualRun.tsx`

### Symptoms:
While the Silver Rate card was open on the Auto Jobs page, `GET /api/admin/auto-jobs/silverRate/peek` ran once a second: one Kitco request and one `Info_UpMatCurr` SELECT per second.

### Root Cause:
The page clock ticks every second and re-renders the cards; the card passes a new `onPeek` function on every render. The panel's `loadPeek` depended on `onPeek`, and an effect ran `loadPeek` whenever it changed. The Sales Target and Approve Date panels already kept `onPeek` in a ref; the silver panel did not.

### Fix:
`onPeek` is kept in a ref (as in the other two panels): the panel reads once when it opens and again only on the refresh button.

### Prevention & Lessons Learned:
1. A callback prop from a parent that re-renders on a timer must not be an effect dependency; keep it in a ref.
2. When one copy of a component is fixed, fix its copies too (the three Run now panels were near copies).

## Issue: Test mails reached the real readers
**Date:** 2026-12-22
**Component:** `backend/jobs/*Job.js`, `backend/routes/autoJobs.js`, `backend/scripts/test-silver-mail.js`

### Symptoms:
The test route sent the test mail to every real recipient of the job, and a script run with `--to=` still copied the job's real CC and BCC (the overrides were merged field by field into the job's lists). Only the `[TEST]` subject mark told readers it was a test.

### Root Cause:
Each job built its own recipient lists as `{ ...jobConfig, ...overrides }`, written four times by different sessions, so there was no single rule for a test.

### Fix:
One rule in `jobs/jobConfig.js` (`recipientsFor`): a test mail goes only to the test address (`testTo` in the config or `--to=`), cc and bcc empty, refused without an address. The `[TEST]` mark was removed (decided 2026-12-22), so a test mail is the real mail. The duplicated helpers, colours and send code were moved to shared files at the same time; every mail was compared byte for byte before and after (identical).

### Prevention & Lessons Learned:
1. Safety rules that every job needs (who gets a test) belong in one shared function, not in each job.
2. Before merging copied code, snapshot every output with fixed data and compare after each step.

## Issue: A Run now press and the scheduled silver round both sent a mail
**Date:** 2026-12-23
**Component:** `backend/jobs/scheduler.js`, `backend/routes/autoJobs.js`, `backend/jobs/silverRateJob.js`

### Symptoms:
Kitco published the 08:00 bar only at about 08:03, so the 08:00 attempt failed and waited for its retry (every 5 minutes then). At 08:03 the owner pressed "Save and send mail": a mail with 41.52 and a database row 41.52. At 08:05 the retry ran as if nothing had happened: a second mail (41.41, the 08:00 bar) to the same 13 addresses, and its save was skipped because the day already had a row. So the last mail matched no row, and the card showed only the schedule's run (the press was visible only in the backend terminal). A second row (41.48, one minute later) was not written by the backend (the log shows one press and one save); the database cannot tell who wrote it (same `Modify_User`).

### Root Cause:
The Run now route called `job.run()` directly. It had its own 20-second cooldown but no link to the scheduler: no shared lock, and it never wrote the round's state, so the scheduler still saw "retrying" and ran the round again. A press at the moment of a retry could also run at the same time as the round.

### Fix:
`runManual()` in `jobs/scheduler.js` (called by the route) for a job that has `manualRunEndsRound` (the silver rate job; other jobs run as before):
1. One lock (`running`) shared with the scheduler: a press during the scheduled round gets 409; the tick leaves the job alone while a press works.
2. A press that really did its work (the mail server accepted the mail, or the row was written) at or after the round time ends the round: status `ok` with the real steps (steps the press did not do show `skipped`, a failed save shows `failed`), the mail server answers, the price and the message `Run now "<button>" by <user> at HH:MM: ...`. The retry then finds the round ok and sends nothing.
3. A press before the round time, a skipped or failed press, or a press whose price is not from today never ends the round. A press when the round is already ok is an extra run (history line only).
4. Every press that worked adds one history line.
Checks: `scripts/test-manual-run.js` (15 checks, fake jobs, temp state file). Silver `retryEveryMinutes` is 1 in the real config.

### Prevention & Lessons Learned:
1. Two ways to run one job (a button and a timer) need one lock and one record of "done today".
2. A "done" mark must come from the real result (mail accepted, row written) and show the real steps, never from a blank flag.
3. The database cannot tell a person from the job (same user). Keep one writer per day: while staff also key the morning rate, a second row and a different number in the mail are expected and no code here can stop it.

## Issue: Saving one order remark could erase the remarks of other departments
**Date:** 2026-12-29
**Component:** `backend/routes/poTracker.js` (`POST /api/orders/remarks`), `frontend/src/components/orderDetail/LineDetailDrawer.tsx`

### Symptoms:
Found by a code audit, not reported by a user. With an order page open since the morning, saving the Receive remark also put the old text of the other six remarks back. A Pack remark typed in the meantime (on the web or in the legacy program) was gone, with no warning. The audit log has no remark save from the web between 2 Nov and 29 Dec 2026, so no real text was lost.

### Root Cause:
The drawer sent all seven remarks as they were when the page was opened, and the server wrote all seven columns on every save. A field missing from the request was written as an empty text.

### Fix:
1. The server writes and logs only the remark fields that are in the request (names and columns from a fixed list, texts as parameters). An empty text clears a remark; a request with no remark gets 400.
2. The drawer sends only the remarks that were changed.
3. The server was changed first. A new page on the old server would have emptied the six fields it no longer sends.
4. The drawer hands the saved line itself back to the page instead of a copy. Before, a second save in the same drawer was not shown when the line was opened again.
Checks: `scripts/test-order-remarks.js` (7 checks, fake database and audit log; the first one fails on the old code).

### Prevention & Lessons Learned:
1. A form over a row that several people write must send only what the user changed, and the server must leave the other columns alone.
2. "Missing" and "empty" are different: a missing field must never be written as an empty text.
3. When a request gets smaller, change the server first and make sure the new version is running before the page.
