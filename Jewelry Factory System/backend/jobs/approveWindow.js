/**
 * Time windows of the Approve Date mail rounds (pure functions, no database, Thailand time).
 *
 * An order belongs to the round whose window holds its OrdHD.CreateDate (the legacy approval writes one CreateDate
 * stamp per approval batch). Windows chain without gaps or overlaps: round i covers (boundary i-1, boundary i], where
 * the boundaries are the round times of the day. The first round of a day starts at the last round time of the
 * previous working day (Sunday has no approvals, so Monday starts at Saturday's last round time).
 * An order stamped after the last round time of a day is sent by the first round of the next working day.
 */
const { addDays, parseTime } = require('./thaiTime');

const pad = (n) => String(n).padStart(2, '0');

function isSunday(dateThai) {
  return new Date(`${dateThai}T00:00:00Z`).getUTCDay() === 0;
}

/** Previous day that can have approvals (Sunday is skipped). */
function previousWorkingDay(dateThai) {
  let day = addDays(dateThai, -1);
  while (isSunday(day)) day = addDays(day, -1);
  return day;
}

const stamp = (dateThai, hhmm, seconds = '00') => `${dateThai} ${hhmm}:${seconds}`;

/**
 * Window of one scheduled round.
 * @param {string} dateThai  the run date 'YYYY-MM-DD'
 * @param {string[]} times   all round times of the day, ascending ('HH:MM')
 * @param {number} index     which round (0 = first)
 * @returns {{ from: string, to: string }}  'YYYY-MM-DD HH:MM:SS', from is exclusive and to is inclusive
 */
function roundWindow(dateThai, times, index) {
  const to = stamp(dateThai, times[index]);
  const from = index > 0
    ? stamp(dateThai, times[index - 1])
    : stamp(previousWorkingDay(dateThai), times[times.length - 1]);
  return { from, to };
}

/**
 * Window of a run that is not a scheduled round (Preview, manual run): from the latest round boundary before now until now.
 * @param {string} dateThai  today 'YYYY-MM-DD'
 * @param {number} minutes   minutes since 00:00 now (Thai time)
 * @param {string[]} times   round times of the day, ascending
 * @param {number} [seconds]
 */
function openWindow(dateThai, minutes, times, seconds = 0) {
  const passed = times.filter((t) => parseTime(t) <= minutes);
  const to = stamp(dateThai, `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`, pad(seconds));
  const from = passed.length
    ? stamp(dateThai, passed[passed.length - 1])
    : stamp(previousWorkingDay(dateThai), times[times.length - 1]);
  return { from, to };
}

/** Thai name of a round from its time: before 16:00 = morning round, later = evening round. */
function roundName(hhmm) {
  return parseTime(hhmm) < 16 * 60 ? 'รอบเช้า' : 'รอบเย็น';
}

module.exports = { roundWindow, openWindow, roundName, previousWorkingDay, isSunday };
