/**
 * Manual test of the silver rate job: email the 08:00 (Thailand) silver rate from Kitco.
 *
 * Usage (from the backend folder):
 *   node scripts/test-silver-mail.js                          -> today (Thai date), send to the test address ("testTo" in config/autoJobs.json)
 *   node scripts/test-silver-mail.js 2026-12-11               -> that Thai date
 *   node scripts/test-silver-mail.js --dry-run                -> print only, send nothing
 *   node scripts/test-silver-mail.js --to=a@clljewelry.com    -> send to this address instead of testTo (company addresses only)
 *
 * A test mail is the same mail as the real one (no "[TEST]" in the subject) and goes ONLY to the test address:
 * never to the real to / cc / bcc of jobs.silverRate. No database save, no schedule, no run history is written
 * (the charts read the database with SELECT only).
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { todayThai, isIsoDate } = require('../jobs/thaiTime');
const { loadConfig, testOverrides } = require('../jobs/jobConfig');
const silverRateJob = require('../jobs/silverRateJob');

function flag(args, name) {
  const found = args.find((a) => a.startsWith(`--${name}=`));
  return found === undefined ? undefined : found.slice(name.length + 3);
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const dateThai = args.find((a) => !a.startsWith('--')) || todayThai();
  if (!isIsoDate(dateThai)) throw new Error(`Date must be YYYY-MM-DD, got "${dateThai}"`);

  const config = loadConfig();
  const jobConfig = config.jobs[silverRateJob.id];
  if (!jobConfig) throw new Error(`config/autoJobs.json has no "${silverRateJob.id}" job`);

  if (flag(args, 'cc') !== undefined || flag(args, 'bcc') !== undefined) throw new Error('--cc and --bcc are gone: a test mail goes only to the test address');
  const overrides = testOverrides(config, flag(args, 'to'));

  console.log(`🔎 Reading Kitco silver price for 08:00 Thai on ${dateThai} ...`);
  const result = await silverRateJob.run({
    jobConfig,
    allowedDomains: config.allowedDomains,
    dateThai,
    test: true,
    dryRun,
    overrides,
  });

  const r = result.recipientLists;
  console.log(`   To:  ${r.to.join(', ')}`);
  console.log(`   CC:  ${r.cc.length ? r.cc.join(', ') : '(none)'}`);
  console.log(`   BCC: ${r.bcc.length ? r.bcc.join(', ') : '(none)'}`);
  if (result.email) console.log(`   Subject: ${result.email.subject}`);

  if (result.status === 'dry-run') {
    console.log('\n--- DRY RUN: email not sent ---\n');
    console.log(result.email.text);
    return;
  }
  console.log(`${result.status === 'ok' ? '📨' : 'ℹ️'} ${result.message}`);
}

// The job now reads the database for the charts, so the connection pool would keep the process alive: exit explicitly.
main()
  .catch((err) => {
    console.error(`❌ ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
