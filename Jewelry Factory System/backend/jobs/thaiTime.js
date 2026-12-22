/**
 * Thailand time and date helpers for Auto Jobs (UTC+7 all year, no daylight saving). One place for every job.
 * A Thai date is a string 'YYYY-MM-DD'; the helpers never use the machine's time zone.
 */
const THAI_OFFSET_MS = 7 * 60 * 60 * 1000;

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** { date: 'YYYY-MM-DD', minutes: minutes since 00:00 } in Thailand time for a Date */
function thaiClock(date) {
  const t = new Date(date.getTime() + THAI_OFFSET_MS);
  return { date: t.toISOString().slice(0, 10), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
}

/** Now in Thailand: { date, minutes, hhmm: 'HH:MM' } */
function thaiNow(now = new Date()) {
  const t = thaiClock(now);
  return { ...t, hhmm: `${String(Math.floor(t.minutes / 60)).padStart(2, '0')}:${String(t.minutes % 60).padStart(2, '0')}` };
}

/** Today's date in Thailand, 'YYYY-MM-DD' */
function todayThai(now = new Date()) {
  return thaiClock(now).date;
}

/** "HH:MM" -> minutes since midnight. Throws on a bad value. */
function parseTime(value) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || ''));
  if (!m) throw new Error(`"time" must be HH:MM (24 hour, Thai time), got "${value}"`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/** Thai date 'YYYY-MM-DD' + minutes since midnight -> epoch milliseconds */
function thaiToEpoch(dateThai, minutes) {
  const [y, m, d] = dateThai.split('-').map(Number);
  return Date.UTC(y, m - 1, d, 0, minutes) - THAI_OFFSET_MS;
}

/** 'YYYY-MM-DD' plus (or minus) whole days */
function addDays(dateThai, days) {
  const [y, m, d] = dateThai.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** A real calendar date written 'YYYY-MM-DD' */
function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** "2026-12-18" -> "2026-12-01" */
const monthStart = (dateThai) => `${dateThai.slice(0, 7)}-01`;

/** Number of days in a month (month 1-12) */
function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** "2026-12-10" -> "10 December 2026" (report mails) */
function formatDayLong(dateThai) {
  const [year, month, day] = dateThai.split('-');
  return `${Number(day)} ${MONTHS_LONG[Number(month) - 1]} ${year}`;
}

/** "2026-09-21" -> "Sep 21, 2026" (silver mail) */
function formatDayShort(dateThai) {
  return `${MONTHS_SHORT[Number(dateThai.slice(5, 7)) - 1]} ${Number(dateThai.slice(8, 10))}, ${dateThai.slice(0, 4)}`;
}

/** "18:00" -> "06:00 PM", "12:00" -> "12:00 PM" (noon), "00:30" -> "12:30 AM" */
function clock12(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return `${String(h % 12 === 0 ? 12 : h % 12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

module.exports = {
  MONTHS_SHORT, MONTHS_LONG,
  thaiClock, thaiNow, todayThai, parseTime, thaiToEpoch, addDays, isIsoDate, monthStart, daysInMonth,
  formatDayLong, formatDayShort, clock12,
};
