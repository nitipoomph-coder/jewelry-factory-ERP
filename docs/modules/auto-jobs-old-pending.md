# Auto Jobs: Old Pending Orders Mail (`oldPending`)

Job 4 of Auto Jobs. Shared parts (scheduler, switch, recipients, `.env`, page) are in [auto-jobs.md](auto-jobs.md). Database use: SELECT only (`OrdHD` and `OrdDT`).

## What it does

Built and registered, **off until `enabled` is `true`** in the `jobs.oldPending` block of `config/autoJobs.json`. Every Friday at 08:00 Thai time it sends one mail per group with that group's old pending BBC/BBQ orders (one group with `"sales": "*"` gives one mail with every sales name, asked 2026-12-23): orders that are still open and whose order date is more than 6 months before the send date (decided 2026-12-23; before that the window was 3 to 5 months). It replaces the mail `SSA_PO_04_Old pending orders BBC/BBQ (<sales>)` that staff made by hand from the legacy order summary form (`FrmOrdSummaryXS`, stored procedure `ORD_Show_OrdPen_OrdSum` over the view `VOrdSum`; this job calls neither of them).

Each mail holds:

- no greeting by default (`Dear All,` was removed 2026-12-24 at the owner's request; a group may set its own `greeting`, shown above the tables);
- a summary (the owner's sketch, 2026-12-23, drawn again 2026-12-24): one table per sales name, titled `Team: <sales name>`, with the Total row right under the headings and then one row per customer code: code, Orders, Qty, `Amount $` (USD; `$` at the left edge of the cell, the number at the right, as in the Approve Date mail). The heading over the codes is the age of the orders (`> 6 Months`);
- only when `attachExcel` is `true` (off by default in the code; the owner turns it on in the live config, 2026-12-25; a download link is still planned): the order list itself as attached Excel files, one per sales name (Order, Cust, PO, Date, Fac Due, Plan, Qty, Balance, QC %), so each reader opens the file of their own team and can sort and filter. The mail body does not name the files (removed 2026-12-25: a long name broke over two lines, and the attachment list shows it).

A group with no old pending order that Friday gets no mail. An order whose sales name no group owns (and no group has `"*"`) goes in no mail: the run message and the Run by Hand tab list those names, so no order drops out unseen.

## Where to change things (Old Pending)

| I want to... | Edit this | Restart backend? |
|--------------|-----------|------------------|
| Add a sales person (one more mail) | `backend/config/autoJobs.json` -> `jobs.oldPending.groups[]` (`name`, `sales`, `to`, `cc`, `bcc`) | No |
| One mail with every sales name | one group with `"sales": "*"` | No |
| Change the age window | `jobs.oldPending.minMonths` (6) and `maxMonths` (`null` = no upper limit, the default) | No |
| Attach the Excel files | `jobs.oldPending.attachExcel: true` (default `false`: no file) | No |
| Change the order prefixes | `jobs.oldPending.prefixes` (`["BBC", "BBQ"]`) | No |
| Add a greeting line to one mail | `groups[].greeting` (default: none) | No |
| Turn the job on or off, change the send time | `jobs.oldPending.enabled`, `jobs.oldPending.time` (`"08:00"`, Thai time) | No |
| Change the sender name | Leave unset: the mail goes out as CLL Jewelry (`MAIL_FROM` in `.env`). `jobs.oldPending.fromName` overrides it for this job only. | No |
| Change retry / give-up time | `jobs.oldPending.retryEveryMinutes / giveUpAfterMinutes` | No |
| Change how the mail looks: column widths, font sizes, row heights, headings, start of the subject | `backend/jobs/oldPendingJob.js`, the block "Look of the mail" near the top (`COLS`, `..._FONT`, `..._PAD`, `HEADS`, `SUBJECT_PREFIX`); nothing else needs a change. The colours are in `backend/jobs/mailTheme.js` | Yes |
| Change the Excel files | `backend/jobs/oldPendingExcel.js` | Yes |
| Change which orders count | `backend/services/oldPendingService.js` | Yes |

Saving any backend file, `config/autoJobs.json` included, restarts the backend when it runs under nodemon. Do not save it just before a job's send time.

## Config block

The template is the `oldPending` block of `backend/config/autoJobs.example.json` (`enabled: false`, one placeholder group). Copy it into `backend/config/autoJobs.json` (not in git) and type the real groups there; addresses never go in the example file or in the code.

```json
"oldPending": {
  "enabled": false,
  "time": "08:00",
  "retryEveryMinutes": 5,
  "giveUpAfterMinutes": 120,
  "prefixes": ["BBC", "BBQ"],
  "minMonths": 6,
  "maxMonths": null,
  "groups": [
    { "name": "All", "sales": "*", "to": ["name@clljewelry.com"], "cc": [], "bcc": [] }
  ]
}
```

- `name`: the group's name in the subject (`(All)`) and the page; unique, case ignored. Left out, the first sales name is used (`All` for `"*"`).
- `sales`: the exact `OrdHD.SalesName` values of the group (case ignored, a part of a name is no match). The database keeps combined names (the sales person and assistants, such as `SalesA-Assistant1`), and one person can have several: put all of them in one group. A sales name may be in one group only. `"*"` (alone in the list, at most one group) = every sales name that no other group lists, also a new one, so one group with `"*"` gives one mail with every team; a group with named people beside it keeps its own names. To see the names that have orders now, open the **Run by Hand** tab on the page or run `node scripts/test-old-pending.js --db`.
- `to`, `cc`, `bcc`: `@clljewelry.com` addresses only. Every group needs at least one `to`, also a group that has no orders this week: **one group with a wrong or empty `to` stops the whole run before anything is read or sent** (the page lists it in red and keeps the send button off).
- A mistake in the block (no groups, a name used twice, a sales name in two groups, `"*"` with other names or in two groups, a number out of range) is refused with a clear message. The Run by Hand tab shows the mistake at once; the scheduled run fails on the next Friday (on other days the scheduler does not wake the job).

## How a run works

Job id `oldPending`, label "Old Pending Orders Mail", one run a day (`time`), state key `oldPending`. Steps: Scheduled time, Read orders, Send mail, Mail server accepted. Retries and give-up follow the shared rules.

- **Friday only:** the job declares `runDays: [5]` (see [auto-jobs.md](auto-jobs.md), Run days). On any other day the scheduler does not wake it: no run, no database read, no history row. The page shows Not today ("Runs on Fridays only") and the next Friday 08:00. A Friday that is a holiday still sends. The guard inside `run()` stays (a scheduled call on another day answers Skipped, "Not a Friday").
- **Order of work:** check the block, check the recipients of every group, one SELECT, split the orders by group in Node, then for each group that has orders build its mail (and, with `attachExcel`, its Excel files, one per sales name) and send it.
- **Several mails in one run:** each mail the server accepts is written to `backend/data/old-pending-sent.json` (the date and the group names; not in git). The scheduler retries a whole run, so a retry after a failure sends only the groups still missing and nobody gets the same mail twice. A new Friday starts a new list. Only the scheduled run reads and writes this file.
- **A group that fails:** the server rejects every address of its mail, the send throws, or, with `attachExcel`, one of its Excel files cannot be built (the mail never goes out without its files). The other groups still go; the run fails and is retried after `retryEveryMinutes` with only the missing groups.
- **Send Mails (Run by Hand tab):** works on any day, sends every group that has orders now, and neither reads nor writes the sent file. So a press on a Friday before 08:00 and the 08:00 run both send, and a press after the 08:00 run sends the same mails again (the question before the press says so). Use it for a missed Friday or a check, not on a normal Friday.
- **Test mail** (the Test Mail page, `POST /api/admin/auto-jobs/oldPending/test`): the same mails (same subject, same Excel files if attached), only to the test address, with cc and bcc empty, on any day; it writes nothing.
- **No database save:** a "save" action is refused (Skipped, "This job has no database save").

## Data rule

- **Source:** `dbGeneration` `OrdHD` joined to `OrdDT`, both `WITH (NOLOCK)`: one parameterized SELECT through `queryWithDeadlockRetry`. The rules are those of the legacy form (read on 2026-12-22); no stored procedure, no view.
- **Open orders:** `OrdHD.CloseStatus = 'N'` (the legacy "pending"); cancelled lines are left out (`OrdDT.ItemStatus <> 'C'`).
- **Prefixes:** `OrdNo LIKE 'BBC%'` or `'BBQ%'` (from the config).
- **Age window:** order dates up to (send date - `minMonths`), that day included, counted back from the Thai send date; with `maxMonths` set, only from (send date - `maxMonths`). A day the target month does not have moves to its last day (31 May - 3 months = 28 Feb). With 6 months and no upper limit, a send on 25 Dec 2026 takes every open order dated 25 Jun 2026 or earlier.
- **Figures per order:** Qty = `SUM(ItemQty)`, Balance = `SUM(QCQty) - SUM(ItemQty)` (negative = still to finish), QC % (the legacy "Status") = `SUM(QCQty) / SUM(ItemQty) x 100`. It says QC is done, not that the order was shipped: an order at 100 % stays in the mail until the legacy system closes it. Amount = `SUM(ISNULL(ItemExchAmnt, ItemAmnt))` of the lines, in USD (`ItemExchAmnt` holds the USD amount; the same rule as Top Item Gallery). On 2026-12-23 every old open BBC/BBQ order was in USD.
- **Columns:** Date / Fac Due / Plan = `OrdHD.OrdDate / DueDate / PlanDate`; Fac Due is the factory due date, not the customer's (`CustDueDate`). A Fac Due or Plan date before 2000, the legacy empty date, shows blank. No Sales or Export column (the owner, 2026-12-25): each file is one sales name, `OrdHD.SalesName` (the order header, not GMCust); Cust = `OrdHD.CustCode` (code only, never the name).
- **Sort:** the Excel files are by sales name like the teams; each has the oldest order date first, the same day by order number. The mail has its teams by sales name and its customers by amount, largest first, the same amount by customer code. Grouping, sorting and totals are done in Node; amounts are rounded to the cent after adding up.
- **Checked:** on 2026-12-23, a send on 2026-12-25 with 6 months and no upper limit read 32 open BBC/BBQ orders dated up to 2026-06-25, under 3 sales names, none of them in the only group set up that day, so that group gets no mail that week. With the old 3 to 5 months window, 124 orders under 5 sales names.

## Mail layout

- **Subject:** `SSA_Old Pending Orders BBC/BBQ (SalesA) 25 December 2026` (the constant `SUBJECT_PREFIX`; the owner dropped the legacy `PO_04_` on 2026-12-25; Gregorian year; never `FW:`). A test mail has the same subject.
- **Body:** nothing above the tables (the line asking to check the orders and reply by a date was removed 2026-12-23, the greeting `Dear <name>,` on 2026-12-24; a group's own `greeting` still shows when set), then one table per sales name, 380px wide (`COLS`: 105 + 65 + 80 + 130, narrowed 2026-12-25), left aligned, 16px apart: a navy title bar `Team: <sales name>`, the heading row, the Total row (orders, Qty, Amount) and one row per customer code. The first heading is the age the orders were read with (`> 6 Months`; with `maxMonths` set, `3-5 Months`), not "Cust". Orders and Qty are centred, Amount is right aligned. Sizes and colours are those of the Approve Date mail (asked again 2026-12-24): title bar 18px, headings 16px (14px in the Approve Date mail; the owner's change, 2026-12-25), the Total row 16px bold on the light blue total background with blue numbers, customer rows 13px black and not bold, a line between columns. The sizes stand in one block at the top of the job file, with the names `approveDateJob.js` uses (restructured 2026-12-25 because the owner changes them by hand), but they are not shared: a later change of one mail does not change the other. The column widths are written on the heading cells too, because classic Outlook does not follow `<col>` (measured in Word 2026-12-25: 110 / 77 / 73 / 120 instead of 105 / 65 / 80 / 130, and different in every team table).
- Orders and Qty as whole numbers, Amount with two decimals, all with thousands separators. A customer whose lines have no price shows 0.00. No order number, PO, date, Balance or QC % in the mail: those are in the Excel file.
- Table layout and inline styles only, no images (Outlook desktop), plus a plain-text version. Colours and fonts come from `backend/jobs/mailTheme.js` (`REPORT`).

## Excel file

Only with `attachExcel: true`; off by default.

- One file per sales name in the mail (asked 2026-12-23), named `Old_pending_<sales name>_<day>_<Mon>_<year>.xlsx`, for example `Old_pending_SalesA-Assistant1_25_Dec_2026.xlsx` (chosen 2026-12-23: the team first so a reader finds their file, the date so two weeks do not overwrite each other, `_` instead of spaces, characters Windows refuses become `-`); a blank sales name is `(blank)`. The files come in the order of the team tables. Built in memory with `exceljs` (loaded on first use), never saved on the disk.
- One sheet, `Old pending orders`: the heading row (navy, frozen), one row per order of that sales name, oldest order date first, and a Total row whose `SUBTOTAL` formulas follow the filter (Excel recalculates them on open). The filter covers the heading and the order rows; the Total row stays outside it.
- Real dates (`dd/mm/yy`), real numbers (`#,##0`), QC % as a percent (`0%`) coloured like the legacy Status (green from 85 %, orange from 50 %, red below); a PO that starts with `=` stays text. Landscape, one page wide, the heading row repeats on every printed page.
- Why an attachment and not a link: a link needs a public address and a login, and the app runs on the owner's machine (decided 2026-12-22).

## Run by Hand

On the Run by Hand tab (Auto Jobs > Old Pending Orders Mail):

- **Old orders now** says how many orders, mails and readers a send now would have. The orders are read when the tab opens, and again with **Check Again** (one SELECT, no Excel file, nothing sent). The list under it has one line per mail: the group and its orders (and, with `attachExcel`, how many Excel files), the sales names in it with their orders (a name without orders is not shown), and its readers. Names no group owns stand in one line "In no mail". The page reads the config fresh, so a group added to the file shows on the next read without a page reload.
- **Send Mails** asks first (how many mails, how many people, and whether the readers get them twice today), then sends every group that has orders now (with one Excel file per sales name when `attachExcel` is on). It uses the lowest severity colour (`erp-btn--risk-low`: it only sends mail). Off while a round is working, when the job is disabled, when no mail would be sent, and when a group has wrong recipients ("Nothing can be sent until the addresses in red below are fixed").
- **Preview Mail** is on the Mail tab. It shows the mail of the first group (config order) that has orders, as it would be sent (without the Excel file); when no group has orders the reason stands beside the button.
- Admin only, at most one run every 20 seconds per job. Endpoints (shared Auto Jobs routes): `GET /api/admin/auto-jobs/oldPending/peek`, `GET /api/admin/auto-jobs/oldPending/preview`, `POST /api/admin/auto-jobs/oldPending/run` with `{ "action": "mail" }`.

## Files

| Path | Purpose |
|------|---------|
| `backend/jobs/oldPendingJob.js` | The job: the look of the mail (block at the top), the mail, block check, Friday rule, sent file, Run now data (`peek`), Preview |
| `backend/jobs/oldPendingExcel.js` | The Excel files, one per sales name (`teamFiles`, `buildExcel`); used only with `attachExcel` |
| `backend/services/oldPendingService.js` | SELECT-only read of the orders (`OrdHD` + `OrdDT`), age window, split by group |
| `backend/jobs/registry.js` | Job list (`oldPending` is listed; the config decides whether it runs) |
| `backend/config/autoJobs.example.json` | Config template (`oldPending` block, disabled, one placeholder group) |
| `backend/data/old-pending-sent.json` | Written by the scheduled run: the groups already mailed today (not in git) |
| `backend/scripts/test-old-pending.js` | Checks with stubbed mail, database and config; `--db` reads the real orders |
| `frontend/src/components/dashboard/autoJobs/PendingHandRun.tsx` | The Run by Hand tab: the orders now, one line per mail, Send Mails. The parts every mail shares are in [auto-jobs.md](auto-jobs.md#files-shared) |
| `frontend/src/services/autoJobsAPI.ts` (`fetchOldPendingPeek`), `frontend/src/types/autoJobs.ts` (`OldPendingPeek`) | Run now data for the page |

## Tests

- `node scripts/test-old-pending.js` (logic only): age window, block mistakes, grouping, the summary mail (teams, customer rows, amounts to the cent, totals, column widths, plain text), the Excel file, every `run()` path (scheduled, retry after a failed group, manual send, test mail, dry run, save, Excel failure, database error), the scheduler on Thursday, Friday and Saturday, retry, disabled, status view, registry, Run now data and Preview. Mail, database and config are stubs and every run uses a temporary sent file; the last check proves the real `data/old-pending-sent.json` is unchanged. No mail is sent. The checks take the start of the subject and the sizes from the job, so changing them by hand breaks no check.
- `--db` also reads the real orders for today (or `--day=YYYY-MM-DD`) and prints the order count and USD amount per sales name and group of the real config (SELECT only; no customer, no address).
- `node scripts/test-run-days.js` and `node scripts/test-mail-colours.js` must still pass.

## Open questions (not decided by the owner yet)

- The send time: 08:00 (the brief) or 18:22 (the time of the legacy mail).
- The recipients of the other sales people, and two Cc people of the legacy mail whose addresses are not known yet.
- Reply-To: the legacy mail asked the readers to reply to a sales coordinator. `mailService` has no Reply-To; adding one changes a file every job shares and needs the owner's OK first.

## Known limits

- The Mail tab shows no reader list and no per-address server answers: the shared status view reads only job-level `to` / `cc`, and this job keeps its recipients per group (the Run by Hand tab shows them).
- No button on the page downloads the Excel file (with `attachExcel` it is in every mail and a dry run in a script returns it).

## Rules that must stay

- **Database:** SELECT only on `OrdHD` / `OrdDT` `WITH (NOLOCK)`, parameterized, one query. No write, no stored procedure, no new SQL object.
- **Customers:** by code only. Never add the customer name (mail, Excel file, page, logs).
- **Test mail:** only to the test address, the same subject as the real mail, nothing written.
- **Colours:** none in the job file; they come from `backend/jobs/mailTheme.js` (`node scripts/test-mail-colours.js`).
- **Excel files:** with `attachExcel` on, a group's mail never goes out without them.
