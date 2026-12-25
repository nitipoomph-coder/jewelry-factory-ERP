# Auto Jobs (Scheduled Mail)

Security & Audit > Auto Jobs (`/admin/auto-jobs`, admin only). Runs inside the backend process. This file holds what **every** job shares (scheduler, config, recipients, `.env`, the page, the Test Mail page). Each job has its own file, listed below.

## Jobs

| Job id | Status | Doc |
|--------|--------|-----|
| `silverRate` | Live. 08:00 Thai time, Kitco Silver price mail with a THB/KG table and 3 charts; optional rate save to the database (off by default, ITSP and CLLDBS only) | [auto-jobs-silver-rate.md](auto-jobs-silver-rate.md) |
| `approveDate` | Built, off until its block is added to `config/autoJobs.json`. Two rounds a day (about 12:30 / 18:15), every order Sales approved that no mail carried yet (ledger file), SELECT only | [auto-jobs-approve-date.md](auto-jobs-approve-date.md) |
| `salesTarget` | Built, off until its block is added to `config/autoJobs.json`. Friday 18:15 mail: Target, Achieved (month to date), Amount to achieve, % to Target, USD only; SELECT only on `VW_Web_SalesAllOrdersHD` | [auto-jobs-sales-target.md](auto-jobs-sales-target.md) |
| `oldPending` | Built and registered, off until `enabled` is `true` in its block (`runDays: [5]`). Friday 08:00 mail of the open BBC/BBQ orders 6 months old and older (no upper limit): one mail per group (`"sales": "*"` = every sales name in one mail), totals per customer code per sales name (one Excel file per sales name only with `attachExcel`, off by default); SELECT only on `OrdHD` / `OrdDT` | [auto-jobs-old-pending.md](auto-jobs-old-pending.md) |
| `exchangeRate` | Built and registered, off until its block is added to `config/autoJobs.json` (`runDates`: `dayOfMonth` from the config). Monthly mail of the Item Cost program's rates (USD, EUR, RMB, HKD, TWD to THB): a one-row table, a USD - THB chart this year against last year, four small charts; SELECT only on `CostDB.dbo.ExchangeRate`; no Run now card yet | [auto-jobs-exchange-rate.md](auto-jobs-exchange-rate.md) |

Database use: SELECT only, except the silver rate save (INSERT + UPDATE), a controlled exception that is **off by default and allowed on the ITSP test server and the CLLDBS production server only** (see `CLAUDE.md` and the silver doc).

## Where to change things (shared)

Settings and code that belong to one job are in that job's file.

| I want to... | Edit this | Restart backend? |
|--------------|-----------|------------------|
| Change To / CC / BCC of a job | `backend/config/autoJobs.json` → `jobs.<id>.to / cc / bcc` (each job has its own lists) | No (file is read on every run) |
| Change the send time of a job | `backend/config/autoJobs.json` → `jobs.<id>.time` (`"HH:mm"`, Thai time) or `jobs.<id>.times` (list, for a job with several rounds) | No |
| Give one job its own sender name (not used: every job sends as **CLL Jewelry**, the name in `MAIL_FROM`) | `backend/config/autoJobs.json` → `jobs.<id>.fromName` (the address stays `MAIL_FROM`; leave it out to keep CLL Jewelry) | No |
| Change retry / give-up time | `backend/config/autoJobs.json` → `retryEveryMinutes`, `giveUpAfterMinutes` | No |
| Pause one job | `backend/config/autoJobs.json` → `"enabled": false` | No |
| Allow another mail domain | `backend/config/autoJobs.json` → `allowedDomains` | No |
| Change who gets the test mails | The **Test Mail** page (Security & Audit > Test Mail, admin, one company address, saved in `backend/data/auto-jobs-test-to.json`); while it has none, `backend/config/autoJobs.json` → `testTo` (top level, one company address) | No |
| Change a mail colour or font | `backend/jobs/mailTheme.js` (the only place; `REPORT` = the table mails, `SILVER` = the silver card and its charts) | Restarts by itself (nodemon) |
| Turn the whole scheduler on/off | The **Scheduler switch** on the Auto Jobs page (admin) | No |
| Change the scheduler's default (used when no choice is saved) | `backend/.env` → `AUTO_JOBS_ENABLED=true/false` | **Yes** |
| Show / hide the "data is being tested" banner for non-admin users | `backend/.env` → `SYSTEM_TEST_NOTICE=true/false` (text: `SYSTEM_TEST_NOTICE_TEXT`) | **Yes** |
| Change the sender, mail server or password | `backend/.env` → `MAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_AUTH` | **Yes** |
| Change the page layout | `frontend/src/pages/admin/AutoJobsPage.tsx` and `frontend/src/components/dashboard/autoJobs/` | No (Vite reloads) |
| Change what the Auto Jobs page says about a mail (its days in the Routines list, the note beside Preview Mail) | `frontend/src/config/autoJobFacts.ts` | No (Vite reloads) |
| Change what the Test Mail page says about a mail (what it holds, the rules of its test) | `frontend/src/config/testMailNotes.ts` | No (Vite reloads) |
| Change the Preview sample data (page opened with `?preview=1`) | `frontend/src/config/autoJobPreview.ts` (sample only, never sent) | No |

`backend/config/autoJobs.json` is **not in git** (real addresses). A template is `backend/config/autoJobs.example.json`; copy it on a new machine.
`backend/.env` is **never committed**. Keys are listed in `backend/.env.example`. Fill `SMTP_PASS` yourself.

## Recipient rules

- Only company addresses are accepted (`allowedDomains`, now `@clljewelry.com`). Another domain makes the run fail with a clear message.
- At least one `to` address is required. Addresses are lower-cased.
- Mail sent by a script does not appear in the sender's **Sent Items**. Put a mailbox in `bcc` as proof of sending (now `itprogram3`) and look in its Inbox.
- A check mark beside a reader (the Mail tab of the page) means the mail server took the mail for that address. It does not mean delivered or read.
- **Test mails** (the **Send Test** button of the [Test Mail page](#test-mail-page), which calls `POST /api/admin/auto-jobs/:id/test`, and the test scripts) go **only** to the test address. Which address, the first one found wins: a script's `--to=`, then the address set on the Test Mail page (`GET` / `POST /api/admin/auto-jobs/test-address`, saved in `backend/data/auto-jobs-test-to.json` on this machine, read on every test), then `testTo` in the config (`testOverrides` in `backend/jobs/jobConfig.js`). The page takes exactly one company address (`allowedDomains`; a list, comma, semicolon or space is refused); saving an empty address clears it, so `testTo` is used again. Never to a job's `to` / `cc` / `bcc` (cc and bcc are always empty for a test); without a test address the test is refused. Send Test asks first and names the address (at most once a minute per job); the Old Pending test sends one mail per sales group that has orders, all to the test address. A test mail is the same mail as the real one, the subject has no `[TEST]` (decided 2026-12-22). It writes no state, history, ledger, sent file or database row. One rule for every job: `recipientsFor` in `backend/jobs/jobConfig.js`.

## `.env` keys

| Key | Meaning |
|-----|---------|
| `AUTO_JOBS_ENABLED` | The **default** of the Scheduler switch, used only when no choice is saved on this machine. Keep the scheduler on for **one machine only**, otherwise the mail is sent twice. |
| `SYSTEM_TEST_NOTICE` | `true` shows the "data is being tested" banner to every user except admin. |
| `MAIL_FROM` | Sender name and address for every job: `"CLL Jewelry <address>"`. CLL Jewelry is the one sender name; `jobs.<id>.fromName` could override it for one job, but no job sets it. |
| `SMTP_HOST`, `SMTP_PORT` | Mail server (port 25, STARTTLS). |
| `SMTP_AUTH` | `false` = send without login (office network only). SMTP login currently fails with 535. Do not retry login. |
| `SMTP_LEGACY_TLS`, `SMTP_PINNED_CERT_SHA256` | The mail server only speaks TLS 1.0 with a self-issued certificate. Legacy TLS is allowed for this one host, and the certificate is pinned by fingerprint. Never turn certificate checks off. If TLS fails, stop and ask IT. |

## How a run works

1. The scheduler checks every 30 seconds (Thai time, UTC+7).
2. At the job's `time` (or at each of its `times`, every round is its own run) it runs the job: the steps the job declares (for example read price → save → build mail → send).
3. On failure it retries every 5 minutes and gives up after 120 minutes (`retryEveryMinutes`, `giveUpAfterMinutes`, per job).
4. If the backend crashes after the mail was sent, the mail is **never sent again** for that day.
5. Progress, per-address server answers and history are saved in `backend/data/auto-jobs-state.json` (not in git).
6. A Run now press of a job that has `manualRunEndsRound` takes part in this: it shares the lock and can end the round (see "Run now buttons and the scheduler" below).

## Run now buttons and the scheduler

The buttons are on the **Run by Hand** tab of a mail. A press (called Run now in the code and in the history) goes through `runManual` in `backend/jobs/scheduler.js` (the route only calls it). What happens depends on the job module:

- **A job without `manualRunEndsRound`** (sales target, old pending; to be given one, decided 2026-12-23): as before. No lock, no state, no history line; the press only runs the job (cooldown of 20 seconds per job in the route). The status does not know about it, so the page remembers it until it is reloaded ("You sent it by hand at 18:40."), and the question before a press says when the readers would get the mail twice.
- **A job with `manualRunEndsRound`** (the silver rate job, the approve date job since 2026-12-23): the press shares the job's lock with the scheduler (409 while the scheduled round works; the tick skips the job while a press works), and every press that worked adds one history line. When the job's rule says the press really did its work and the round's time has come today (the round is not ok yet, the job is on, today is a run day of the job), the round ends: status `ok`, the steps the press really reported (steps it did not report show `skipped`), the mail server answers, the price and the message `Run now "<button>" by <user> at HH:MM: <result>`. The scheduler then sees `ok` and does nothing more that day.
- **Never written:** the status `running` (after a restart that would look like an interrupted round), anything for a skipped or failed press, and anything for a round that is already `ok` except the history line.

The hook, in the job module: `manualRunEndsRound({ action, result, dateThai }) -> boolean` (`action` is `mail`, `save` or `both`; `result` is what `run()` returned; `dateThai` is today in Thailand by the scheduler's clock). For a press of such a job the scheduler gives `run()` a `report(stepKey, state)` function, so `run()` reports its steps as it does for a scheduled run. Use only the statuses the page knows (`ok` in the state and the history). The silver rules are in `docs/modules/auto-jobs-silver-rate.md` ("A press and the scheduled round"), the approve date rule is in `docs/modules/auto-jobs-approve-date.md` ("Run by Hand").

## Scheduler switch

The top band of the page has a Scheduler On/Off switch (admin only). A click asks for a confirmation in a small floating panel under the switch (it never moves the page; focus goes to its first button, Escape closes it), shows a busy state while saving and an error text if saving fails.

- **Where the choice lives:** `backend/data/auto-jobs-scheduler.json` on the backend machine (gitignored, no database). It is per machine, so the switch only affects the backend you are connected to.
- **Effective value:** the saved choice if there is one, otherwise `AUTO_JOBS_ENABLED` from `.env`. The timer always runs; every tick first checks the value, so a change works at once with no restart. `GET /api/admin/auto-jobs/status` reports the effective value as `schedulerEnabled`.
- **Off:** no new run, no retry and no give-up bookkeeping starts. An attempt that is already running is **not** stopped: it finishes (sent or failed), and a failed one is not retried while off.
- **Back on:** normal rules continue. A mail already sent today is never sent again. If 08:00 was missed, the scheduler still catches up until `giveUpAfterMinutes` after the run time, then the day is marked missed or gave up (same as after a late backend start).
- **Preview:** the page shows only the real status. Sample states (Waiting, Running, ... Scheduler off) open with `/admin/auto-jobs?preview=1`; there the switch is shown as text only.

## Add a new job

1. Write `backend/jobs/<name>Job.js` following the shape of `salesTargetJob.js`: `id`, `label`, `steps`, `SUBJECT_PREFIX`, `buildEmail()`, `run()`, and per-recipient results. Use the shared parts, do not copy them: `recipientsFor` (recipients, test address), `thaiTime.js` (dates), `mailFormat.js` (numbers, `esc`), `mailTheme.js` (colours, `reportMail`, `titleBand`, `previewPage`), `sendJobMail.js` (send and check the answer), `jsonFile.js` (data files). No colour in the job file (`node scripts/test-mail-colours.js` checks it).
2. List it in `backend/jobs/registry.js`.
3. Add its block (`enabled`, `time` or `times` for several runs a day, `to`, `cc`, `bcc`, retry settings) to `backend/config/autoJobs.json` and to the example file.
4. Declare its steps in the job module: the page reads them from the status API and gives the job the tabs Today, Mail and History by itself. Optional, by job id: its days and notes in `frontend/src/config/autoJobFacts.ts`; a switch (`SWITCHES`) and a Run by Hand tab (`HAND_TABS`), both in `AutoJobsDashboard.tsx`. A Run by Hand tab is made of `useHandRun` and `HandRunParts`; `SalesHandRun.tsx` is the shortest example.
5. If the job works on some days of the week only, add `runDays` to the job module; for some days of the month, `runDates` (see "Run days" below). Without them the job works every day.
6. If a manual press may stand in for the scheduled round (the silver rate job does), add `manualRunEndsRound` to the job module (see "Run now buttons and the scheduler") and `pressEndsRound: true` to its entry in `autoJobFacts.ts`, so the question before a press says the right thing. Without it a press stays outside the scheduler.
7. The job shows up on the Test Mail page by itself, with a general text. If its test has a rule that surprises people, add an entry to `frontend/src/config/testMailNotes.ts`.
8. Write `docs/modules/auto-jobs-<name>.md` for the job, add a row to the Jobs table above, and update `docs/api/endpoints.md`.

## Run days (a job that works on some days only)

One shared helper, `backend/jobs/runDays.js`, so no job needs its own "is it my day" code in the scheduler or the page.

In the job module, next to `id`, `label`, `steps` and `run`:

```js
module.exports = { id, label, steps, runDays: [5], run };   // Fridays only
// runDays: [1, 2, 3, 4, 5]   Monday to Friday
// runDays: [1, 4]            Monday and Thursday
// runDaysLabel: 'working days'   optional words for the page; default is made from runDays ("Fridays")
```

- Day numbers follow the Thai calendar date: 0 = Sunday, 1 = Monday, ... 5 = Friday, 6 = Saturday. The machine time zone is never used.
- On a day that is not in `runDays`: the scheduler does not wake the job (no run, no saved state, no history row, no database read) and the page shows **Not today** (status `idle`) with the message "Runs on Fridays only" and the next run on the next run day. No Waiting, no countdown, no attempts, and the mascot band does not count it in "Today I send N mail".
- On a run day everything is as before (Waiting, Running, Sent, retries, give up).
- A job without `runDays` works every day. A bad `runDays` (not a list of numbers 0-6) stops the backend at start-up with a clear message, so a typo cannot make a silent job.
- The job should still keep a guard inside `run()` for a scheduled call on a wrong day (as `salesTargetJob.js` does). Run now and the test mail work on any day.
- Needs no frontend change: the page already knows the status `idle`. The words before the time in the Routines list ("Fridays, 18:15") come from `days` in `frontend/src/config/autoJobFacts.ts`.
- **Days of the month** (added 2026-12-25 for `exchangeRate`): `runDates: [1]` (fixed) or `runDates: () => [cfg.dayOfMonth]` (a function, so the day comes from `config/autoJobs.json` and changes with no restart). Days 1-28 only (not every month has 29-31). A job has `runDays` or `runDates`, never both. A bad fixed list stops the start-up like a bad `runDays`; a bad value from the function only makes that job never run, and the page says "Runs on a day of the month that is not set ...". Label: "the 1st of each month", "the 1st and 15th of each month".
- **Next run after a run:** for a job with `runDays` / `runDates` the page shows its next run day after today's run (the next Friday, the 1st of next month), not tomorrow (changed 2026-12-25; jobs without them still show tomorrow).
- Checks: `node scripts/test-run-days.js`. `salesTarget` and `oldPending` use it today (`runDays: [5]`), `exchangeRate` uses `runDates`. Silver Rate and Approve Date still skip weekends inside their own `run()`; the page shows them as Not today on Saturday and Sunday because of `weekdaysOnly` in `autoJobFacts.ts`. They can move to `runDays: [1, 2, 3, 4, 5]` later.

## Files (shared)

Files of one job are in that job's doc.

| Path | Purpose |
|------|---------|
| `backend/jobs/scheduler.js` | Tick loop, retry, crash recovery, state file, the Run now lock and record (`runManual`) |
| `backend/jobs/schedulerSwitch.js` | Reads / saves the Scheduler On/Off choice (`data/auto-jobs-scheduler.json`) |
| `frontend/src/components/dashboard/autoJobs/SchedulerSwitch.tsx` | The Scheduler On/Off switch in the top band (asks for a confirmation, shows busy and error) |
| `backend/jobs/registry.js` | List of known jobs |
| `frontend/src/components/dashboard/autoJobs/AutoJobsDashboard.tsx` | The page's main component: reads the status (every 15 seconds, every 3 while a job works) and keeps the chosen mail. `HAND_TABS` and `SWITCHES` at the top say which mail has a Run by Hand tab and a switch |
| `JobPanel.tsx`, `JobTabs.tsx`, `jobPanel.css` (same folder) | The right side, one shell for every mail: the answer on top, the tabs, the layout |
| `jobStory.ts` (same folder) | The words of the page: the state of a mail from all its rounds and the sentence with what comes next, the pose of each status, what a press does to the round (`pressEffect`), the messages of the backend taken apart |
| `RoundSheet.tsx`, `JobMailTab.tsx`, `JobHistory.tsx` (same folder) | The tabs Today, Mail and History (`JobHistory.tsx` also shows the last run on a day without a round) |
| `useHandRun.ts`, `HandRunParts.tsx` (same folder) | Shared by every Run by Hand tab: read, ask, run, answer and the keyboard focus; the parts the tab is drawn with |
| `frontend/src/config/autoJobFacts.ts` | What the page knows about a mail and the status does not say, by job id: its days, that it rests on Saturday and Sunday, that a press ends the round, readers per group, the note beside Preview Mail. A job without an entry works and only says less |
| `backend/jobs/jobConfig.js` | Loads and checks `config/autoJobs.json` and recipients; `recipientsFor` (test mail only to the test address), `testOverrides` (which test address: `--to=`, then the page setting, then `testTo`), `readJobConfig`, `retrySettings` |
| `backend/jobs/testMailOptions.js` | Reads / saves the test address set on the page (`data/auto-jobs-test-to.json`, one company address, empty = cleared) |
| `frontend/src/pages/admin/TestMailPage.tsx`, `frontend/src/components/dashboard/autoJobs/TestMailDashboard.tsx` | The Test Mail page: reads the jobs and the test address, keeps the chosen mail and the typed address |
| `TestMailAddress.tsx`, `TestMailJobList.tsx`, `TestMailAction.tsx`, `TestMailViewer.tsx`, `ClawdScene.tsx`, `TestMailSkeleton.tsx`, `testMail.css` (same folder) | Its parts: the address strip, the mails on the left, the strip with the question, Preview and Send Test, the mail area, the big Clawd of an empty area, the first load, the layout |
| `useTestMailRuns.ts`, `testMailState.ts` (same folder) | The sends and previews of the visit, one record per job (so jobs never block each other), the 60-second wait, and the words and poses of each state |
| `frontend/src/config/testMailNotes.ts` | What the page says about each mail (what it holds, the rules of its test), by job id; a job without an entry gets a general text |
| `frontend/src/services/testMailAPI.ts` | Reads and saves the test address, sends a test |
| `frontend/src/components/dashboard/autoJobs/MailPreviewDialog.tsx`, `MailPreviewFrame.tsx` | The previewed mail in a sandboxed frame with one footer that fits every job; the dialog is used by Preview Mail (Mail tab) and by Open Larger |
| `backend/scripts/test-test-address.js` | Check: which test address wins, one company address only, a damaged file falls back to `testTo` (temporary folder, no mail) |
| `backend/jobs/thaiTime.js` | Thai time and date helpers: `thaiNow`, `todayThai`, `addDays`, `monthStart`, month names, `formatDayLong` ("10 December 2026"), `formatDayShort` ("Dec 10, 2026"), `clock12` |
| `backend/jobs/mailFormat.js` | Number and text formats of the mails: `money` (1,234.56), `fixed2` (silver, no commas), `whole`, `esc` |
| `backend/jobs/mailTheme.js` | Every mail colour and font by role (`REPORT`, `SILVER`, `FX_CHART` for the Exchange Rate charts), the footer text, `reportMail`, `titleBand`, `previewPage` |
| `backend/jobs/sendJobMail.js` | Sends one mail, reports the Send / Accepted steps, throws when no address was accepted, returns the per-address answers |
| `backend/jobs/jsonFile.js` | Reads and writes the small data files (temporary file, then rename) |
| `backend/scripts/test-mail-colours.js` | Check: no hard-coded colour outside `mailTheme.js` |
| `backend/jobs/runDays.js` | Run days of a job (`runDays: [5]` days of the week, or `runDates` days of the month): which days it works, next run day, label (used by `scheduler.js` and `statusView.js`); also `isWeekend`, `isFriday`, `dayOfMonth` |
| `backend/jobs/statusView.js` | Builds the status for the page |
| `backend/services/mailService.js` | SMTP sending (legacy TLS opt-in, certificate pin) |
| `backend/routes/autoJobs.js` | `GET /api/admin/auto-jobs/status`, `POST /api/admin/auto-jobs/scheduler`, `POST /api/admin/auto-jobs/:id/test`, `GET` / `POST /api/admin/auto-jobs/test-address`, `POST /api/admin/auto-jobs/:id/run`, `GET /api/admin/auto-jobs/:id/peek`, `GET /api/admin/auto-jobs/:id/preview` (admin only) |
| `backend/routes/systemNotice.js` | Test-banner flag for the frontend |
| `frontend/src/components/dashboard/autoJobs/AutoJobsMascotBand.tsx` | Top of the page, one flat row: one Clawd per run of today (turned-on jobs only; each in the pose of its own status, with run time and job name), a bold sentence (a problem first, else "Today I send N mails and save N rates") with a second line (how many done, what is next), and the Scheduler switch, Thailand time and job count at the right |
| `frontend/src/components/dashboard/autoJobs/AutoJobRoutineList.tsx` | "Routines" list on the left: one row per job in `config/autoJobs.json` (mini Clawd, name, days and times, the state in the same words as the right side). A new job shows up by itself; the row picks which job the right side shows |
| `frontend/src/components/dashboard/autoJobs/ClawdMascot.tsx`, `clawdPoses.ts`, `clawdRig.ts`, `clawd.css`, `clawdClock.ts` | Clawd on a 16 x 11 pixel grid, 12 poses: the component, the names, the drawing (a tree of parts per pose), the moves, and the one slow clock that drives them; hidden from screen readers; still when reduced motion is on |
| `frontend/src/components/dashboard/autoJobs/mascotSpeech.ts` | The list of today's runs (`dayRuns`) and Clawd's sentence in the top band (which pose says which status: `POSE_BY_STATUS` in `jobStory.ts`) |
| `frontend/src/pages/admin/AutoJobsPage.tsx` | The page (live; the Preview sample states open only with `?preview=1`) |
| `frontend/src/components/layout/SystemNoticeBanner.tsx` | "Data is being tested" banner |

## Page layout

One screen at 1440x900 without scrolling the page: the summary band on top (one flat row, no speech bubble), the **Routines** list on the left (290 px), the chosen mail on the right. No boxes: groups are held apart by space, and the line under the tabs is the only long one. The right side was rebuilt on 2026-12-25, because the owner found the stack of cards hard to read. It gives the answer first and then one topic per tab, in the same shell for every mail:

- **The answer, always visible:** Clawd in the pose of the state, the name of the mail, the state in words, and one sentence with what comes next ("Next mail: Mon 28 Dec at 08:00."). It looks at every round of today, the worst first, so a later good round never hides an earlier failure. When a round stopped and nothing made up for it, a **Run by Hand** button stands beside it and that tab gets a red dot.
- **Today:** the steps down the side, the rounds of today side by side, each cell the result of that step (the price, the saved rate, the orders, how many people). Tries and notes have their own rows. On a day without a round it shows the last run instead.
- **Run by Hand:** what a press would send now, the buttons, each with one sentence that says what it does, and the details of that mail (the rates saved today, the orders by customer, one line per sales group). Every press that sends or saves asks first; the question and later the answer stand in the place of that sentence, so nothing moves. Kitco and the database are read when the tab opens and again when the data is older than a minute; **Check Again** reads them at once. The colour of a button says how hard a press is to undo: blue = only a mail, light red = a database row, solid red = both. Only for a mail with an entry in `HAND_TABS`.
- **Mail:** **Preview Mail** (a dialog, nothing is sent), **Open Test Mail** (the Test Mail page on the same mail; not shown to a user whose menu permissions leave out Test Mail), the switch of the mail (baht table, Excel file), and who gets it, with the mail server's answer for the latest round that sent.
- **History:** the past runs of this mail, newest first, one group per day. **Show every mail** adds the others. The same failure many times in a row is one line with its count.

A mail and a tab that were opened once stay on the page, hidden, so a run that works goes on and its answer is still there after a change. Arrow keys move between the tabs, Enter opens one. While the status is read again only the states, the answer and the sheet dim.

Under the 1120 px container breakpoint the list goes on top and the page scrolls; under 620 px a button stands above its sentence. The layout classes are in `autoJobs.css` (band and list) and `jobPanel.css` (right side). Preview mode (`?preview=1`) has a state for every pose of this page (including "Not run" and "Scheduler off"); it has no Run by Hand tab, because there is no backend behind it.

## Test Mail page

Security & Audit > Test Mail (`/admin/auto-jobs/test-mail`, admin only, menu id `admin-test-mail`). The admin checks here how an automatic mail looks before real readers get it: pick a mail, look at it, send it to the one test address, see whether it went out. A test mail is the real mail with real data; only the recipient changes and nothing is saved. The recipients in the status are the **real** readers, so this page never shows them. `?job=<id>` opens the page on that mail.

**Layout.** One screen at 1440x900; the mail scrolls inside its frame. Under the 1120 px container breakpoint the mails go on top and the page scrolls.

- **Top strip, always visible:** the address in use with who set it and when (or that it comes from `testTo`), the field with **Save** and **Clear**, and the line that says the data is real. A typed address that is not saved is marked "Not saved yet", and the question before a send says it again, because the server uses the saved one.
- **Left:** one row per job of `GET /api/admin/auto-jobs/status`: schedule on or off, the last test of this visit with its time, the seconds until the next test.
- **Right:** what the mail holds and the rules of its test (`testMailNotes.ts`), the strip with **Preview** and **Send Test**, and the mail.

**Behaviour.**

- **Send Test** reads the test address again, then asks and names it. Escape says no. The Enter that opened the question cannot also answer it.
- Every job has its own state, so a mail on its way never blocks another one.
- After a press the button counts down the 60 seconds of the server (from the press, also after a failed or skipped test). A 429 (tested in another window, or still working) becomes a countdown too, not an error.
- Answers: **Sent**, **No mail went out** (the call worked but the job skipped, with the reason) or **Failed** with the reason. They live in the page only: leaving or reloading it clears them.
- **Preview** is built only when pressed, because each one reads the database, Kitco or the bank. It stays while other mails are opened, and **Open Larger** shows it without a new read. Attached files are never shown.
- **Refresh** (top bar) reads the jobs and the address again and keeps the typed address, the answers and the previews.
- The question takes the place of the status line (both share one grid cell) and the skeleton has the same boxes, so nothing moves when an answer arrives.

## Mascot (Clawd)

The page is led by Clawd, a pixel mascot, so the state can be read at a glance. The top band shows one Clawd for every run that will happen today (one per round of each turned-on job; a job that is turned off has none), each in the pose of its own status. The bold sentence says what is sent or saved today ("Today I send 3 mails and save 1 rate."); the "save" count comes from `savesToDb` in the status (true when the job has `dbWrite.enabled: true` in the config; only the flag, never the host or login). If a run needs attention it takes the bold line (order: running, failed, retrying, not run) and the plan moves to the second line. A scheduler that is off shows every Clawd asleep. A small Clawd also stands in each row of the Routines list, and a big one beside the name of the chosen mail: it works while a press by hand works, and is happy or has X eyes for 6 seconds after.

| Status | Pose | Sentence of the band (example) |
|---|---|---|
| Waiting | Breathes, blinks, looks around, waves a claw, sometimes takes a few crab steps | Today I send 3 mails and save 1 rate. Next: Silver Rate at 08:00. |
| Running | Types on a laptop, dots move | Silver Rate 08:00: working on it now… |
| Retrying | Looks up, sweat, shivers | Silver Rate 08:00: not done yet. I try again at 08:06. |
| Sent | Arms up, hops, confetti | 3 done. Nothing left for today. |
| Failed | X eyes, alert mark | Silver Rate 08:00: I gave up. Open it to see why. |
| Not today, turned off or scheduler off | Asleep, Z marks | Zzz… The scheduler is off, so nothing is sent by itself. |
| Skipped (nothing to send) | Shrugs | 1 skipped. Nothing left for today. |
| Not run | Puzzled, question mark | Silver Rate 08:00: I did not run. Open it to see why. |

On the Test Mail page Clawd also has four mail poses:

| Moment | Pose |
|---|---|
| Asks before a send | Holds the envelope up |
| A test is on its way | Runs with the envelope |
| A preview is being built | Reads the page |
| Waits for the next test | Holds an hourglass |

A result shows the Sent, Skipped or Failed pose for 6 seconds. No test address = puzzled, no mail open = asleep.

**How it is made.** `clawdRig.ts` draws each pose as a tree of parts (legs, shell, eyes, claws, what it holds), and the drawing alone must already say the state. `clawd.css` moves the parts in jumps, never in slides. `clawdClock.ts` moves the time of every Clawd on the page from one timer, 10 steps a second, instead of 60 frames a second (the idle Auto Jobs page went from about 8 % to 4 % of one CPU core), so no position may be shorter than 0.1 second. Each Clawd starts at its own moment, so a row of them never blinks as one, and a waiting Clawd cheers under the pointer. With reduced motion nothing moves. Colors come from the `--color-mascot-*` tokens in `index.css` (body, shade, eyes; the light theme has its own body color), and the marks take the status color. The SVG is hidden from screen readers because the status is always written next to it.

To add or change a pose: the name in `clawdPoses.ts`, the drawing in `clawdRig.ts`, the moves in `clawd.css`, and which state shows it in `jobStory.ts` (Auto Jobs page) or `testMailState.ts` (Test Mail page). A pose stays inside the 16 x 11 grid, otherwise a scrolling list cuts it.

## Rules that must stay

- Read-only database, except the one controlled exception in `CLAUDE.md` (silver rate save, see [auto-jobs-silver-rate.md](auto-jobs-silver-rate.md)). Never allow any other write or host without a new written decision.
- Customer code only in any job mail, never customer names.
- Never print or log `SMTP_PASS` or any database password. Never commit `.env`.
- Never test by bypassing authentication on a real route. Use stubbed data.
- A test mail goes only to the test address, never to real readers.
- Mail colours live only in `backend/jobs/mailTheme.js`.
