/**
 * Every Auto Job the backend knows. A job module exports:
 *   id, label, steps: [{ key, label }]  (steps after the automatic "Scheduled time" step)
 *   run({ jobConfig, allowedDomains, dateThai, report, test?, dryRun?, overrides?, mode?, round? })
 *   optional: runDays (jobs/runDays.js), peek() and preview() for the Run now panel and the Preview button
 * Shared parts every job uses: jobConfig.js (recipientsFor: a test mail goes only to the test address), thaiTime.js, runDays.js,
 * mailFormat.js, mailTheme.js (all mail colours), sendJobMail.js, jsonFile.js.
 * To add a job: write jobs/<name>Job.js, list it here, add its block to config/autoJobs.json.
 * Not listed yet: oldPendingJob.js (waits for its test script, docs and config block).
 */
const silverRate = require('./silverRateJob');
const approveDate = require('./approveDateJob');
const salesTarget = require('./salesTargetJob');

module.exports = { [silverRate.id]: silverRate, [approveDate.id]: approveDate, [salesTarget.id]: salesTarget };
