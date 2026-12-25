# Auto Jobs: Sales Target Mail (`salesTarget`)

Job 3 of Auto Jobs. Shared parts (scheduler, switch, recipients, `.env`, page) are in [auto-jobs.md](auto-jobs.md). Database use: SELECT only (one view, `dbo.VW_Web_SalesAllOrdersHD`).

## What it does

Built, **off until you add its block** to `config/autoJobs.json`. Every Friday at 18:15 Thai time it emails four figures in USD, replacing the mail the owner wrote by hand (the hand-written mail used the subject `SSA_PO_02_Sales Amount Weekly <date> $<amount>`; this job sends `SSA_Sales Amount Weekly <date> $<amount>`):

| Figure | Rule |
|--------|------|
| Target | The month's target from the config (`jobs.salesTarget.targets["YYYY-MM"]`) |
| Achieved | Sales from the 1st of the month up to and including the send date (month to date, not chained from the week before) |
| Amount to achieve Target | Target minus Achieved, never below zero (a month above target shows `$ 0.00`) |
| % to Target | Achieved / Target, rounded to a whole percent; the real number even above 100 (112 %) |

Nothing else is in the mail: no greeting, no customers, no EUR line.

## Where to change things (Sales Target)

| I want to... | Edit this | Restart backend? |
|--------------|-----------|------------------|
| Set the target of a month | `backend/config/autoJobs.json` -> `jobs.salesTarget.targets` (`{ "2026-12": 1500000 }`, key `YYYY-MM`, number in USD) | No |
| Change To / CC / BCC (its own lists) | `jobs.salesTarget.to / cc / bcc` | No |
| Change the send time | `jobs.salesTarget.time` (`"18:15"`, Thai time) | No |
| Change the sender name | Leave unset: the mail goes out as CLL Jewelry (`MAIL_FROM` in `.env`). `jobs.salesTarget.fromName` overrides it for this job only. | No |
| Change retry / give-up time | `jobs.salesTarget.retryEveryMinutes / giveUpAfterMinutes` | No |
| Change the subject start (`SSA_Sales Amount Weekly`), mail layout | `backend/jobs/salesTargetJob.js` (`SUBJECT_PREFIX`, `buildEmail`) | Yes |
| Change which sales count | The view `VW_Web_SalesAllOrdersHD` (owner only, `backend/sql/views/VW_Web_SalesAllOrdersHD.sql`) and `backend/services/salesTargetService.js` | Yes |

## Config block

Add by hand to `backend/config/autoJobs.json` (the real file is not in git; the template is `autoJobs.example.json`, `enabled: false` there). Recipients are plain `@clljewelry.com` addresses.

```json
"salesTarget": {
  "enabled": true,
  "time": "18:15",
  "retryEveryMinutes": 5,
  "giveUpAfterMinutes": 120,
  "to": ["name@clljewelry.com"],
  "cc": [],
  "bcc": [],
  "targets": { "2026-12": 1500000 }
}
```

## How a run works

Job id `salesTarget`, label "Sales Target Mail", one run a day (`time`), state key `salesTarget`. Steps: Scheduled time, Read sales, Send mail, Mail server accepted. Retries and give-up follow the shared rules.

- **Date:** the Thai date at run time. The month and the target use that Thai calendar day.
- **Friday only:** the job declares `runDays: [5]` (shared helper `backend/jobs/runDays.js`, see [auto-jobs.md](auto-jobs.md)). The scheduler does not wake it on any other day: no run, no database read, no history row. The page shows **Not today** ("Runs on Fridays only") and the next Friday 18:15, with no countdown and no attempts. A Friday that is a holiday still sends. The guard inside `run()` stays (a scheduled call on another day answers Skipped, "Not a Friday", no mail); Run now and the test mail work on any day.
- **No target:** when the month has no entry in `targets`, or it is not a positive number, the run is **Skipped** with the message `No sales target for 2027-01: add "2027-01" under jobs.salesTarget.targets ...` (no mail). The Auto Jobs page shows the message in the answer on top and under History, and the Run by Hand tab shows it in place of the figures, with **Send Mail** off. A skipped day is not retried: add the target, then press **Send Mail**.
- **Manual send and test mail:** the Friday rule applies to the scheduled run only. **Send Mail** under Run by Hand (and the test mail) works on any day and sends the month to date of that day. This was chosen by the implementation, not by the owner: ask if it should be Friday only.
- **Percent rounding:** whole percent by normal rounding, so 99.6 % shows 100 % while a small amount to achieve is still left. Ask the owner if it should round down.

## Mail layout

- **Subject:** `SSA_Sales Amount Weekly 18 December 2026 $1,223,513.08` (Gregorian year; the amount in the subject = Achieved, with `$` before it and no space like the hand-written mail (decided 2026-12-23: the money sign always stands before the number); a test mail has the same subject and goes only to the test address). The pattern start is the constant `SUBJECT_PREFIX`.
- **Page:** same style as the Approve mail: a navy heading bar `Sales Amount Weekly 01 – 18 December 2026` (the period shows the figure is cumulative, day numbers have two digits; on the 1st it shows one day, `01 December 2026`), then a strip of 4 cells (Target, Achieved, Amount to achieve Target, % to Target). The card keeps the full width of the mail with four equal cells (a fixed 710px card was tried on 2026-12-23 and dropped, a very long number could run over the cell line). The money sign stands before the number (`$ 1,223,513.08`), the percent sign after it (`82 %`); the subject and the run message put it before the number too, without a space (`Achieved $1,223,513.08 of $1,500,000.00 (82 %)`, decided 2026-12-23). The Auto Jobs page writes the same figures as `$1,223,513.08` and `82 %`. Numbers in blue. Table layout and inline styles only, no images (Outlook desktop). No greeting line.

## Data rule

- **Source:** `dbGeneration.dbo.VW_Web_SalesAllOrdersHD WITH (NOLOCK)`, created by the owner on 2026-12-18: one row per order, the legacy VB rule. It leaves out the prefixes BBP / BBK / BBS / BBL / BBT / BBD and inactive customers, has no PO filter and keeps cancelled orders (the legacy Yearly Sales report counts them). Changed on 2026-12-18 from the line view `VW_Web_SalesAllOrders`: line amounts differ from the header total on some orders, so the mail would not have matched the legacy report.
- **Achieved** = `SUM(OrderAmnt)` (the order header total `SumOrdExchAmnt`, already USD, once per order) where `OrdDate >= first of the month` and `OrdDate < send date + 1 day`. Never sum `SumOrdExchAmnt` from the line view: it repeats on every line.
- **Checked:** 1-22 Dec 2026 gives 2,067,218.51 USD (1,030 orders), equal to the legacy report (checked on 2026-12-22, `node scripts/test-sales-target.js --db --day=2026-12-22`). Orders keyed late move the total of a past date: for 1-18 Dec the same view gave 817 orders and 1,638,007.77 USD when read early on 2026-12-18, and 996 orders and 2,003,272.01 USD when read again later, so a mail sent at 18:15 can be lower than a report made afterwards. The 1,223,513.08 in the subject example above is only a format sample.
- One query, parameterized, `queryWithDeadlockRetry`; totals, rounding to cents, percentages and the target are calculated in Node. Money is rounded to cents.

## Run by Hand

The Run by Hand tab shows the same four figures as the mail (the month so far, up to and including today) and **Send Mail** (asks first). The schedule keeps its round after a press, so the question says when the readers would get the mail twice. The button uses the lowest severity colour (`erp-btn--risk-low`: it only sends a mail, nothing is written to the database). It is off while a round is working, when the job is disabled, and when there are no figures (no target for the month, or the database could not be read; the reason stands in place of the figures). **Check Again** reads the sales again; **Preview Mail** is on the Mail tab. Admin only, at most one run every 20 seconds per job, never saves anything.

## Files

| Path | Purpose |
|------|---------|
| `backend/jobs/salesTargetJob.js` | The job (Friday rule, target check, mail layout, Run now data, Preview) |
| `backend/services/salesTargetService.js` | SELECT-only month-to-date read, target lookup, the four figures |
| `backend/jobs/registry.js`, `backend/jobs/statusView.js` | Job list; `statusView` passes `sales` (the figures of the run) to the page |
| `backend/config/autoJobs.example.json` | Config template (`salesTarget` block, disabled) |
| `backend/scripts/test-sales-target.js` | Checks with stubbed mail and database; `--db` reads the real month to date |
| `frontend/src/components/dashboard/autoJobs/SalesHandRun.tsx` | The Run by Hand tab: the month so far and Send Mail. The parts every mail shares are in [auto-jobs.md](auto-jobs.md#files-shared) |
| `frontend/src/config/autoJobPreview.ts` | Sample Sales Target job and history for `?preview=1` |

## Tests

- `node scripts/test-sales-target.js` (logic only: Friday rule, target rules, rounding, mail text, `run()` paths, the scheduler on Friday and Saturday (Saturday leaves no state and no history row), retry, status view (Not today on other days, next Friday 18:00, the script's own sample time); mail and database are stubs, no mail is sent). `--db` also reads the real month to date (SELECT only).
- `node scripts/test-run-days.js` (the shared run-days helper) and `node scripts/test-approve-date.js` must still pass.

## Known limits

- History rows "Not a Friday, no mail" written before the run-days change (2026-12-21) stay in the shared history until newer rows push them out (limit 200 rows). New ones are no longer written.

## Rules that must stay

- **Database:** SELECT only on `dbo.VW_Web_SalesAllOrdersHD WITH (NOLOCK)`, parameterized, one query. No write, no stored procedure, no new SQL object.
- **Mail build:** table layout and inline styles only, no images (Outlook desktop).
- **Customers:** this mail shows none; never add customer names.
