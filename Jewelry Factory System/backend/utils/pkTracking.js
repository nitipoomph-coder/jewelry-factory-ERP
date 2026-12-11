/**
 * Reading the packaging (PK) purchase tracking table (dbInventory.PKPendingTrack).
 * Its date columns are free text (checked 2026-12-10): DD/MM/YYYY, DD/MM/YY, YYYY-MM-DD, and a few words ("SHIPPED").
 * Labels (PKT) are tracked per document line; cards, boxes and pouches (PKC/PKA) are tracked per document and pack code
 * with ListNo = 0, so a track is found by document + pack code (the line number does not match).
 */

const trim = (s) => (s == null ? '' : String(s).trim());

/** Date or free text to YYYY-MM-DD, day first; a two-digit year is 20YY; anything else is null */
function trackingDate(v) {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  const s = trim(v);
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (!m) return null;
  const year = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${year}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

/** Text in the arrival column that says the goods are NOT here yet ("SHIPPED"); any other non-date text counts as an arrival note */
const NOT_ARRIVED_TEXT = /ship|transit|wait|pend/i;

/**
 * Has the goods of this track arrived? Arrival date or note in the arrival column, or the line marked done.
 * @param {{ArrivalCLLDate?: any, IsDone?: any}|null|undefined} track
 * @returns {{arrived: boolean, date: string|null}}
 */
function arrivalOf(track) {
  if (!track) return { arrived: false, date: null };
  const date = trackingDate(track.ArrivalCLLDate);
  const text = trim(track.ArrivalCLLDate);
  const arrived = Boolean(date) || (text !== '' && !NOT_ARRIVED_TEXT.test(text)) || track.IsDone === true || track.IsDone === 1;
  return { arrived, date };
}

module.exports = { trackingDate, NOT_ARRIVED_TEXT, arrivalOf };
