# Auto Jobs (Scheduled Mail)

Security & Audit > Auto Jobs (`/admin/auto-jobs`, admin only). Runs inside the backend process, no database access.

## What it does

| Job | Status | What happens |
|-----|--------|--------------|
| `silverRate` | Live | Every day at 08:00 Thai time the backend reads the Silver price (USD/oz) from Kitco and emails it. Skips Saturday and Sunday (Kitco has no bars). **Mail only, nothing is written to any database.** |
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
| `backend/services/silverPriceService.js` | Kitco price reading |
| `backend/routes/autoJobs.js` | `GET /api/admin/auto-jobs/status`, `POST /api/admin/auto-jobs/:id/test` (admin only) |
| `backend/routes/systemNotice.js` | Test-banner flag for the frontend |
| `backend/scripts/test-silver-mail.js` | Command-line test of the silver mail |
| `frontend/src/pages/admin/AutoJobsPage.tsx` | The page (Live / Preview) |
| `frontend/src/components/layout/SystemNoticeBanner.tsx` | "Data is being tested" banner |

## Rules that must stay

- Read-only database. This module does not touch any database. The silver price INSERT was **not approved for now** (decision: mail only). If it is ever built, it needs a new written exception in `CLAUDE.md` first.
- Customer code only in any job mail, never customer names.
- Never print or log `SMTP_PASS` or any database password. Never commit `.env`.
- Never test by bypassing authentication on a real route. Use stubbed data.
