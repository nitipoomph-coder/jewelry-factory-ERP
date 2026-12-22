/**
 * Day helpers of the Approve Date mail rounds (pure functions, no database, Thailand time).
 *
 * Which orders a round takes is no longer decided by a time window: see jobs/approveLedger.js (every order Sales approved that the mail
 * has not carried yet). What is left here is the calendar part: the mail runs Monday to Friday only (decided 2026-12-21), and the name of a round.
 */
const { addDays, parseTime } = require('./thaiTime');

/** Saturday or Sunday: no round runs. */
function isWeekend(dateThai) {
  const day = new Date(`${dateThai}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

/** Previous day a round runs (Saturday and Sunday are skipped, so Monday looks back to Friday). */
function previousWorkingDay(dateThai) {
  let day = addDays(dateThai, -1);
  while (isWeekend(day)) day = addDays(day, -1);
  return day;
}

/** Thai name of a round from its time: before 16:00 = morning round, later = evening round. */
function roundName(hhmm) {
  return parseTime(hhmm) < 16 * 60 ? 'รอบเช้า' : 'รอบเย็น';
}

module.exports = { roundName, previousWorkingDay, isWeekend };
