# Auto Jobs (Scheduled Mail)

Security & Audit > Auto Jobs (`/admin/auto-jobs`, admin only). Runs inside the backend process. Database use: SELECT only for the mail charts and the Approve Date orders, and an optional rate save (INSERT + UPDATE) that is **off by default and allowed on the ITSP test server and the CLLDBS production server only**.

## What it does

| Job | Status | What happens |
|-----|--------|--------------|
| `silverRate` | Live | Every day at 08:00 Thai time the backend reads the Silver price (USD/oz) from Kitco and emails it. Skips Saturday and Sunday (Kitco has no bars). The mail also carries three charts, **1 Week Silver** (last 7 Mon-Fri dates, no weekend slots), **this month** (title like `Dec 2026 Silver`; x axis is day 1 to the last day of the month, the line stops at the latest data day) and **1 Year Silver** (calendar axis) (London Fix, last entry of each day, from `CostDB.dbo.Info_UpMatCurr`). The job can also save the rate to the database (see "Save rate to database" below); it is **off by default**. |
| `approveDate` | Built, **off until you add its block** to `config/autoJobs.json` | Two rounds a day (`times`, e.g. 12:00 and 18:00 Thai). Each round emails the orders Production approved since the previous round: summary strip + one band per customer with its orders, 8 per row (Order No with its amount below). Read only (SELECT on `OrdHD`). See "Approve Date mail" below. |

## Where to change things (quick table)

| I want to... | Edit this | Restart backend? |
|--------------|-----------|------------------|
| Change To / CC / BCC | `backend/config/autoJobs.json` → `jobs.silverRate.to / cc / bcc` | No (file is read on every run) |
| Change the send time | `backend/config/autoJobs.json` → `jobs.silverRate.time` (`"HH:mm"`, Thai time). Approve Date: `jobs.approveDate.times` (list, e.g. `["12:00", "18:00"]`) | No |
| Change Approve Date To / CC / BCC | `backend/config/autoJobs.json` → `jobs.approveDate.to / cc / bcc` (its own lists, not the silver ones) | No |
| Change which order prefixes are left out of the quantity and amounts | `jobs.approveDate.excludeFromTotals` (default `["BBT"]`) | No |
| Change which order prefixes are left out of the quantity only | `jobs.approveDate.excludeFromQty` (default `["BBP"]`) | No |
| Send a mail even when a round has no orders | `jobs.approveDate.sendWhenEmpty: true` (default false = skip, no mail) | No |
| Change the Approve Date mail layout / subject | `backend/jobs/approveDateJob.js` (`buildEmail`) | Yes |
| Change which orders a round takes | `backend/services/approveOrdersService.js` (query) and `backend/jobs/approveWindow.js` (windows) | Yes |
| Change retry / give-up time | `backend/config/autoJobs.json` → `retryEveryMinutes`, `giveUpAfterMinutes` | No |
| Pause one job | `backend/config/autoJobs.json` → `"enabled": false` | No |
| Allow another mail domain | `backend/config/autoJobs.json` → `allowedDomains` | No |
| Turn the whole scheduler on/off | The **Scheduler switch** on the Auto Jobs page (admin) | No |
| Change the scheduler's default (used when no choice is saved) | `backend/.env` → `AUTO_JOBS_ENABLED=true/false` | **Yes** |
| Show / hide the "data is being tested" banner for non-admin users | `backend/.env` → `SYSTEM_TEST_NOTICE=true/false` (text: `SYSTEM_TEST_NOTICE_TEXT`) | **Yes** |
| Change the sender name shown to the readers, per job | `backend/config/autoJobs.json` → `jobs.silverRate.fromName`, `jobs.approveDate.fromName` (the address stays `MAIL_FROM`; empty or missing = the name inside `MAIL_FROM`) | No |
| Change the sender, mail server or password | `backend/.env` → `MAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_AUTH` | **Yes** |
| Change the mail subject / body | `backend/jobs/silverRateJob.js` (builds subject, html, text) | Yes |
| Change the price source | `backend/services/silverPriceService.js` | Yes |
| Change which rows / value the charts use (table, which row of the day, window) | `backend/services/silverHistoryService.js` | Yes |
| Turn the database save on/off, allowed hosts, rounding offset, Modify_User | `backend/config/autoJobs.json` → `jobs.silverRate.dbWrite` | **Yes** (read on every run) |
| Change what the database save writes | `backend/services/silverRateDbService.js` | Yes |
| Change the chart look (size, colours, axis labels) | `backend/services/chartImage.js` | Yes |
| Add / rename a chart in the mail | `CHART_SPECS` in `backend/jobs/silverRateJob.js` | Yes |
| Change the mail width / column split | `LEFT_WIDTH`, `RIGHT_WIDTH`, `SINGLE_WIDTH` in `backend/jobs/silverRateJob.js` | Yes |
| Change the page layout | `frontend/src/pages/admin/AutoJobsPage.tsx` and `frontend/src/components/dashboard/autoJobs/` | No (Vite reloads) |
| Change the Preview sample data (page opened with `?preview=1`) | `frontend/src/config/autoJobPreview.ts` (sample only, never sent) | No |

`backend/config/autoJobs.json` is **not in git** (real addresses). A template is `backend/config/autoJobs.example.json`; copy it on a new machine.
`backend/.env` is **never committed**. Keys are listed in `backend/.env.example`. Fill `SMTP_PASS` yourself.

## Approve Date mail

Job id `approveDate`, label "Approve Date Mail". Built to replace the legacy mail `SSA_PO_01_Order Approve Daily`.

- **Config block** (same file, own recipients and times): `{ "enabled": true, "times": ["12:00", "18:00"], "to": [...], "cc": [...], "bcc": [...], "retryEveryMinutes": 5, "giveUpAfterMinutes": 120, "excludeFromTotals": ["BBT"], "sendWhenEmpty": false }`. The template is in `autoJobs.example.json` (it is `enabled: false` there). The real file is not in git: add the block by hand. Recipients are plain `@clljewelry.com` addresses.
- **Two rounds:** `times` replaces `time`. Every round has its own state entry (`approveDate#1200`, `approveDate#1800`), its own retries and its own history row (the history table has a **Round** column). A job with one `time` (silver) is unchanged.
- **Which orders (window):** an order belongs to the round whose window holds its `OrdHD.CreateDate` (the legacy approval writes one `CreateDate` time stamp per approval batch; `ProAppvDate` has no time). Round windows are chained: morning = from the last round time of the previous working day up to 12:00; evening = 12:00 up to 18:00. Sunday has no approvals (no mail; Monday starts at Saturday's last round time). Only orders with `ProAppvStatus = 'Y'`.
  - **An order stamped after the last round time of the day goes to the next working day's first round.** On 10 Dec 2026 the approval batches were stamped 12:13 and 18:23, so rounds at exactly 12:00 / 18:00 would send them the next round. Set the times a little later (for example `["12:30", "18:30"]`) if the mail must carry them the same day.
- **Mail:** subject `SSA_PO_01_Order Approve Daily <D Month YYYY>`; no greeting line (decided 2026-12-17); heading `ออเดอร์ Approve Date <D Month YYYY> (รอบเช้า 12:00 PM | รอบเย็น 06:00 PM)` (the round time from `times`, 12-hour clock: noon is 12:00 PM; a manual run shows the time of the run); summary strip of 5 cells (Total Order, Total Quantity, Total Amount $, Total Amount €, Total Silver Weight g); then one band per customer (big customer code, then `Total Order` n Order, `Total Quantity` PCS, `Total Amount` $ and `Total Silver Weight` g of that customer, labels in bold dark grey, numbers in a clear blue, deeper blue band, decided 2026-12-18; the silver weight leaves out BBT like the other totals) with all its orders under it, 8 per row, order number with its amount below; **every order amount is in dollars** (`8,486.88 $`, an EUR order shows its USD value, so the rows of a customer add up to the customer's Total Amount; BBT rows are listed but not counted), and every sign or unit (`$`, `€`, Order, PCS, g) comes **after** the number, in the mail and the strip (decided 2026-12-18); a thin vertical line closes every order, the last order of a customer too (decided 2026-12-18), empty cells stay blank. The list is short on purpose (about 9 rows instead of 35). Orders with an excluded prefix (BBT) stay listed (no mark after the order number, decided 2026-12-18; the note under the list says they are left out) but are not counted in the customer band. The mail is a full-width report on a white page, left aligned (no centered card, decided 2026-12-17): a navy title band, the summary strip under it, then one tinted header row per customer with its orders 8 to a row, all inside one thin border; units sit after the value in the summary strip, all the same size (16px next to a 20px number) and the number in blue. Table layout and inline styles only, no images (Outlook desktop). Customers appear by **code only**.
- **Totals:** `Total Order` counts every order. Quantity and amounts leave out the prefixes in `excludeFromTotals` (default BBT = goods returned by customers); this reproduces the legacy mail of 10 Dec 2026 (29 orders, 9,004 pcs, $134,987.55, 0.00 €; the 5 BBT orders hold 314 pcs and $3,343.86). `$` = `SumOrdExchAmnt` (the amount in USD), `€` = `SumOrdAmnt` of the orders with `CurrCode = 'EUR'`. A note under the list says how many orders were left out (no mark on the orders). Prefixes in `excludeFromQty` (default BBP = pre-production orders) are left out of Total Quantity only: they stay in the list (no mark on the orders), in Total Order, in the amounts and in the silver weight. Checked against the legacy mail of 16 Dec 2026: 41 orders, 3,660 pcs, $23,113.10 (the 5 BBP orders hold 1,738 pcs). Total Silver Weight of that mail was 1,246.71 g against 1,256.06 g here (9.35 g = one line, BBC2619705 line 5); the cause is not known.
- **Total Silver Weight (g):** sum of `ItemQty x SilverWeight` over the lines with `ItemMat = 'S'` (silver items; brass `B` lines are not counted) of the orders of the round, leaving out the same prefixes as the quantity (BBT). It is read from `OrdRecDT` (the table before approval, found by order number, one `SELECT ... SUM ... GROUP BY OrdNo`, `WITH (NOLOCK)`, 500 order numbers per query), because that is what the legacy approve form reads. It is not read from `OrdDT` first: when the legacy program approves an order it does not copy `SilverWeight`, it re-reads it from the item master (`Item_Head.Silver_Wt`), so `OrdDT` can be higher (15 Dec 2026 morning: `OrdDT` 98,727.77 g, `OrdRecDT` 95,620.78 g = legacy mail; evening: 586.20 g vs 560.83 g = legacy mail). An order with no silver line in `OrdRecDT` falls back to its `OrdDT` lines. Checked against the legacy mails: 95,620.78 g and 560.83 g (15 Dec 2026), 811.90 g (17 Dec 2026), all exact.
- **Empty round:** skipped, no mail (status Skipped). `sendWhenEmpty: true` sends an empty mail instead.
- **Run now panel:** window from the last round time until now, a report like the mail (summary strip of 5 cells, then one band per customer with its orders 4 per row; the panel still marks them with `*` / `†`, the mail does not; customer code and group only), Preview mail and **Send mail now** (asks first; it also takes orders the next scheduled round would take). Nothing is saved.
- **Database:** SELECT only on `dbGeneration.dbo.OrdHD WITH (NOLOCK)`, parameterized, one query per round; totals and grouping are calculated in Node. No write, no stored procedure.
- **Check without sending:** `node scripts/test-approve-date.js` (logic checks) and `node scripts/test-approve-date.js --db` (reads the open window, SELECT only).

## Recipient rules

- Only company addresses are accepted (`allowedDomains`, now `@clljewelry.com`). Another domain makes the run fail with a clear message.
- At least one `to` address is required. Addresses are lower-cased.
- Mail sent by a script does not appear in the sender's **Sent Items**. Put a mailbox in `bcc` as proof of sending (now `itprogram3`) and look in its Inbox.
- "Accepted" in the history table means the mail server took the mail. It does not mean delivered or read.

## `.env` keys

| Key | Meaning |
|-----|---------|
| `AUTO_JOBS_ENABLED` | The **default** of the Scheduler switch, used only when no choice is saved on this machine. Keep the scheduler on for **one machine only**, otherwise the mail is sent twice. |
| `SYSTEM_TEST_NOTICE` | `true` shows the "data is being tested" banner to every user except admin. |
| `MAIL_FROM` | Sender address, with the default display name (a job can show another name with `jobs.<id>.fromName`; the address does not change). |
| `SMTP_HOST`, `SMTP_PORT` | Mail server (port 25, STARTTLS). |
| `SMTP_AUTH` | `false` = send without login (office network only). SMTP login currently fails with 535. Do not retry login. |
| `SMTP_LEGACY_TLS`, `SMTP_PINNED_CERT_SHA256` | The mail server only speaks TLS 1.0 with a self-issued certificate. Legacy TLS is allowed for this one host, and the certificate is pinned by fingerprint. Never turn certificate checks off. If TLS fails, stop and ask IT. |

## How a run works

1. The scheduler checks every 30 seconds (Thai time, UTC+7).
2. At `time` (08:00 by default; a job with `times` runs once per listed time, each its own round) it runs the job: read Kitco → save rate to the database (only when enabled) → build mail → send.
3. On failure it retries every 5 minutes and gives up after 120 minutes.
4. If the backend crashes after the mail was sent, the mail is **never sent again** for that day.
5. Progress, price, per-address server answers and history are saved in `backend/data/auto-jobs-state.json` (not in git).

The Kitco value is the open of the hourly bar of `priceTime` (`"HH:00"` Thai time, default `"08:00"` = the bar that starts at 01:00 UTC). Set `priceTime` to use another hour, for example `"time": "10:00", "priceTime": "10:00"`. The mail text, the +/- change (against the previous trading day at the same hour) and the rate saved to the database all use that hour. `priceTime` must be a whole hour and not later than `time`, otherwise the run fails with a clear message. The manual buttons ignore `priceTime` (they use the latest price). The scheduler reads the config at start, so restart the backend after changing it.

## Scheduler switch

The top band of the page has a Scheduler On/Off switch (admin only). A click asks for a confirmation in a small floating panel under the switch (it never moves the page; focus goes to its first button, Escape closes it), shows a busy state while saving and an error text if saving fails.

- **Where the choice lives:** `backend/data/auto-jobs-scheduler.json` on the backend machine (gitignored, no database). It is per machine, so the switch only affects the backend you are connected to.
- **Effective value:** the saved choice if there is one, otherwise `AUTO_JOBS_ENABLED` from `.env`. The timer always runs; every tick first checks the value, so a change works at once with no restart. `GET /api/admin/auto-jobs/status` reports the effective value as `schedulerEnabled`.
- **Off:** no new run, no retry and no give-up bookkeeping starts. An attempt that is already running is **not** stopped: it finishes (sent or failed), and a failed one is not retried while off.
- **Back on:** normal rules continue. A mail already sent today is never sent again. If 08:00 was missed, the scheduler still catches up until `giveUpAfterMinutes` after the run time, then the day is marked missed or gave up (same as after a late backend start).
- **Preview:** the page shows only the real status. Sample states (Waiting, Running, ... Scheduler off) open with `/admin/auto-jobs?preview=1`; there the switch is shown as text only.

## Test mail

The Auto Jobs page has no test-mail button any more (it was removed; use **Send mail** in the manual run panel, or the command line below).
- `node scripts/test-silver-mail.js` sends the mail with a `[TEST]` subject prefix; `--dry-run` prints only.
- The backend route `POST /api/admin/auto-jobs/:id/test` still exists (same `[TEST]` mail, no history or state, once a minute per job) but no page calls it.

## Add a new job

1. Write `backend/jobs/<name>Job.js` following the shape of `silverRateJob.js`: `id`, `label`, `steps`, `run()`, and per-recipient results.
2. List it in `backend/jobs/registry.js`.
3. Add its block (`enabled`, `time` or `times` for several runs a day, `to`, `cc`, `bcc`, retry settings) to `backend/config/autoJobs.json` and to the example file.
4. Show its steps in the page by declaring them in the job module (the page reads them from the status API).
5. Update this file and `docs/api/endpoints.md`.

## Files

| Path | Purpose |
|------|---------|
| `backend/jobs/scheduler.js` | Tick loop, retry, crash recovery, state file |
| `backend/jobs/schedulerSwitch.js` | Reads / saves the Scheduler On/Off choice (`data/auto-jobs-scheduler.json`) |
| `frontend/src/components/dashboard/autoJobs/SchedulerSwitch.tsx` | The Scheduler On/Off switch in the top band (asks for a confirmation, shows busy and error) |
| `backend/jobs/registry.js` | List of known jobs |
| `backend/jobs/silverRateJob.js` | Silver rate job (steps, mail text, run) |
| `backend/jobs/approveDateJob.js` | Approve Date job (rounds, mail layout, Preview, Run now data) |
| `backend/jobs/approveWindow.js` | Pure round windows (chained, Sunday skipped) and round names |
| `backend/services/approveOrdersService.js` | SELECT-only read of approved orders and the summary totals |
| `backend/scripts/test-approve-date.js` | Checks of windows, totals, mail and the two-round scheduler; `--db` reads real orders |
| `frontend/src/components/dashboard/autoJobs/ApproveDateCard.tsx`, `ApproveDateManualRun.tsx` | Approve Date page: one row per round, recipients, Run now panel |
| `frontend/src/components/dashboard/autoJobs/JobRecipients.tsx` | Recipient summary and list shared by the job cards |
| `backend/jobs/jobConfig.js` | Loads and checks `config/autoJobs.json` and recipients |
| `backend/jobs/thaiTime.js` | Thai time helpers |
| `backend/jobs/statusView.js` | Builds the status for the page |
| `backend/services/mailService.js` | SMTP sending (legacy TLS opt-in, certificate pin) |
| `backend/services/silverPriceService.js` | Kitco price reading (also the change vs the previous trading day) |
| `backend/services/silverHistoryService.js` | SELECT-only read of the London Fix history for the charts (last row of each day) |
| `backend/services/chartImage.js` | Draws a line chart as an SVG and turns it into a PNG (`@resvg/resvg-js`) |
| `backend/services/silverRateDbService.js` | Plans and saves the silver rate row (INSERT `Info_UpMatCurr` + UPDATE `Mat_CllRange`, one transaction, ITSP and CLLDBS only) |
| `backend/routes/autoJobs.js` | `GET /api/admin/auto-jobs/status`, `POST /api/admin/auto-jobs/scheduler`, `POST /api/admin/auto-jobs/:id/test`, `POST /api/admin/auto-jobs/:id/run`, `GET /api/admin/auto-jobs/:id/peek`, `GET /api/admin/auto-jobs/:id/preview` (admin only) |
| `backend/routes/systemNotice.js` | Test-banner flag for the frontend |
| `frontend/src/components/dashboard/autoJobs/SilverRateManualRun.tsx` | The "Run now" panel: Kitco price now, today's database rows, and the three buttons (mini Clawd reacts while a run works and for 6 s after) |
| `frontend/src/components/dashboard/autoJobs/MailPreviewDialog.tsx` | Modal dialog of the Preview mail button: subject line and the mail in a sandboxed frame |
| `frontend/src/components/dashboard/autoJobs/AutoJobsMascotBand.tsx` | Top of the page, one flat row: one Clawd per run of today (turned-on jobs only; each in the pose of its own status, with run time and job name), a bold sentence (a problem first, else "Today I send N mails and save N rates") with a second line (how many done, what is next), and the Scheduler switch, Thailand time and job count at the right |
| `frontend/src/components/dashboard/autoJobs/AutoJobRoutineList.tsx` | "Routines" list on the left: one row per job in `config/autoJobs.json` (mini Clawd, name, daily time, status). A new job shows up by itself; the row picks which job the right side shows |
| `frontend/src/components/dashboard/autoJobs/clawdPoses.ts`, `ClawdMascot.tsx` | Clawd as a 16 x 11 pixel grid, 8 poses with two frames each (blink or beat); accent marks take the status color; hidden from screen readers; still when reduced motion is on |
| `frontend/src/components/dashboard/autoJobs/mascotSpeech.ts` | Status to pose map, the list of today's runs (`dayRuns`), and Clawd's sentences |
| `backend/scripts/test-silver-mail.js` | Command-line test of the silver mail |
| `backend/scripts/test-silver-db.js` | Shows the row the job would save (`--lf=`, `--usd=`); `--write` really saves it |
| `frontend/src/pages/admin/AutoJobsPage.tsx` | The page (live; the Preview sample states open only with `?preview=1`) |
| `frontend/src/components/layout/SystemNoticeBanner.tsx` | "Data is being tested" banner |

## Save rate to database (optional, ITSP and CLLDBS only)

Does what the staff do by hand in the legacy VB.NET rate form (`Frm_InfoUpCurrMat`) each morning. Off by default.

Config (`config/autoJobs.json` → `jobs.silverRate.dbWrite`): `enabled` (true/false), `allowedHosts` (list of `DB_HOST` values that may be written, now `["ITSP"]`; add `"CLLDBS"` by hand only when going live, see below), `offsetAboveFix` (default 0.42), `modifyUser` (default `B1002`).

| Column in `CostDB.dbo.Info_UpMatCurr` | Value the job writes |
|---|---|
| `InfoId` | `yyMMdd` of the Thai date |
| `Londonfix` | Kitco price at `priceTime` (08:00 Thai by default) (the legacy form labels it "Kitco Morning Fix - London") |
| `SilverRate` | Londonfix + `offsetAboveFix`, rounded UP to the next 0.50 step (whole-cent maths, 41.08 + 0.42 = 41.50) |
| `Mat_SilverPrc` | `Cost` of the `Mat_CllRange` row whose `RangePrice` equals `SilverRate` |
| `Curr_Usd` | Carried forward from the latest row that has a value above 0 (staff type the Bangkok Bank TT buying rate by hand; there is no automatic source) |
| `Modify_User`, `Modify_Datetime` | `modifyUser`, server time |

Then, in the same transaction, like the legacy form: every `Mat_CllRange` row gets `Fixprc=0, Londonfix=''`, and the `SilverRate` row gets `Fixprc=1, Londonfix=<price>`.

Skips (writes nothing, the mail is still sent): the day already has a row; `Mat_CllRange` has no row for the SilverRate; no earlier `Curr_Usd` to carry forward. It never adds rows to `Mat_CllRange` (the legacy form does that when it opens).

### Production (CLLDBS)

Decision (recorded in `CLAUDE.md`, controlled exception 4): the owner wants this job to replace the manual morning rate entry, because the task was given to reduce staff. It worked end to end on ITSP (price, database save, mail), and after go-live nobody keys the rate by hand, so the job must write the row itself. The `INSERT` and the `Mat_CllRange` `UPDATE` stay exactly as in the legacy form.

How it is switched on (the owner does this by hand, the code never changes it): set `DB_HOST=CLLDBS` in `backend/.env` AND add `"CLLDBS"` to `dbWrite.allowedHosts` in `config/autoJobs.json`. If `DB_HOST` is not in `allowedHosts` the save is refused and only the mail is sent.

Check before go-live:

1. `modifyUser` (now `B1002`) is a valid user on CLLDBS.
2. `Mat_CllRange` has a row for every rate the job can produce (every 0.50 step). The job never adds rows; a missing row skips the save.
3. Staff stop keying the rate by hand. The job skips when the day already has a row, and a second row from a person would be a duplicate.
4. The backend runs on one always-on machine that is up at 08:00 Thai time, with `AUTO_JOBS_ENABLED=true` (or the Scheduler switch On). Run it on one machine only, or the rate is saved and mailed twice.
5. First run `node scripts/test-silver-db.js` without `--write` against CLLDBS and read the planned row and `Mat_CllRange` change before enabling the save.

About the rounding offset: the legacy form has no rule, a person picks `SilverRate` from a list. +0.42 is fitted to March to September 2026 history and reproduces about 92% of rows; the rest are human choices (mostly one 0.50 step away) or typing mistakes. The staff can still key their own row in the legacy form; the newest row wins.

Test it with `node scripts/test-silver-db.js --lf=41.01 --usd=33.90` (shows the row, writes nothing). `--write` really saves and leaves a row behind that must be deleted by hand.

### Mascot (Clawd)

The page is led by Clawd, a pixel mascot, so the state can be read at a glance. The top band shows one Clawd for every run that will happen today (one per round of each turned-on job; a job that is turned off has none), each in the pose of its own status. The bold sentence says what is sent or saved today ("Today I send 3 mails and save 1 rate."); the "save" count comes from `savesToDb` in the status (true when the job has `dbWrite.enabled: true` in the config; only the flag, never the host or login). If a run needs attention it takes the bold line (order: running, failed, retrying, not run) and the plan moves to the second line. A scheduler that is off shows every Clawd asleep.

| Status | Pose | Sentence (example) |
|---|---|---|
| Waiting | Sits, blinks | I am waiting for 08:00. Then I read the price and send the mail. |
| Running | Types, dots move | Working on it now: reading the price and sending the mail… |
| Retrying | Looks up, sweat | Not done yet. I try again at 16:53. |
| Sent | Arms up, hops, confetti | All done: silver 41.97 USD/oz. See you 17 Dec, 08:00. |
| Failed | X eyes, alert mark | I could not send it today and stopped trying. |
| Disabled or scheduler off | Asleep, Z marks | Zzz… The scheduler is off on this backend. |
| Skipped (weekend) | Shrugs | Nothing to send today. |
| Not run | Puzzled, alert mark | I did not run at 08:00. The backend may have been off then. |

### Page layout

One screen at 1440x900 without scrolling the page: the summary band on top (one flat row, no speech bubble), then the Routines list on the left (260 px) and the selected routine on the right: header, one-row step line, price and attempts line, message line, a one-line recipient summary (the table opens with "Show list"), the Run now panel (Kitco price on two lines, the three latest rows of today's `Info_UpMatCurr`, newest first, the rest scroll inside the table), and the run history, which takes the height that is left and scrolls inside itself with a sticky header (at least 160 px). If the screen is too short the whole page scrolls instead. Under the 1120 px container breakpoint the list becomes a row on top and the history is capped at 360 px. The layout classes are in `autoJobs.css` (`.autojobs-layout`).

A small Clawd also stands in each row of the Routines list (pose of that job) and beside the "Run now" heading (working while a manual run is going, happy or X eyes for 6 seconds after). Colors come from the `--color-mascot-*` tokens in `index.css` (body, shade, eyes; the light theme has its own body color); the accent marks take the status color. The animation is a two-frame swap in CSS and stops when the user asks for reduced motion. The SVG is hidden from screen readers because the status is always written next to it. To add or change a pose edit `clawdPoses.ts` (`buildFrame` draws a frame from eyes, arms, lift and accent cells) and `mascotSpeech.ts`. Preview mode has a state for every pose (including "Not run" and "Scheduler off").

### Run now (manual buttons)

The silver job card has a "Run now" panel (admin only, Live view only). It works at any time of day and uses the **latest Kitco price** (the close of the newest, still forming hourly bar, which is what the Kitco website shows) with the **current Thai time**; the change is against the previous trading day's 08:00 price. The scheduled 08:00 run is unchanged. The panel shows the raw Kitco bar and today's `Info_UpMatCurr` rows so the numbers can be compared by eye.

| Button | What it does |
|---|---|
| Send mail | Sends the real mail (no `[TEST]`) to the config recipients. Saves nothing |
| Save to database | Same save as the scheduled run (needs `dbWrite.enabled` and `DB_HOST` in `allowedHosts`, ITSP or CLLDBS) but it **ignores a row the day already has**: it adds one more row with the same `InfoId` and moves the `Mat_CllRange` mark to the new rate. No mail |
| Save and send mail | Both (the save part also ignores today's row, as above) |

A manual save ignores today's row because the legacy form allows several rows per day (staff re-key the rate when it changes, so `InfoId` repeats on real data) and the owner wants to save a later, higher rate on the same day (decided 2026-12-17). Every other check still applies (`dbWrite.enabled`, `DB_HOST` in `allowedHosts`, a `Mat_CllRange` row for the rate, a `Curr_Usd` to carry forward). The newest save wins: the `Mat_CllRange` mark moves to its rate, over a rate keyed by hand. On CLLDBS the legacy system reads it at once and the app cannot undo it (delete the row and re-mark `Mat_CllRange` by hand in SSMS). The 08:00 run is unchanged: it skips when the day already has a row, so a retry cannot add a duplicate.

The **Preview mail** button (top right of the panel) opens the mail as it would be sent now, with the latest Kitco price and the charts, in a modal dialog (`MailPreviewDialog.tsx`, sandboxed frame, Escape closes). It sends and saves nothing and needs no recipients. It is a browser view, so Outlook may draw small details differently.

Every button asks for a confirmation first (focus moves into the question, Escape cancels, focus returns to the button). The confirm button carries the name of the action; the two saving actions use the danger style and start with a bold "Adds a new row to Info_UpMatCurr.", plus the number of rows today already has. When the buttons are disabled the reason is written next to them. A manual run does not touch the scheduler's state or history, so it never blocks the 08:00 run. On weekends or when the latest Kitco bar is older than 75 minutes the run fails with "Kitco has no current price".

### Chart x labels

The month chart labels every day number from 1 to the last day of the month, written horizontally on one row (the chart column is 640px wide for this); grid lines only at 1, 5, 10 ... 25 and the last day. The other x labels are vertical. 1 Week uses `15Sep` (no weekday name); when the shown labels cross into a new year, the first label of the new year gets the 2-digit year (`30Dec`, `1Jan27`). 1 Year labels every month start (`Feb`, `Mar`, ...) and January carries the year (`Jan26`). The old 30 Day chart (`days` mode in `services/chartImage.js`) is no longer used by the mail.

### Chart value labels

Each chart point shows the London Fix recorded for that day (the `Londonfix` column, not the `SilverRate` column), so readers can see the number without reading the axis. Labels are drawn by `chooseValueLabels` in `services/chartImage.js`: 9px regular-weight dark orange text (`#c2410c`, so it differs from the blue line) with a white halo, and a small dot on each point.

- 1 Week and the month chart label every point. Each label tries a slot above or below the point, then to the left or right, then further away, and a placement is taken only if it does not touch another label or the line. A label that would stick out past the left or right edge (first or last point) is moved inside the frame instead of being dropped. Several placement orders are tried and the one that skips the fewest labels is kept (0 skipped in 40 random test months).
- 1 Year has too many points for that, so each calendar month gets one label: its highest London Fix (the first month on the left may be partial, so up to 13 labels). The label sits above the point. Dips and the latest value are not labelled on this chart (the latest price is the big number at the top of the mail).
- On the month chart the line is thinner (0.75px instead of 1.75px) wherever a segment touches a Saturday or Sunday (the Friday to Monday stretch), so weekends read as a pause. Weekday gaps such as a holiday keep the normal width.
- The value axis gets 15px of extra room above and below when labels are on, so labels at the top and bottom of the range are not cut off.
- Why it is done this way: a label that sits on the line or on another label is unreadable in a mail, so a label that cannot be placed cleanly is dropped instead of drawn on top. `renderSilverChart(..., { valueLabels: false })` draws the old charts without labels, and the returned buffer has `skippedLabels` (the count of dropped labels).

## Rules that must stay

- Read-only database, except the one controlled exception in `CLAUDE.md` (Auto Jobs silver rate save). The chart read is `SELECT` on `CostDB.dbo.Info_UpMatCurr` (with `NOLOCK`, deadlock retry). The save writes only when `dbWrite.enabled` is `true`, `DB_HOST` is in `dbWrite.allowedHosts` (now `ITSP`; `CLLDBS` is allowed by the decision above) and it is a real scheduled run or an admin pressing a manual button. Test mails and `--dry-run` never write. Never allow any other host without a new written decision.
- If the chart data cannot be read, the price mail is still sent without charts (the run message says "charts skipped"). Without the right-column charts the card falls back to one column (480px).
- Mail layout: price, unit table and the 1 Week chart on the left, the month and 1 Year charts on the right (card about 990px wide: left column 342px, right column 640px). Above the card is the headline `dd/MM/yyyy hh:mm AM/PM` (Thai time of the price). On a narrow screen (phone) the columns stack. Chart titles and chart lines use one blue (`BLUE` in `silverRateJob.js` and `LINE` in `chartImage.js`; keep them equal). Outlook desktop (Word engine) gets the same columns as a fixed-width table and keeps square corners; its reading pane must be wider than the card or it scrolls sideways.
- The charts show the **Londonfix** column (market price in USD/oz, typed by hand by the staff; close to, but not identical to, the Kitco price in the big number). SilverRate (the company rate, picked in 0.50 steps) is not charted. A typing mistake in the table would show as a spike. A day with several rows (about 08:00 and a re-save near 09:30) uses its last row. On a test database whose data ends earlier, the chart ends at the last data day.
- Customer code only in any job mail, never customer names.
- Never print or log `SMTP_PASS` or any database password. Never commit `.env`.
- Never test by bypassing authentication on a real route. Use stubbed data.
