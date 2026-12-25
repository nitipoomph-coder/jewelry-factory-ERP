# Auto Jobs: Silver Rate Mail (`silverRate`)

Job 1 of Auto Jobs. Shared parts (scheduler, switch, recipients, `.env`, page, Clawd) are in [auto-jobs.md](auto-jobs.md). Database use: SELECT only for the mail charts, and an optional rate save (INSERT + UPDATE) that is **off by default and allowed on the ITSP test server and the CLLDBS production server only**.

## What it does

Every day at 08:00 Thai time (`time`) the backend reads the Silver price (USD/oz) from Kitco and emails it. It skips Saturday and Sunday (Kitco has no bars). The mail also carries three charts, **1 Week Silver** (last 7 Mon-Fri dates, no weekend slots), **this month** (title like `Dec 2026 Silver`; x axis is day 1 to the last day of the month, the line stops at the latest data day) and **1 Year Silver** (calendar axis) (London Fix, last entry of each day, from `CostDB.dbo.Info_UpMatCurr`). The job can also save the rate to the database (see "Save rate to database" below); it is **off by default**. Under the date headline the mail has a small baht table (THB per kilo from the Bangkok Bank rate, see "Baht table" below).

## Where to change things (silver)

| I want to... | Edit this | Restart backend? |
|--------------|-----------|------------------|
| Change To / CC / BCC, time, retry, pause | `backend/config/autoJobs.json` → `jobs.silverRate.*` (see the shared table in [auto-jobs.md](auto-jobs.md)) | No |
| Send it at 08:00 and 09:00 (several rounds a day) | `jobs.silverRate.times`: `["08:00", "09:00"]` in place of `"time"` (see "Two rounds a day" below) | No |
| Change the Kitco price hour | `jobs.silverRate.priceTime` (`"HH:00"`, default `"08:00"`; not later than `time`) | **Yes** |
| Change the sender name | Leave unset: the mail goes out as CLL Jewelry (`MAIL_FROM` in `.env`). `jobs.silverRate.fromName` overrides it for this job only. | No |
| Change the mail subject / body | `backend/jobs/silverRateJob.js` (builds subject, html, text) | Yes |
| Turn the baht table off or on again | The **Baht table** switch on the Mail tab of Silver Rate on the Auto Jobs page (admin, asks before it changes). Saved in `backend/data/silver-mail-options.json` on this machine; no file = on | No |
| Change the baht table (rows, the 31.1 divisor, the source line, its look) | `bahtTable`, `bahtPerKilo`, `bahtTableHtml` in `backend/jobs/silverRateJob.js` | Yes |
| Change where the baht table gets its exchange rate | `backend/services/bankRateService.js` (and `readBahtRate` in `silverRateJob.js`) | Yes |
| Change the price source | `backend/services/silverPriceService.js` | Yes |
| Change which rows / value the charts use (table, which row of the day, window) | `backend/services/silverHistoryService.js` | Yes |
| Turn the database save on/off, allowed hosts, rounding offset, Modify_User | `backend/config/autoJobs.json` → `jobs.silverRate.dbWrite` | **Yes** (read on every run) |
| Change what the database save writes | `backend/services/silverRateDbService.js` | Yes |
| Change the chart look (size, colours, axis labels) | `backend/services/chartImage.js` | Yes |
| Add / rename a chart in the mail | `CHART_SPECS` in `backend/jobs/silverRateJob.js` | Yes |
| Change the mail width / column split | `LEFT_WIDTH`, `RIGHT_WIDTH`, `SINGLE_WIDTH` in `backend/jobs/silverRateJob.js` | Yes |

## How a run works

At `time` (08:00 by default): read Kitco → save rate to the database (only when enabled) → build mail → send. Retry and give-up rules are the shared ones.

### Two rounds a day (08:00 and 09:00)

A reader asked for the mail at 08:00 and at 09:00 (2026-12-23). Set `"times": ["08:00", "09:00"]` in place of `"time"` in `jobs.silverRate`. Each time is its own round with its own retries (state keys `silverRate#0800`, `silverRate#0900`). The Today tab of the page shows both rounds side by side, step by step, and the answer above it speaks for both, so a failed 08:00 round stays visible after a good 09:00 round. The Mail tab shows the mail server's answers of the latest round that sent. Both rounds do the full job (read the price, save, mail) with these differences (`roundPlan` in `silverRateJob.js`):

- **Price hour:** the first round reads `priceTime` (08:00 by default); a later round reads the hourly bar of its own hour (09:00 = the 09:00 bar; a time like 09:30 still reads the 09:00 bar, Kitco has whole hours only). The subject and headline show that hour.
- **Market holiday (later round only):** when the round's hour has no Kitco price and the last 3 hourly bars up to that hour do not move at all (open = high = low = close, the same value), the market is closed (e.g. 25 Dec). The round then sends the price the market stopped at, with **Market closed. Latest price shown.** at the top of the mail, and saves its row as usual with that price (`closedMarketPrice` in `silverRateJob.js`, owner 2026-12-25). The exchange rate is read as on any day. When the bars still move (Kitco is late) or Kitco cannot be read, the round fails and retries as before. The first round (08:00) is unchanged: on a holiday it fails until it gives up.
- **Database save:** the first round saves only when the day has no row yet, as before. A later round **always adds one more row** for the day, even after the 08:00 row (owner, 2026-12-23), so the 09:00 price becomes the day's newest rate and the `Mat_CllRange` mark moves to it. It adds one row only: when the day already has a row saved at or after its time (its own save before a mail retry, or a press since then), it skips the save (` | database skipped: a row was already saved at 09:00:40 today`). If the day's rows cannot be read it does not save (` | database save failed: ...`), the mail still goes.
- **Give-up time:** keep `giveUpAfterMinutes` under 60 (for example 55), so a late 08:00 round has given up before the 09:00 round starts and readers never get both mails at nearly the same time.
- **Run now:** a press ends the round whose time has come last (a press at 08:30 ends the 08:00 round, a press at 09:10 the 09:00 round), see "A press and the scheduled round".
- **Check:** `node scripts/test-silver-rounds.js` (stubs only: no network, no database, no mail).

The Kitco value is the open of the hourly bar of `priceTime` (`"HH:00"` Thai time, default `"08:00"` = the bar that starts at 01:00 UTC). Set `priceTime` to use another hour, for example `"time": "10:00", "priceTime": "10:00"`. The mail text, the +/- change (against the previous trading day at the same hour) and the rate saved to the database all use that hour. `priceTime` must be a whole hour and not later than `time`, otherwise the run fails with a clear message. The manual buttons ignore `priceTime` (they use the latest price). The scheduler reads the config at start, so restart the backend after changing it.

## Baht table (THB per kilo)

A reader asked for it on 2026-12-23 (they worked the price out by hand from the mail). A table that copies the reader's own table sits under the date headline, above the card:

| Row | Value |
|---|---|
| Silver Spot Price (USD/Oz) | The same number as the subject and the big number of the mail |
| Exchange Rate (THB/USD) | The Bangkok Bank **Buying TT** from `bankRateService.js` (the same rate, and the same five-minute cache, as `Curr_Usd` of a saved row) |
| Silver Price (THB/KG) | `price / 31.1 * rate * 1000`, whole baht with a thousands comma |

- **Formula and rounding:** `USD/oz / 31.1 * THB/USD * 1000`, worked out from the two numbers **as printed** (price and rate with two decimals), so a calculator on the mail gives the printed result. Example: 41.47 and 34.18 give 45,577. The divisor is **31.1 on purpose**, it is the reader's own number. The exact troy ounce (31.1035, used by the Gram row of the card) would print 5 baht less (45,572) and would never match their calculator. The unit rows of the card (Ounce, Gram, Kilo, ...) are USD and unchanged.
- **Source line:** a small grey line under the table (not part of the grid) names the source and the bank's own stamp without "(update n)", for example `Exchange rate: Bangkok Bank Buying TT, 22/12/2026 15:55`. At 08:00 the first round of the day may not be out yet, so the stamp can be the evening of the day before.
- **No rate, no table:** no rate from either source (no key, timeout, HTTP error, odd answer, or a rate outside 20 to 60: the whole table is left out, the mail still goes out, and the run message adds ` | baht table left out: <reason>`. Nothing is retried. The 3% jump check against the last saved `Curr_Usd` (used for the database save) is not applied here because it needs a database read; the stamp line shows which bank round was used.
- **Every mail has it:** the 08:00 run, the manual buttons, the test mail, the dry run and the Preview all build the mail with `buildEmail`, so all show the table (each reads the rate once, cached for five minutes). It never touches the database: `Curr_Usd` of a saved row is still decided by `ttFromBankApi`.
- **On/Off switch:** the **Baht table** switch on the Mail tab of Silver Rate on the Auto Jobs page (added 2026-12-23). Off = every silver mail from then on (08:00, Run now, test mail, Preview) goes without the table, no rate is read for it, and the run message adds ` | baht table off` (a rate problem says ` | baht table left out: <reason>` instead). The choice is saved in `backend/data/silver-mail-options.json` on this machine (gitignored, `jobs/silverMailOptions.js`); no file, a broken file or no saved choice = on. The job reads it on every run (`mailBahtRate` in `silverRateJob.js`), no restart. The database save does not read it.
- **Layout:** a copy of the table the reader sent (the owner's order on 2026-12-23: "exactly like this"): Calibri bold 16 pt, a black 1 px grid round every cell, square corners, every row the same size (the THB/KG row is not bigger), the numbers centred, 395 px wide (label column 274 px, number column 121 px). The sizes were measured from the reader's picture and checked in Edge: the text widths and the row height (37 px) came out the same. The grid holds the three rows only. The rate source is one small grey line (13 px) under the table, outside the grid. The colour and the font come from `SILVER` in `jobs/mailTheme.js` (`GRID`, `GRID_FONT`); the table is the only Calibri part of the silver mail (the headline and the card stay Segoe UI) and it looks the same in the one-column and the two-column card. Two earlier looks were refused by the owner: the soft card style, then dark grey lines. Tables and inline styles only (Outlook desktop).
- **Open question (2026-12-23):** the reader's own table showed an exchange rate of 34.18. The Bangkok Bank board that day was buy 33.95 / sell 34.25 / middle 34.10 (stamp 22/12/2026 15:55), so 34.18 is none of them, and their source (bank, column, time) is not known yet. With 33.95 the mail prints about 307 baht per kilo less than with 34.18 (41.52 gives 45,325 against 45,632). Change the source in `bankRateService.js` only after they say where 34.18 comes from.
- **Check:** `node scripts/test-silver-baht-table.js` (no network, no database, no mail).

## Test mail

Send it from the **Test Mail** page (Security & Audit > Test Mail, see [auto-jobs.md](auto-jobs.md#test-mail-page)) or from the command line below. A test has no round: it always uses the 08:00 price, so it fails before 08:00 and on a market holiday (no 08:00 price that day), and it is skipped on Saturday and Sunday. Preview uses the latest price, so its number can differ, and it fails while the market is closed.

- `node scripts/test-silver-mail.js` sends the same mail as the real one (no `[TEST]` in the subject) **only to the test address** (`--to=`, else the one set on the Test Mail page, else `testTo` in the config), never to the job's to / cc / bcc; no database save. `--dry-run` prints only.
- The Test Mail page calls `POST /api/admin/auto-jobs/silverRate/test` (same rule: test address only, no history or state, once a minute per job).

## Files

| Path | Purpose |
|------|---------|
| `backend/jobs/silverRateJob.js` | Silver rate job (steps, mail text and baht table, run) |
| `backend/jobs/silverMailOptions.js` | Baht table On/Off switch, saved in `data/silver-mail-options.json` (no file = on) |
| `backend/services/silverPriceService.js` | Kitco price reading (also the change vs the previous trading day) |
| `backend/services/silverHistoryService.js` | SELECT-only read of the London Fix history for the charts (last row of each day) |
| `backend/services/chartImage.js` | Draws a line chart as an SVG and turns it into a PNG (`@resvg/resvg-js`) |
| `backend/services/bankRateService.js` | Reads the Bangkok Bank USD Buying TT rate from Bangkok Bank's own API (key `BBL_API_KEY`), else from the AllRatesToday bank-rates API (key `ALLRATES_API_KEY`); 8 s timeout, 5 min cache, sanity checks. Used for `Curr_Usd` of the saved row and for the exchange rate row of the mail's baht table |
| `backend/services/silverRateDbService.js` | Plans and saves the silver rate row (INSERT `Info_UpMatCurr` + UPDATE `Mat_CllRange`, one transaction, ITSP and CLLDBS only) |
| `frontend/src/components/dashboard/autoJobs/silverManualLock.ts` | Are the three Run now buttons locked: open only when a round of today is retrying, gave up, did not run, or has a failed step |
| `frontend/src/components/dashboard/autoJobs/SilverHandRun.tsx` | The Run by Hand tab: Kitco price now, the three buttons with their lock, and the rates saved today. The parts every mail shares are in [auto-jobs.md](auto-jobs.md#files-shared) |
| `frontend/src/components/dashboard/autoJobs/SilverBahtTableSwitch.tsx` | The Baht table switch on the Mail tab (reads and saves through `services/silverMailOptionsAPI.ts`, uses `SchedulerSwitch` with its own label and questions) |
| `frontend/src/components/dashboard/autoJobs/MailPreviewDialog.tsx` | Modal dialog of the Preview Mail button on the Mail tab (and of Open Larger on the Test Mail page): subject line and the mail in a sandboxed frame (`MailPreviewFrame.tsx`) |
| `backend/scripts/test-silver-mail.js` | Command-line test of the silver mail |
| `backend/scripts/test-silver-rounds.js` | Checks of the 08:00 / 09:00 rounds: price hour of each round, the 09:00 round adds one row (force) and never a second one on a retry, a day-rows read problem = no save but the mail goes (stubs, no network, no database, no mail) |
| `backend/scripts/test-silver-baht-table.js` | Checks of the baht table and its On/Off switch (switch file in a temporary folder) (formula, rounding from the printed numbers, rows, source line, the reader's table look (size, black grid, same rows), no rate = no table); no network, no database, no mail |
| `backend/scripts/test-bank-rate.js` | Offline checks of the rate parsing; `--live` asks the API once; `--plan --lf=<price>` shows the row the job would write with the API rate (SELECT only) |
| `backend/scripts/test-manual-run.js` | Checks of the Run now buttons together with the scheduler (fake jobs, temp state file; sends and saves nothing): `node scripts/test-manual-run.js` |
| `backend/scripts/test-silver-db.js` | Shows the row the job would save (`--lf=`, `--usd=`); `--write` really saves it |

## Save rate to database (optional, ITSP and CLLDBS only)

Does what the staff do by hand in the legacy VB.NET rate form (`Frm_InfoUpCurrMat`) each morning. Off by default.

Config (`config/autoJobs.json` → `jobs.silverRate.dbWrite`): `enabled` (true/false), `allowedHosts` (list of `DB_HOST` values that may be written, now `["ITSP"]`; add `"CLLDBS"` by hand only when going live, see below), `offsetAboveFix` (default 0.42), `modifyUser` (default `B1002`), `ttFromBankApi` (default false; true = `Curr_Usd` comes from the Bangkok Bank rate API, see "TT rate from Bangkok Bank" below).

| Column in `CostDB.dbo.Info_UpMatCurr` | Value the job writes |
|---|---|
| `InfoId` | `yyMMdd` of the Thai date |
| `Londonfix` | Kitco price at `priceTime` (08:00 Thai by default) (the legacy form labels it "Kitco Morning Fix - London") |
| `SilverRate` | Londonfix + `offsetAboveFix`, rounded UP to the next 0.50 step (whole-cent maths, 41.08 + 0.42 = 41.50) |
| `Mat_SilverPrc` | `Cost` of the `Mat_CllRange` row whose `RangePrice` equals `SilverRate` |
| `Curr_Usd` | With `ttFromBankApi: true`: the Bangkok Bank Buying TT rate from the API (see below). Otherwise, or when the API cannot be used: carried forward from the latest row that has a value above 0 |
| `Modify_User`, `Modify_Datetime` | `modifyUser`, server time |

Then, in the same transaction, like the legacy form: every `Mat_CllRange` row gets `Fixprc=0, Londonfix=''`, and the `SilverRate` row gets `Fixprc=1, Londonfix=<price>`.

### TT rate from Bangkok Bank (`Curr_Usd`)

Off by default. Turn it on with `ttFromBankApi: true` in `jobs.silverRate.dbWrite` and put the keys in `.env`: `BBL_API_KEY=<key>` (Bangkok Bank developer portal, see below) and, as the fallback, `ALLRATES_API_KEY=<key>` (free key from allratestoday.com/register). The owner pastes keys by hand, never an agent; restart the backend after changing `.env`.

- **Source 1, Bangkok Bank's own API** (since 2026-12-24): `GET https://bbl-sea-apim-p.azure-api.net/api/ExchangeRateService/GetLatestfxrates` with the header `Ocp-Apim-Subscription-Key: <BBL_API_KEY>`. The key comes from the bank's developer portal (owner's subscription "CLL Jewelry ERP Daily USD TT Rate", product "1. Trial"; the portal's Terms: use only for the approved purpose, the bank may change or stop the API and the data shape at any time, data "as is"). The answer is a list of rows with padded text fields; the code takes the row `Family` = `USD50` (USD 50-100; USD1 / USD5 are bank notes only) and its `TT` field = the "TT Buying Rates" column of the bank page, plus `Ddate`, `DTime`, `Update` for the stamp. It has the bank's latest update at once.
- **Source 2, AllRatesToday (fallback)**, used only when there is no `BBL_API_KEY` or the bank API fails: `GET https://allratestoday.com/api/v1/bank-rates/th/bbl?ccy=USD` with `Authorization: Bearer <key>`. A third party reads the bank page about once an hour, and it can lag badly: on 2026-12-24 it still gave the 23/12 15:50 rate at 14:00 while the bank was at update 3. Its field `buy` is the **Buying TT** column (`basis` says "Buying TT, selling bill/DD/TT"; the code refuses any other basis). The history line then ends with ` via AllRatesToday (bank API: <reason>)`.
- **History line:** the bank's own stamp goes into it: `database saved 261224 (SilverRate 42.50, TT 33.84 Bangkok Bank 24/12/2026 10:40 (update 3))`. The rate is indicative, not an official rate.
- **The rate changes during the day** (the bank publishes several updates; the first is about 08:30). The 08:00 round therefore always gets the last update of the day before; the 09:00 round gets the 08:30 update of the day (2026-12-24: 33.95, update 1). Check by hand: `node scripts/test-bank-rate.js --live`.
- **Checks before using it:** a number between 20 and 60, and not more than 3% away from the latest saved `Curr_Usd`. Otherwise it is not used.
- **Fallback:** no key, timeout (8 s), HTTP error, odd answer or a rate that fails a check: the row gets the carried-forward value as before, the save and the mail still go out, and the history says `TT 33.95 from the last row (bank rate not used: <reason>)`. Nothing is retried.
- **Used by:** the 08:00 run and the manual save buttons for `Curr_Usd` (not the test mail, dry run or Preview), and every mail for the exchange rate row of the baht table (test mail and Preview too, read only, see "Baht table"). Answers are cached for five minutes.
- **Free plan terms:** the provider asks for a visible link to its site where the data is shown publicly. This job stores the number in the internal database and, since 2026-12-23, prints it in the silver mail (an internal mail to company addresses only, nothing public).
- **Test:** `node scripts/test-bank-rate.js` (offline), `--live`, or `--plan --lf=41.86` (shows the row, writes nothing).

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

## Run by Hand (the three buttons)

The **Run by Hand** tab of Silver Rate (admin only, Live view only). It works at any time of day and uses the **latest Kitco price** (the close of the newest, still forming hourly bar, which is what the Kitco website shows) with the **current Thai time**; the change is against the previous trading day's 08:00 price. The scheduled 08:00 run is unchanged. The tab shows the raw Kitco bar and today's `Info_UpMatCurr` rows so the numbers can be compared by eye. Kitco and the database are read when the tab opens and again when the data is older than a minute; **Check Again** reads them at once.

| Button | What it does |
|---|---|
| Send Mail | Sends the real mail to the config recipients. Saves nothing |
| Save to Database | Same save as the scheduled run (needs `dbWrite.enabled` and `DB_HOST` in `allowedHosts`, ITSP or CLLDBS) but it **ignores a row the day already has**: it adds one more row with the same `InfoId` and moves the `Mat_CllRange` mark to the new rate. No mail |
| Save and Send Mail | Both (the save part also ignores today's row, as above) |

**The three buttons are locked while the schedule works** (owner, 2026-12-23: the 08:00 and 09:00 rounds run by themselves). One sentence with **Unlock** then stands in their place (`frontend/src/components/dashboard/autoJobs/silverManualLock.ts`). They open by themselves as soon as a round of today has trouble: it failed once and is retrying (even the first miss, for example Kitco late at 08:00), it gave up, it did not run (backend or scheduler off), or it is done but one of its steps failed (the mail went out but the save failed). They lock again once every round is fine; a press that repaired the round locks them too, and its answer stays in its row. **Unlock** (asks first) opens them by hand on a normal day, for example to save a later, higher rate; it lasts until **Lock Again** or a reload. Preview Mail and Check Again are never locked. On Saturday and Sunday the three buttons cannot be opened, because Kitco is closed. This is a page lock only: the backend still takes a press (admin only), so a press from an old open page still works.

A manual save ignores today's row because the legacy form allows several rows per day (staff re-key the rate when it changes, so `InfoId` repeats on real data) and the owner wants to save a later, higher rate on the same day (decided 2026-12-17). Every other check still applies (`dbWrite.enabled`, `DB_HOST` in `allowedHosts`, a `Mat_CllRange` row for the rate, a `Curr_Usd` to carry forward). The newest save wins: the `Mat_CllRange` mark moves to its rate, over a rate keyed by hand. On CLLDBS the legacy system reads it at once and the app cannot undo it (delete the row and re-mark `Mat_CllRange` by hand in SSMS). The 08:00 run is unchanged: it skips when the day already has a row, so a retry cannot add a duplicate.

The **Preview Mail** button (on the Mail tab) opens the mail as it would be sent now, with the latest Kitco price and the charts, in a modal dialog (`MailPreviewDialog.tsx`, sandboxed frame, Escape closes). It sends and saves nothing and needs no recipients. It is a browser view, so Outlook may draw small details differently.

Each button has one sentence beside it, and its colour tells how hard a press is to undo (owner, 2026-12-18): **Send Mail** blue (only a mail), **Save to Database** light red (adds a row), **Save and Send Mail** solid red (adds a row and sends a mail). Every button asks first. The question stands in the place of the sentence and names the price, how many people get the mail and what the press does to today's round; the two that save also say in bold red "Adds a row to Info_UpMatCurr", with the number of rows today already has, and that the `Mat_CllRange` mark moves. The focus goes to **Yes**, Escape cancels, and the focus returns to the button. The answer then stands in the same place, and so does the reason when a button is off. The colour classes are `erp-btn--risk-low/mid/high` in `ErpButtons.css`. A press and the scheduled round work together, see "A press and the scheduled round" below. When the latest Kitco bar is older than 75 minutes the run fails with "Kitco has no current price"; the tab says so before a press.

### A press and the scheduled round

Since 2026-12-23 a Run now press and the scheduled round work as one system (code: `backend/jobs/scheduler.js` `runManual` and `recordManualRun`; this job's rule: `manualRunEndsRound` in `silverRateJob.js`; checks: `backend/scripts/test-manual-run.js`). Why: Kitco publishes the 08:00 bar a few minutes late (about 08:03 on 2026-12-23), so the 08:00 attempt fails once and waits for its retry. The owner pressed Save and send mail at 08:03 (mail 41.52 and a row 41.52); the retry at 08:05 knew nothing about it and sent a second mail (41.41, the open of the 08:00 bar) to the same readers. The real config now retries this job every minute (`retryEveryMinutes: 1`, set 2026-12-23).

- **One lock.** The press and the scheduler share one lock for the job. A press while the scheduled round is working is refused (HTTP 409 "The scheduled round of this job is working right now ...", no cooldown); while a press works the scheduler leaves the job alone.
- **A press that really did its work ends today's round**, when it is made at or after the round time (08:00) and the round is not ok yet. "Really did its work" means: Send mail and Save and send mail = the mail server accepted the mail; Save to database = the row was written. The page then shows the round as Sent ("Saved, no mail" after Save to Database) with the steps the press really did (a step it did not do says "Not saved" or "No mail sent", a failed save is red), the mail server answer of every address, the price, and who pressed it and when; the history gets the line `Run now "Save and send mail" by ADMIN at 08:03: ...`. The schedule does not run that round again, and the answer to the press says "It counts as the 08:00 round." A later round of the day still runs. The mail decides: if the mail went out but the save failed, the round still ends (a retry would send the mail twice) and the failed step stays visible in red.
- **Save to database alone ends the round too** (decided 2026-12-23): the schedule will then not send the mail, so press Send mail if the readers need it. **Send mail alone** ends it too: the schedule will not save, so press Save to database if the row is needed.
- **A press before the round time** (before 08:00) does not end it: the 08:00 round still runs. **A skipped or failed press** writes nothing. **A press when the round is already ok** is an extra run: one history line, the round keeps its result.
- **Every press that worked leaves one history line** (status ok), so the page shows who pressed what and when. Before, a press was visible only in the backend log.
- **The numbers differ on purpose:** the schedule mails the open of the 08:00 bar, a press uses the latest traded price (the close of the forming bar).
- **What this cannot stop:** a row keyed by hand in the legacy form. The database cannot tell it from this job (same `Modify_User`). On 2026-12-23 the backend log shows one press and one save, yet a second row (41.48, a minute later) exists. Keep one writer per day: either staff stop keying the morning rate (the owner's reason for building the save) or `dbWrite.enabled` stays off.

## Chart x labels

The month chart labels every day number from 1 to the last day of the month, written horizontally on one row (the chart column is 640px wide for this); grid lines only at 1, 5, 10 ... 25 and the last day. The other x labels are vertical. 1 Week uses `15Sep` (no weekday name); when the shown labels cross into a new year, the first label of the new year gets the 2-digit year (`30Dec`, `1Jan27`). 1 Year labels every month start (`Feb`, `Mar`, ...) and January carries the year (`Jan26`). The old 30 Day chart (`days` mode in `services/chartImage.js`) is no longer used by the mail.

## Chart value labels

Each chart point shows the London Fix recorded for that day (the `Londonfix` column, not the `SilverRate` column), so readers can see the number without reading the axis. Labels are drawn by `chooseValueLabels` in `services/chartImage.js`: 9px regular-weight dark orange text (`#c2410c`, so it differs from the blue line) with a white halo, and a small dot on each point.

- 1 Week and the month chart label every point. On the first working day of a month the month chart has one point only (no line yet): that point gets its label too. Each label tries a slot above or below the point, then to the left or right, then further away, and a placement is taken only if it does not touch another label or the line. A label that would stick out past the left or right edge (first or last point) is moved inside the frame instead of being dropped. Several placement orders are tried and the one that skips the fewest labels is kept (0 skipped in 40 random test months).
- 1 Year has too many points for that, so each calendar month gets one label: its highest London Fix (the first month on the left may be partial, so up to 13 labels). The label sits above the point. Dips and the latest value are not labelled on this chart (the latest price is the big number at the top of the mail).
- On the month chart the line is thinner (0.75px instead of 1.75px) wherever a segment touches a Saturday or Sunday (the Friday to Monday stretch), so weekends read as a pause. Weekday gaps such as a holiday keep the normal width.
- The value axis gets 15px of extra room above and below when labels are on, so labels at the top and bottom of the range are not cut off.
- Why it is done this way: a label that sits on the line or on another label is unreadable in a mail, so a label that cannot be placed cleanly is dropped instead of drawn on top. `renderSilverChart(..., { valueLabels: false })` draws the old charts without labels, and the returned buffer has `skippedLabels` (the count of dropped labels).

## Rules that must stay

- Read-only database, except the one controlled exception in `CLAUDE.md` (Auto Jobs silver rate save). The chart read is `SELECT` on `CostDB.dbo.Info_UpMatCurr` (with `NOLOCK`, deadlock retry). The save writes only when `dbWrite.enabled` is `true`, `DB_HOST` is in `dbWrite.allowedHosts` (now `ITSP`; `CLLDBS` is allowed by the decision above) and it is a real scheduled run or an admin pressing a manual button. Test mails and `--dry-run` never write. Never allow any other host without a new written decision.
- If the chart data cannot be read, the price mail is still sent without charts (the run message says "charts skipped"). Without the right-column charts the card falls back to one column (480px).
- Mail layout: price, unit table and the 1 Week chart on the left, the month and 1 Year charts on the right (card about 990px wide: left column 342px, right column 640px). Above the card is the headline `dd/MM/yyyy hh:mm AM/PM` (Thai time of the price), and under it the baht table (see "Baht table"). On a narrow screen (phone) the columns stack. Chart titles and chart lines use one blue (`BLUE` in `silverRateJob.js` and `LINE` in `chartImage.js`; keep them equal). Outlook desktop (Word engine) gets the same columns as a fixed-width table and keeps square corners; its reading pane must be wider than the card or it scrolls sideways.
- The charts show the **Londonfix** column (market price in USD/oz, typed by hand by the staff; close to, but not identical to, the Kitco price in the big number). SilverRate (the company rate, picked in 0.50 steps) is not charted. A typing mistake in the table would show as a spike. A day with several rows (about 08:00 and a re-save near 09:30) uses its last row. On a test database whose data ends earlier, the chart ends at the last data day.
