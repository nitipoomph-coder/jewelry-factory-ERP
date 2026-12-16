# Auto Jobs (Scheduled Mail)

Security & Audit > Auto Jobs (`/admin/auto-jobs`, admin only). Runs inside the backend process. The only database use is a SELECT for the mail charts; nothing is ever written.

## What it does

| Job | Status | What happens |
|-----|--------|--------------|
| `silverRate` | Live | Every day at 08:00 Thai time the backend reads the Silver price (USD/oz) from Kitco and emails it. Skips Saturday and Sunday (Kitco has no bars). The mail also carries three charts, **1 Week Silver** (last 5 Mon-Fri dates), **30 Day Silver** (Mon-Fri dates of the last 30 days, no weekend slots, like Kitco) and **1 Year Silver** (calendar axis) (London Fix, last entry of each day, from `CostDB.dbo.Info_UpMatCurr`). **Mail only, nothing is written to any database.** |
| Approve Date summary | Not built | Needs the round times, recipient lists and the source table/SP (open decisions). |

## Where to change things (quick table)

| I want to... | Edit this | Restart backend? |
|--------------|-----------|------------------|
| Change To / CC / BCC | `backend/config/autoJobs.json` → `jobs.silverRate.to / cc / bcc` | No (file is read on every run) |
| Change the send time | `backend/config/autoJobs.json` → `jobs.silverRate.time` (`"HH:mm"`, Thai time) | No |
| Change retry / give-up time | `backend/config/autoJobs.json` → `retryEveryMinutes`, `giveUpAfterMinutes` | No |
| Pause one job | `backend/config/autoJobs.json` → `"enabled": false` | No |
| Allow another mail domain | `backend/config/autoJobs.json` → `allowedDomains` | No |
| Turn the whole scheduler on/off | `backend/.env` → `AUTO_JOBS_ENABLED=true/false` | **Yes** |
| Show / hide the "data is being tested" banner for non-admin users | `backend/.env` → `SYSTEM_TEST_NOTICE=true/false` (text: `SYSTEM_TEST_NOTICE_TEXT`) | **Yes** |
| Change the sender, mail server or password | `backend/.env` → `MAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_AUTH` | **Yes** |
| Change the mail subject / body | `backend/jobs/silverRateJob.js` (builds subject, html, text) | Yes |
| Change the price source | `backend/services/silverPriceService.js` | Yes |
| Change which rows / value the charts use (table, which row of the day, window) | `backend/services/silverHistoryService.js` | Yes |
| Change the chart look (size, colours, axis labels) | `backend/services/chartImage.js` | Yes |
| Add / rename a chart in the mail | `CHART_SPECS` in `backend/jobs/silverRateJob.js` | Yes |
| Change the mail width / column split | `LEFT_WIDTH`, `RIGHT_WIDTH`, `SINGLE_WIDTH` in `backend/jobs/silverRateJob.js` | Yes |
| Change the page layout | `frontend/src/pages/admin/AutoJobsPage.tsx` and `frontend/src/components/dashboard/autoJobs/` | No (Vite reloads) |
| Change the Preview sample data | `frontend/src/config/autoJobPreview.ts` (sample only, never sent) | No |

`backend/config/autoJobs.json` is **not in git** (real addresses). A template is `backend/config/autoJobs.example.json`; copy it on a new machine.
`backend/.env` is **never committed**. Keys are listed in `backend/.env.example`. Fill `SMTP_PASS` yourself.

## Recipient rules

- Only company addresses are accepted (`allowedDomains`, now `@clljewelry.com`). Another domain makes the run fail with a clear message.
- At least one `to` address is required. Addresses are lower-cased.
- Mail sent by a script does not appear in the sender's **Sent Items**. Put a mailbox in `bcc` as proof of sending (now `itprogram3`) and look in its Inbox.
- "Accepted" in the history table means the mail server took the mail. It does not mean delivered or read.

## `.env` keys

| Key | Meaning |
|-----|---------|
| `AUTO_JOBS_ENABLED` | `true` starts the scheduler. Keep it `true` on **one machine only**, otherwise the mail is sent twice. |
| `SYSTEM_TEST_NOTICE` | `true` shows the "data is being tested" banner to every user except admin. |
| `MAIL_FROM` | Sender address. |
| `SMTP_HOST`, `SMTP_PORT` | Mail server (port 25, STARTTLS). |
| `SMTP_AUTH` | `false` = send without login (office network only). SMTP login currently fails with 535. Do not retry login. |
| `SMTP_LEGACY_TLS`, `SMTP_PINNED_CERT_SHA256` | The mail server only speaks TLS 1.0 with a self-issued certificate. Legacy TLS is allowed for this one host, and the certificate is pinned by fingerprint. Never turn certificate checks off. If TLS fails, stop and ask IT. |

## How a run works

1. The scheduler checks every 30 seconds (Thai time, UTC+7).
2. At `time` (08:00) it runs the job: read Kitco → build mail → send.
3. On failure it retries every 5 minutes and gives up after 120 minutes.
4. If the backend crashes after the mail was sent, the mail is **never sent again** for that day.
5. Progress, price, per-address server answers and history are saved in `backend/data/auto-jobs-state.json` (not in git).

The Kitco value is the hourly bar open at 01:00 UTC (= 08:00 Thai).

## Test button

On the Auto Jobs page (Live mode): **Send test mail** → **Send now**.
- Sends the same mail with a `[TEST]` subject prefix to the configured recipients.
- Writes no history and no state.
- Limit: once a minute per job.
- Works even when `AUTO_JOBS_ENABLED=false`.

## Add a new job

1. Write `backend/jobs/<name>Job.js` following the shape of `silverRateJob.js`: `id`, `label`, `steps`, `run()`, and per-recipient results.
2. List it in `backend/jobs/registry.js`.
3. Add its block (`enabled`, `time`, `to`, `cc`, `bcc`, retry settings) to `backend/config/autoJobs.json` and to the example file.
4. Show its steps in the page by declaring them in the job module (the page reads them from the status API).
5. Update this file and `docs/api/endpoints.md`.

## Files

| Path | Purpose |
|------|---------|
| `backend/jobs/scheduler.js` | Tick loop, retry, crash recovery, state file |
| `backend/jobs/registry.js` | List of known jobs |
| `backend/jobs/silverRateJob.js` | Silver rate job (steps, mail text, run) |
| `backend/jobs/jobConfig.js` | Loads and checks `config/autoJobs.json` and recipients |
| `backend/jobs/thaiTime.js` | Thai time helpers |
| `backend/jobs/statusView.js` | Builds the status for the page |
| `backend/services/mailService.js` | SMTP sending (legacy TLS opt-in, certificate pin) |
| `backend/services/silverPriceService.js` | Kitco price reading (also the change vs the previous trading day) |
| `backend/services/silverHistoryService.js` | SELECT-only read of the London Fix history for the charts (last row of each day) |
| `backend/services/chartImage.js` | Draws a line chart as an SVG and turns it into a PNG (`@resvg/resvg-js`) |
| `backend/routes/autoJobs.js` | `GET /api/admin/auto-jobs/status`, `POST /api/admin/auto-jobs/:id/test` (admin only) |
| `backend/routes/systemNotice.js` | Test-banner flag for the frontend |
| `backend/scripts/test-silver-mail.js` | Command-line test of the silver mail |
| `frontend/src/pages/admin/AutoJobsPage.tsx` | The page (Live / Preview) |
| `frontend/src/components/layout/SystemNoticeBanner.tsx` | "Data is being tested" banner |

## Rules that must stay

- Read-only database. The only database access is `SELECT` on `CostDB.dbo.Info_UpMatCurr` for the charts (with `NOLOCK`, deadlock retry). The silver price INSERT was **not approved for now** (decision: mail only). If it is ever built, it needs a new written exception in `CLAUDE.md` first.
- If the chart data cannot be read, the price mail is still sent without charts (the run message says "charts skipped"). Without the right-column charts the card falls back to one column (480px).
- Mail layout: price, unit table and the 1 Week chart on the left, the 30 Day and 1 Year charts on the right (card about 780px wide). On a narrow screen (phone) the columns stack. Outlook desktop (Word engine) gets the same columns as a fixed-width table and keeps square corners; its reading pane must be wider than the card or it scrolls sideways.
- The charts show the **Londonfix** column (market price in USD/oz, typed by hand by the staff; close to, but not identical to, the Kitco price in the big number). SilverRate (the company rate, picked in 0.50 steps) is not used. Each chart's caption says so and shows the latest data date. A typing mistake in the table would show as a spike. A day with several rows (about 08:00 and a re-save near 09:30) uses its last row. On a test database whose data ends earlier, the chart ends at the last data day.
- Customer code only in any job mail, never customer names.
- Never print or log `SMTP_PASS` or any database password. Never commit `.env`.
- Never test by bypassing authentication on a real route. Use stubbed data.
