/** Thailand time helpers for Auto Jobs (UTC+7 all year, no daylight saving). */
const THAI_OFFSET_MS = 7 * 60 * 60 * 1000;

/** { date: 'YYYY-MM-DD', minutes: minutes since 00:00 } in Thailand time for a Date */
function thaiClock(date) {
  const t = new Date(date.getTime() + THAI_OFFSET_MS);
  return { date: t.toISOString().slice(0, 10), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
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

function addDays(dateThai, days) {
  const [y, m, d] = dateThai.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

module.exports = { thaiClock, parseTime, thaiToEpoch, addDays };
