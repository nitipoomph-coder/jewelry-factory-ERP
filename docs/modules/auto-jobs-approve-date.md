# Auto Jobs: Approve Date Mail (`approveDate`)

Job 2 of Auto Jobs. Shared parts (scheduler, switch, recipients, `.env`, page) are in [auto-jobs.md](auto-jobs.md). Database use: SELECT only (`OrdHD`, `OrdRecDT`).

## What it does

Built, **off until you add its block** to `config/autoJobs.json`. Two rounds a day (`times`, e.g. 12:00 and 18:00 Thai). Each round emails the orders Production approved since the previous round: summary strip + one band per customer with its orders, 8 per row (Order No with its amount below). Read only (SELECT on `OrdHD`).

## Where to change things (Approve Date)

| I want to... | Edit this | Restart backend? |
|--------------|-----------|------------------|
| Change To / CC / BCC (its own lists, not the silver ones) | `backend/config/autoJobs.json` → `jobs.approveDate.to / cc / bcc` | No |
| Change the round times | `jobs.approveDate.times` (list, e.g. `["12:00", "18:00"]`) | No |
| Change the sender name | `jobs.approveDate.fromName` | No |
| Change which order prefixes are left out of the quantity and amounts | `jobs.approveDate.excludeFromTotals` (default `["BBT"]`) | No |
| Change which order prefixes are left out of the quantity only | `jobs.approveDate.excludeFromQty` (default `["BBP"]`) | No |
| Send a mail even when a round has no orders | `jobs.approveDate.sendWhenEmpty: true` (default false = skip, no mail) | No |
| Change the Approve Date mail layout / subject | `backend/jobs/approveDateJob.js` (`buildEmail`) | Yes |
| Change which orders a round takes | `backend/services/approveOrdersService.js` (query) and `backend/jobs/approveWindow.js` (windows) | Yes |

## How a run works

Job id `approveDate`, label "Approve Date Mail". Built to replace the legacy mail `SSA_PO_01_Order Approve Daily`.

- **Config block** (same file, own recipients and times): `{ "enabled": true, "times": ["12:00", "18:00"], "to": [...], "cc": [...], "bcc": [...], "retryEveryMinutes": 5, "giveUpAfterMinutes": 120, "excludeFromTotals": ["BBT"], "sendWhenEmpty": false }`. The template is in `autoJobs.example.json` (it is `enabled: false` there). The real file is not in git: add the block by hand. Recipients are plain `@clljewelry.com` addresses.
- **Two rounds:** `times` replaces `time`. Every round has its own state entry (`approveDate#1200`, `approveDate#1800`), its own retries and its own history row (the history table has a **Round** column). A job with one `time` (silver) is unchanged.
- **Which orders (window):** an order belongs to the round whose window holds its `OrdHD.CreateDate` (the legacy approval writes one `CreateDate` time stamp per approval batch; `ProAppvDate` has no time). Round windows are chained: morning = from the last round time of the previous working day up to 12:00; evening = 12:00 up to 18:00. Sunday has no approvals (no mail; Monday starts at Saturday's last round time). Only orders with `ProAppvStatus = 'Y'`.
  - **An order stamped after the last round time of the day goes to the next working day's first round.** On 10 Dec 2026 the approval batches were stamped 12:13 and 18:23, so rounds at exactly 12:00 / 18:00 would send them the next round. Set the times a little later (for example `["12:30", "18:30"]`) if the mail must carry them the same day.
- **Empty round:** skipped, no mail (status Skipped). `sendWhenEmpty: true` sends an empty mail instead.

## Test mail

- **Check without sending:** `node scripts/test-approve-date.js` (logic checks) and `node scripts/test-approve-date.js --db` (reads the open window, SELECT only).

## Files

| Path | Purpose |
|------|---------|
| `backend/jobs/approveDateJob.js` | Approve Date job (rounds, mail layout, Preview, Run now data) |
| `backend/jobs/approveWindow.js` | Pure round windows (chained, Sunday skipped) and round names |
| `backend/services/approveOrdersService.js` | SELECT-only read of approved orders and the summary totals |
| `backend/scripts/test-approve-date.js` | Checks of windows, totals, mail and the two-round scheduler; `--db` reads real orders |
| `frontend/src/components/dashboard/autoJobs/ApproveDateCard.tsx`, `ApproveDateManualRun.tsx` | Approve Date page: status of one round at a time with a Morning / Evening switch (starts on the round that matters now: working, else retrying, else the next waiting one, else the last; the other round is one click away, decided 2026-12-18), recipients, Run now panel |

## Run now (manual panel)

- **Panel:** window from the last round time until now (shown in the panel header), a report like the mail (summary strip of 5 cells (the EUR one shows 0.00 when the window has no EUR order), then one band per customer with `Total Order`, `Total Quantity`, `Total Amount` and `Total Silver Weight`, signs and units after the number, numbers in blue; its orders 8 per row on a wide screen, every amount in its own currency (no conversion), a thin line after each order, no `*` / `†` marks; customer code and group only; decided 2026-12-18). The orders list scrolls inside the panel, its height follows the window height and **Send mail now** sits in the panel header next to Preview mail and Check orders (its question, and the answer after a send, open in one line under the list only when needed; decided 2026-12-18), so it stays on the first screen, Preview mail and **Send mail now** (asks first; it also takes orders the next scheduled round would take). Nothing is saved. The send button is blue, the lowest of the severity colours shared with the Silver page (`erp-btn--risk-low`: it only sends a mail and writes nothing to the database).

## Mail layout

- **Subject and heading:** subject `SSA_PO_01_Order Approve Daily <D Month YYYY>`; no greeting line (decided 2026-12-17); heading `ออเดอร์ Approve Date <D Month YYYY> (รอบเช้า 12:00 PM | รอบเย็น 06:00 PM)` (the round time from `times`, 12-hour clock: noon is 12:00 PM; a manual run shows the time of the run)
- **Summary strip:** always 5 cells (Total Order, Total Quantity, Total Amount $, Total Amount €, Total Silver Weight g); the **Total Amount €** cell shows 0.00 when the window has no EUR order (decided 2026-12-18). The customer bands are different: the € amount appears there only for a customer who has a EUR order
- **Customer bands:** one band per customer (big customer code, then `Total Order` n Order, `Total Quantity` PCS, `Total Amount` $ (USD orders only), `Total Amount` € (only for a customer with EUR orders; a customer with EUR orders only shows no 0.00 $) and `Total Silver Weight` g of that customer, labels in bold dark grey, numbers in a clear blue, deeper blue band, decided 2026-12-18; the silver weight leaves out BBT like the other totals) with all its orders under it, 8 per row, order number with its amount below; **every order amount is in its own currency, never converted** (`8,486.88 $` for a USD order, `1,450.75 €` for a EUR order, so the rows of a customer add up to the customer's Total Amount of that currency; BBT rows are listed but not counted), and every sign or unit (`$`, `€`, Order, PCS, g) comes **after** the number, in the mail and the strip (decided 2026-12-18); a thin vertical line closes every order, the last order of a customer too (decided 2026-12-18), empty cells stay blank.
- **Short list:** the list is short on purpose (about 9 rows instead of 35). Orders with an excluded prefix (BBT) stay listed (no mark after the order number, decided 2026-12-18; the note under the list says they are left out) but are not counted in the customer band.
- **Page:** the mail is a full-width report on a white page, left aligned (no centered card, decided 2026-12-17): a navy title band, the summary strip under it, then one tinted header row per customer with its orders 8 to a row, all inside one thin border; units sit after the value in the summary strip, all the same size (16px next to a 20px number) and the number in blue.

## Totals

- **Totals:** `Total Order` counts every order. Quantity and amounts leave out the prefixes in `excludeFromTotals` (default BBT = goods returned by customers); this reproduces the legacy mail of 10 Dec 2026 (29 orders, 9,004 pcs, $134,987.55, 0.00 €; the 5 BBT orders hold 314 pcs and $3,343.86). `$` = `SumOrdExchAmnt` of the orders that are **not** EUR, `€` = `SumOrdAmnt` (the order's own currency) of the orders with `CurrCode = 'EUR'`; the two are never added together or converted (decided 2026-12-18, so the `$` total is lower than before in a round with EUR orders). `eurOrders` in the summary counts the EUR orders; the summary `€` cell always shows (0.00 when it is 0); the band `€` amount shows only for a customer with a EUR order. A note under the list says how many orders were left out (no mark on the orders). Prefixes in `excludeFromQty` (default BBP = pre-production orders) are left out of Total Quantity only: they stay in the list (no mark on the orders), in Total Order, in the amounts and in the silver weight. Checked against the legacy mail of 16 Dec 2026: 41 orders, 3,660 pcs, $23,113.10 (the 5 BBP orders hold 1,738 pcs). Total Silver Weight of that mail was 1,246.71 g against 1,256.06 g here (9.35 g = one line, BBC2619705 line 5); the cause is not known.
- **Total Silver Weight (g):** sum of `ItemQty x SilverWeight` over the lines with `ItemMat = 'S'` (silver items; brass `B` lines are not counted) of the orders of the round, leaving out the same prefixes as the quantity (BBT). It is read from `OrdRecDT` (the table before approval, found by order number, one `SELECT ... SUM ... GROUP BY OrdNo`, `WITH (NOLOCK)`, 500 order numbers per query), because that is what the legacy approve form reads. It is not read from `OrdDT` first: when the legacy program approves an order it does not copy `SilverWeight`, it re-reads it from the item master (`Item_Head.Silver_Wt`), so `OrdDT` can be higher (15 Dec 2026 morning: `OrdDT` 98,727.77 g, `OrdRecDT` 95,620.78 g = legacy mail; evening: 586.20 g vs 560.83 g = legacy mail). An order with no silver line in `OrdRecDT` falls back to its `OrdDT` lines. Checked against the legacy mails: 95,620.78 g and 560.83 g (15 Dec 2026), 811.90 g (17 Dec 2026), all exact.

## Rules that must stay

- **Database:** SELECT only on `dbGeneration.dbo.OrdHD WITH (NOLOCK)`, parameterized, one query per round; totals and grouping are calculated in Node. No write, no stored procedure.
- **Mail build:** table layout and inline styles only, no images (Outlook desktop).
- **Customers:** appear by **code only**, never by name.
