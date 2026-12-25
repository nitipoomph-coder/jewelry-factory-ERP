/**
 * Run days: lets a job say "I only work on these days of the week", so the scheduler wakes it on those days only
 * and the Auto Jobs page shows "Not today" (not "Waiting") on the other days. One shared place for every job.
 *
 * A job opts in by exporting, next to id / label / steps / run:
 *   runDays: [5]                   days of the week, Thai calendar date, 0 = Sunday ... 6 = Saturday (5 = Friday, [1,2,3,4,5] = Monday to Friday)
 *   runDaysLabel: 'Fridays'        optional words for the page; by default they are made from runDays ("Fridays", "Mondays, Tuesdays and ...")
 * A job without runDays works every day, exactly as before.
 *
 * Or, for a monthly job, by days of the month instead (never both):
 *   runDates: [1]                  days of the month 1-28 (29-31 are refused: not every month has them)
 *   runDates: () => [cfg.day]      or a function, so the day can come from config/autoJobs.json and change without a restart.
 *                                  A function that gives a bad list makes the job never run (the page says why); it does not stop the start-up.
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

/** Day of the month of a Thai calendar date 'YYYY-MM-DD' (1-31) */
const dayOfMonth = (dateThai) => Number(String(dateThai).slice(8, 10));

const LAST_RUN_DATE = 28; // every month has a 28th
const isRunDateList = (list) => Array.isArray(list) && list.length > 0 && list.every((n) => Number.isInteger(n) && n >= 1 && n <= LAST_RUN_DATE);

/** The job's days of the month: null = the job has no runDates; [] = it has, but the list is not valid (the job never runs) */
function runDatesOf(job) {
  if (!job || job.runDates === undefined) return null;
  let list;
  try {
    list = typeof job.runDates === 'function' ? job.runDates() : job.runDates;
  } catch {
    return [];
  }
  return isRunDateList(list) ? list : [];
}

/** True when the job limits itself to some days. Throws on a bad runDays so a typo is found at start-up, not by a silent job. */
function hasRunDays(job, id = job && job.id) {
  if (!job) return false;
  if (job.runDates !== undefined) {
    if (job.runDays !== undefined) throw new Error(`job "${id}": use runDays or runDates, not both`);
    // A fixed list is checked here; a function reads the config later and a bad value there only stops this job
    if (typeof job.runDates !== 'function' && !isRunDateList(job.runDates)) {
      throw new Error(`job "${id}": runDates must be a list of days of the month 1-${LAST_RUN_DATE}, got ${JSON.stringify(job.runDates)}`);
    }
    return true;
  }
  if (job.runDays === undefined) return false;
  const days = job.runDays;
  if (!Array.isArray(days) || days.length === 0 || !days.every((n) => Number.isInteger(n) && n >= 0 && n <= 6)) {
    throw new Error(`job "${id}": runDays must be a list of day numbers 0-6 (0 = Sunday, 5 = Friday), got ${JSON.stringify(days)}`);
  }
  return true;
}

/** Does the job work on this Thai date? A job without runDays / runDates works every day. */
function isRunDay(job, dateThai) {
  if (!hasRunDays(job)) return true;
  const dates = runDatesOf(job);
  if (dates) return dates.includes(dayOfMonth(dateThai));
  return job.runDays.includes(weekdayOf(dateThai));
}

/** The first run day AFTER this Thai date ('YYYY-MM-DD'), or null for a job without runDays / runDates (or with a bad runDates) */
function nextRunDay(job, dateThai) {
  if (!hasRunDays(job)) return null;
  const dates = runDatesOf(job);
  if (dates && !dates.length) return null;
  const matches = (day) => (dates ? dates.includes(dayOfMonth(day)) : job.runDays.includes(weekdayOf(day)));
  let day = addDays(dateThai, 1);
  while (!matches(day)) day = addDays(day, 1);
  return day;
}

// 1 -> "1st", 2 -> "2nd", 3 -> "3rd", 11 -> "11th", 22 -> "22nd"
function ordinal(n) {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
  return `${n}${suffix}`;
}

const joinWords = (words) => (words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/** Words for the page: "Fridays", "Mondays and Thursdays", "the 1st of each month", "the 1st and 15th of each month" */
function runDaysLabel(job) {
  if (!hasRunDays(job)) return 'every day';
  if (job.runDaysLabel) return job.runDaysLabel;
  const dates = runDatesOf(job);
  if (dates) {
    if (!dates.length) return `a day of the month that is not set (a number 1-${LAST_RUN_DATE} is needed in config/autoJobs.json)`;
    return `the ${joinWords([...new Set(dates)].sort((a, b) => a - b).map(ordinal))} of each month`;
  }
  return joinWords([...new Set(job.runDays)].sort((a, b) => a - b).map((n) => DAY_NAMES[n]));
}

module.exports = { FRIDAY, LAST_RUN_DATE, weekdayOf, dayOfMonth, isWeekend, isFriday, hasRunDays, isRunDay, nextRunDay, runDaysLabel };
