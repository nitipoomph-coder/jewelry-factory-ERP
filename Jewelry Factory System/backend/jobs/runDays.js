/**
 * Run days: lets a job say "I only work on these days of the week", so the scheduler wakes it on those days only
 * and the Auto Jobs page shows "Not today" (not "Waiting") on the other days. One shared place for every job.
 *
 * A job opts in by exporting, next to id / label / steps / run:
 *   runDays: [5]                   days of the week, Thai calendar date, 0 = Sunday ... 6 = Saturday (5 = Friday, [1,2,3,4,5] = Monday to Friday)
 *   runDaysLabel: 'Fridays'        optional words for the page; by default they are made from runDays ("Fridays", "Mondays, Tuesdays and ...")
 * A job without runDays works every day, exactly as before.
 *
 * Used by jobs/scheduler.js (no run, no saved state and no history row on the other days) and jobs/statusView.js
 * (status "idle", message "Runs on Fridays only", next run on the next run day). The day always comes from the Thai date,
 * never from the machine's time zone. A job should still keep its own guard inside run() for a scheduled call on a wrong day.
 */
const { addDays } = require('./thaiTime');

const DAY_NAMES = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];

/** Day of the week of a Thai calendar date 'YYYY-MM-DD' (0 = Sunday ... 6 = Saturday) */
function weekdayOf(dateThai) {
  const [y, m, d] = String(dateThai).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

const FRIDAY = 5;

/** Saturday or Sunday (Thai calendar date) */
function isWeekend(dateThai) {
  const day = weekdayOf(dateThai);
  return day === 0 || day === 6;
}

/** Friday (Thai calendar date) */
const isFriday = (dateThai) => weekdayOf(dateThai) === FRIDAY;

/** True when the job limits itself to some days. Throws on a bad runDays so a typo is found at start-up, not by a silent job. */
function hasRunDays(job, id = job && job.id) {
  if (!job || job.runDays === undefined) return false;
  const days = job.runDays;
  if (!Array.isArray(days) || days.length === 0 || !days.every((n) => Number.isInteger(n) && n >= 0 && n <= 6)) {
    throw new Error(`job "${id}": runDays must be a list of day numbers 0-6 (0 = Sunday, 5 = Friday), got ${JSON.stringify(days)}`);
  }
  return true;
}

/** Does the job work on this Thai date? A job without runDays works every day. */
function isRunDay(job, dateThai) {
  return !hasRunDays(job) || job.runDays.includes(weekdayOf(dateThai));
}

/** The first run day AFTER this Thai date ('YYYY-MM-DD'), or null for a job without runDays */
function nextRunDay(job, dateThai) {
  if (!hasRunDays(job)) return null;
  let day = addDays(dateThai, 1);
  while (!job.runDays.includes(weekdayOf(day))) day = addDays(day, 1);
  return day;
}

/** Words for the page: "Fridays", "Mondays and Thursdays", "Mondays, Tuesdays and Fridays" */
function runDaysLabel(job) {
  if (!hasRunDays(job)) return 'every day';
  if (job.runDaysLabel) return job.runDaysLabel;
  const names = [...new Set(job.runDays)].sort((a, b) => a - b).map((n) => DAY_NAMES[n]);
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

module.exports = { FRIDAY, weekdayOf, isWeekend, isFriday, hasRunDays, isRunDay, nextRunDay, runDaysLabel };
