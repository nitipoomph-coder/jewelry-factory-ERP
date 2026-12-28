/**
 * Checks of the Exchange Rate job (no mail is sent, nothing is written to the database).
 *
 *   node scripts/test-exchange-rate.js          logic checks only (the mail server and the database are replaced by stubs)
 *   node scripts/test-exchange-rate.js --db     also reads the real rates (SELECT only on CostDB.dbo.ExchangeRate), prints them and writes
 *                                                the mail as an HTML page with the charts inside: tmp/exchange-rate-preview.html
 *                                                --day=YYYY-MM-DD  (default: today, Thai time)
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

// Replace the mail server and the database reader BEFORE the job is loaded (the job takes them at load time)
const mail = require('../services/mailService');
const rateService = require('../services/exchangeRateService');
const realReadRates = rateService.readRates;
const calls = { send: [] };
let fakeRows = [];
mail.sendMail = async (m) => {
  calls.send.push(m);
  return { accepted: [...m.to, ...m.cc, ...m.bcc], rejected: [] };
};
rateService.readRates = async ({ dateThai }) => ({ month: dateThai.slice(0, 7), year: Number(dateThai.slice(0, 4)), months: rateService.pickMonthRows(fakeRows), rowCount: fakeRows.length });

const job = require('../jobs/exchangeRateJob');
const { isRunDay } = require('../jobs/runDays');

const at = (iso) => new Date(`${iso}Z`);
const row = (id, month, update, usd, extra = {}) => ({
  ID: id, Create_Date: at(`${month}-01T10:28:00`), Last_Update: update ? at(update) : null,
  USD_THB: usd, EUR_THB: 37.078, RMB_THB: 5.022, HKD_THB: 4.277, TWD_THB: 1.032, ...extra,
});

let passed = 0;
function check(name, fn) {
  return Promise.resolve().then(fn).then(() => { passed += 1; console.log(`ok   ${name}`); }, (err) => { console.error(`FAIL ${name}: ${err.message}`); process.exitCode = 1; });
}

const base = { jobConfig: { to: ['a@clljewelry.com'], cc: [], bcc: [] }, allowedDomains: ['@clljewelry.com'] };

async function offline() {
  await check('rateText: two decimals at least, three when used, "-" for not keyed', () => {
    assert.strictEqual(rateService.rateText(33.64), '33.64');
    assert.strictEqual(rateService.rateText(37.078), '37.078');
    assert.strictEqual(rateService.rateText(0.854), '0.854');
    assert.strictEqual(rateService.rateText(1.04), '1.04');
    assert.strictEqual(rateService.rateText(null), '-');
  });
  await check('one row per month: latest Last_Update wins, then the highest ID; 0 and NULL are not keyed', () => {
    const months = rateService.pickMonthRows([
      row(40, '2026-12', '2026-12-22T10:28:00', 33.1),
      row(43, '2026-12', '2026-12-22T10:30:00', 33.64),
      row(41, '2026-11', '2026-12-22T10:28:00', 33.4),
      row(44, '2026-11', '2026-12-22T10:28:00', 33.48),
      row(25, '2025-12', null, 0, { EUR_THB: null, TWD_THB: '' }),
    ]);
    assert.strictEqual(months.get('2026-12').rates.USD, 33.64, 'later Last_Update');
    assert.strictEqual(months.get('2026-11').rates.USD, 33.48, 'same Last_Update: higher ID');
    assert.deepStrictEqual(months.get('2025-12').rates, { USD: null, EUR: null, RMB: 5.022, HKD: 4.277, TWD: null });
    const series = rateService.yearSeries(months, 2026, 'USD');
    assert.strictEqual(series.length, 12);
    assert.deepStrictEqual(series.slice(9), [null, 33.48, 33.64]);
  });
  await check('runDates: the day is read from config/autoJobs.json each time (no block or a bad dayOfMonth = never runs)', () => {
    assert.strictEqual(typeof job.runDates, 'function');
    const cfg = require('../jobs/jobConfig').readJobConfig('exchangeRate');
    const day = cfg ? cfg.dayOfMonth : undefined;
    assert.deepStrictEqual(job.runDates(), [day]);
    const valid = Number.isInteger(day) && day >= 1 && day <= 28;
    const date = `2027-01-${String(valid ? day : 1).padStart(2, '0')}`;
    assert.strictEqual(isRunDay(job, date), valid, valid ? `runs on day ${day}` : 'no valid day in the config: never runs');
  });
  await check('scheduled run on another day: skipped, nothing read or sent', async () => {
    calls.send.length = 0;
    const r = await job.run({ ...base, dateThai: '2026-12-25', mode: 'schedule' });
    assert.strictEqual(r.status, 'skipped');
    assert.strictEqual(calls.send.length, 0);
  });
  await check('month not keyed yet: the run throws (so it is retried), nothing is sent', async () => {
    calls.send.length = 0;
    fakeRows = [row(42, '2026-11', '2026-12-22T10:28:00', 33.48), row(50, '2026-12', null, 0, { EUR_THB: 0, RMB_THB: 0, HKD_THB: 0, TWD_THB: 0 })];
    await assert.rejects(job.run({ ...base, dateThai: '2026-12-25', mode: 'mail' }), /December 2026 is not in the Item Cost table/);
    assert.strictEqual(calls.send.length, 0);
  });
  await check('manual send: table, five charts as inline images, subject with the month', async () => {
    calls.send.length = 0;
    fakeRows = [row(1, '2025-01', '2026-01-13T15:22:00', 34.02), row(42, '2026-11', '2026-12-22T10:28:00', 33.48), row(43, '2026-12', '2026-12-22T10:28:00', 33.64, { HKD_THB: 0 })];
    const r = await job.run({ ...base, dateThai: '2026-12-25', mode: 'mail' });
    assert.strictEqual(r.status, 'ok');
    assert.strictEqual(calls.send.length, 1);
    const m = calls.send[0];
    assert.strictEqual(m.subject, 'Exchange Rate December 2026');
    assert.deepStrictEqual(m.to, ['a@clljewelry.com']);
    for (const text of ['Dec26', '>USD-THB</th>', '>TWD-THB</th>', '33.64', '37.078', '5.022', '1.032', 'USD - THB', 'TWD - THB']) assert.ok(m.html.includes(text), `html has ${text}`);
    assert.ok(m.text.includes('HKD-THB : -'), 'a currency not keyed this month shows "-"');
    assert.strictEqual(m.attachments.length, 5);
    for (const a of m.attachments) assert.ok(m.html.includes(`cid:${a.cid}`), `image ${a.cid} is used`);
    assert.ok(/^\x89PNG/.test(m.attachments[0].content.toString('latin1', 0, 4)), 'PNG data');
  });
  await check('test mail: same mail, only to the test address', async () => {
    calls.send.length = 0;
    await job.run({ ...base, dateThai: '2026-12-25', test: true, overrides: { to: ['t@clljewelry.com'] } });
    assert.deepStrictEqual(calls.send[0].to, ['t@clljewelry.com']);
    assert.deepStrictEqual([...calls.send[0].cc, ...calls.send[0].bcc], []);
  });
  await check('dry run and mode "save": nothing is sent', async () => {
    calls.send.length = 0;
    assert.strictEqual((await job.run({ ...base, dateThai: '2026-12-25', dryRun: true })).status, 'dry-run');
    assert.strictEqual((await job.run({ ...base, dateThai: '2026-12-25', mode: 'save' })).status, 'skipped');
    assert.strictEqual(calls.send.length, 0);
  });
}

async function live(dateThai) {
  rateService.readRates = realReadRates;
  const read = await realReadRates({ dateThai });
  console.log(`\nCostDB.dbo.ExchangeRate: ${read.rowCount} row(s) from January ${read.year - 1} to ${read.month}`);
  for (const [month, r] of [...read.months].sort()) {
    console.log(`  ${month}  ${rateService.CURRENCIES.map((c) => `${c.code} ${rateService.rateText(r.rates[c.code]).padStart(6)}`).join('  ')}`);
  }
  const current = job.monthRates(read);
  if (!current.ok) {
    console.log(`\n${current.message}: no mail would be sent today (the run would retry).`);
    return;
  }
  const charts = job.buildCharts(read);
  const email = job.buildEmail({ month: read.month, rates: current.rates, charts });
  let body = email.html;
  for (const file of email.attachments) body = body.split(`cid:${file.cid}`).join(`data:image/png;base64,${file.content.toString('base64')}`);
  const out = path.join(__dirname, '..', 'tmp', 'exchange-rate-preview.html');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${email.subject}</title></head><body>${body}</body></html>`);
  console.log(`\nSubject: ${email.subject}\n${charts.length} chart(s). Mail written to ${out}`);
}

async function main() {
  const args = process.argv.slice(2);
  await offline();
  console.log(`\n${passed} checks passed`);
  if (args.includes('--db')) {
    const dayArg = args.find((a) => a.startsWith('--day='));
    const { todayThai } = require('../services/silverPriceService');
    await live(dayArg ? dayArg.slice(6) : todayThai());
  }
  process.exit(process.exitCode || 0); // the database pool keeps the process open
}

main().catch((err) => { console.error(`FAILED: ${err.message}`); process.exit(1); });
