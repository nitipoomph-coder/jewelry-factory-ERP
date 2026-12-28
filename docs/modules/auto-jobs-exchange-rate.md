# Auto Jobs: Exchange Rate Mail (`exchangeRate`)

Job 5 of Auto Jobs. Shared parts (scheduler, switch, recipients, `.env`, page) are in [auto-jobs.md](auto-jobs.md). Database use: SELECT only (one table, `CostDB.dbo.ExchangeRate`).

## What it does

Built and registered, **off until you add its block** to `config/autoJobs.json` (the example block has `enabled: false`). Once a month, on `dayOfMonth` at `time` (Thai time), it emails the month's rates of the Item Cost program (layout from the owner's sketch, 2026-12-25):

1. **Rate table:** one heading row (Month, USD-THB, EUR-THB, RMB-THB, HKD-THB, TWD-THB; from the owner's picture, 2026-12-28, without its Chinese line) and one row for the month, e.g. `Jan27 | 33.64 | 37.078 | ...` (month written as in the owner's sketch), baht per 1 unit.
2. **USD - THB chart:** twelve months, this year (blue) against last year (dark orange), the lines named by the short year (`27`, `26`) as in the sketch; every point of both lines carries its value (owner's choice, 2026-12-25): the higher point of a month has its value above, the lower one below; each year's values have the colour of its line. A month with one year only has its value below a low point, else above.
3. **Four small charts:** EUR, RMB, HKD and TWD against THB, the same kind, two per row; only this year's latest value is written.

Subject: `Exchange Rate January 2027`. No customers. Nothing is written anywhere.

## How the rates in the table are made (found 2026-12-25)

A month's row = the Bank of Thailand **monthly average, buying transfer rate, of the month before** (December 2026 row = November 2026 average), rounded half up: USD to 2 decimals, the others to 3 (RMB = CNY). All 48 values of USD, EUR, RMB and HKD for 2026 match the BOT API `MONTHLY_AVG_EXG_RATE` (compared read only). The owner confirmed TWD follows the same method on the BOT web page (November 2569 = 1.032).

- The BOT API (`gateway.api.bot.or.th/Stat-ExchangeRate/v2`, header `Authorization`) has 19 currencies and **no TWD**; TWD is a foreign market rate shown on the BOT web page only, which does not answer programs.
- The owner added the API token to `.env` as `BOT_API_TOKEN`. **No code reads it yet.**

**Open questions:** when and to whom the mail goes; whether the job should later **write** the rates into `CostDB.dbo.ExchangeRate` itself. Writing is **not allowed** today: it would need the owner's decision, a new controlled exception in `CLAUDE.md` (like the silver rate save) and a way to get TWD.

## Where to change things (Exchange Rate)

| I want to... | Edit this | Restart backend? |
|--------------|-----------|------------------|
| Change the day of the month | `backend/config/autoJobs.json` -> `jobs.exchangeRate.dayOfMonth` (1-28) | No (read every time) |
| Change the send time | `jobs.exchangeRate.time` (`"09:00"`, Thai time) | No |
| Change To / CC / BCC (its own lists) | `jobs.exchangeRate.to / cc / bcc` | No |
| Change retry / give-up time | `jobs.exchangeRate.retryEveryMinutes / giveUpAfterMinutes` | No |
| Change the subject start, chart sizes, card width | The block at the top of `backend/jobs/exchangeRateJob.js` (`SUBJECT_PREFIX`, `MAIN_CHART`, `SMALL_CHART`, `AXIS_TITLE`, `PAIR_SUFFIX`, `CARD_WIDTH`) | Restarts by itself (nodemon) |
| Change chart colours | `backend/jobs/mailTheme.js` -> `FX_CHART` | Restarts by itself |

## Config block

```json
"exchangeRate": {
  "enabled": false,
  "dayOfMonth": 1,
  "time": "09:00",
  "retryEveryMinutes": 5,
  "giveUpAfterMinutes": 120,
  "to": ["name@clljewelry.com"],
  "cc": [],
  "bcc": []
}
```

`dayOfMonth` 1 and `time` 09:00 are placeholders until the owner answers. Pick a day **after** the month's rate is keyed.

## How a run works

Job id `exchangeRate`, label "Exchange Rate Mail", one run a day (`time`), state key `exchangeRate`. Steps: Scheduled time, Read rates, Send mail, Mail server accepted.

- **Day of the month:** the job declares `runDates: () => [jobs.exchangeRate.dayOfMonth]` (shared helper `backend/jobs/runDays.js`, see [auto-jobs.md](auto-jobs.md)). The scheduler wakes it on that day only; the page shows **Not today** ("Runs on the 1st of each month only") and the next run date on the other days. A missing or bad `dayOfMonth` (not a whole number 1-28) makes the job never run, and the page says "a day of the month that is not set"; it does not stop the backend. 29-31 are refused because not every month has them.
- **Month:** the Thai date of the run. The mail shows that month; "this year" and "last year" follow its year.
- **Month not keyed yet:** no row for the month, or every currency 0 / empty, makes the run **fail** with `The rate of January 2027 is not in the Item Cost table (CostDB.dbo.ExchangeRate) yet`. The shared retry then tries again every `retryEveryMinutes` until `giveUpAfterMinutes`, so a rate keyed a little after the send time still goes out; after that the day is given up. The job has no Run now button yet, so a given-up month is not sent to the real recipients until one is added. Chosen by the implementation, not the owner.
- **A currency not keyed:** shows `-` in the table; its chart line has a gap.
- **Charts are extra:** if a chart cannot be drawn, the mail goes out with the table only (the run message ends with `charts skipped`).
- **Test mail and Preview:** work on any day with the month of that day (Test Mail page). The test mail goes only to the test address (shared rule). `POST /api/admin/auto-jobs/exchangeRate/run` with `mail` would also send on any day, but no page button calls it yet.

## Data rule

- **Source:** `CostDB.dbo.ExchangeRate WITH (NOLOCK)`, the Item Cost program's table: `ID`, `Run_ID`, `Create_Date`, `Last_Update`, `USD_THB`, `EUR_THB`, `RMB_THB`, `HKD_THB`, `TWD_THB` (baht per 1 unit, `decimal(18,3)`), and `EUR_USD`, `RMB_USD`, `HKD_USD`, `TWD_USD`.
- **One row per month:** `Create_Date` is the 1st of the month (the time part is a stamp). The table has no key or index; when a month has several rows the one with the latest `Last_Update` wins, then the highest `ID`.
- **0 / NULL = not keyed:** July to December 2025 are all 0 on CLLDBS (checked 2026-12-25); they are gaps, never a drop to 0.
- **The `*_USD` columns are not read:** they are `USD_THB / X_THB` (units of the currency per 1 USD; `EUR_USD` 0.907 = 33.64 / 37.078), not the market EUR/USD rate.
- **Read range:** 1 January last year up to the end of the send month, one parameterized query with `queryWithDeadlockRetry`. Choosing, grouping and the charts are done in Node.
- **Seen on 2026-12-25:** all twelve 2026 rows were keyed on 2026-12-22 (the December row before the month ended); January 2026 `TWD_THB` = 0.854 while the other months are about 1.0 (looks like a typing slip; not changed, told the owner).

## Mail layout

REPORT look (Calibri, navy title band), card 680px wide. Rate numbers in blue, two decimals at least and three when the table has them (`33.64`, `37.078`, `0.854`). The charts are PNG images (resvg, 2x) attached inline (`cid:`), like the silver mail: Outlook desktop shows them. The charts have the look of the silver rate chart (owner, 2026-12-28): Segoe UI, thin lines, grid both ways, axis values on both sides, month names turned upright, legend at the bottom centre. The big chart also has the upright axis title `THB per 1 USD` (the small charts have none: their heading names the currency and they are narrow).

**One colour per year**, for the line and its values: this year blue, last year dark orange, values with a white outline. The silver chart writes orange values on a blue line; that was rejected here because with two lines a reader could not tell which year a value belongs to.

## Files

| Path | Purpose |
|------|---------|
| `backend/jobs/exchangeRateJob.js` | The job: day-of-month rule, month check, mail layout, charts, Preview, peek; words and sizes in one block at the top |
| `backend/services/exchangeRateService.js` | SELECT-only read of `CostDB.dbo.ExchangeRate`, one row per month, 0 = not keyed, `rateText` |
| `backend/services/exchangeRateChart.js` | The year-on-year chart (SVG -> PNG) |
| `backend/jobs/runDays.js` | `runDates` (days of the month) next to `runDays` |
| `backend/jobs/mailTheme.js` | `FX_CHART` colours |
| `backend/jobs/registry.js` | Job list |
| `backend/config/autoJobs.example.json` | Config template (`exchangeRate` block, disabled) |
| `backend/scripts/test-exchange-rate.js` | Checks with stubbed mail and database; `--db` reads the real rates and writes `tmp/exchange-rate-preview.html` |

No own card on the Auto Jobs page yet: the job uses the general job card (status, steps, recipients). Preview and Send Test are on the Test Mail page.

## Tests

- `node scripts/test-exchange-rate.js` (rate format, one row per month and tie-break, 0 = not keyed, day from the config, wrong day skipped, month not keyed = throws, mail with table and five inline charts, test mail only to the test address, dry run). `--db` also reads the real table (SELECT only) and writes the mail as an HTML page.
- `node scripts/test-run-days.js` (days of the month, next run date, bad values) and `node scripts/test-mail-colours.js` must pass.

## Rules that must stay

- **Database:** SELECT only on `CostDB.dbo.ExchangeRate WITH (NOLOCK)`, parameterized, one query. No write, no stored procedure, no new SQL object. Writing the rates is a separate decision of the owner (see Open questions).
- **Customers:** none in this mail.
