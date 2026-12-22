/**
 * Ledger of the orders the Approve Date mail has already carried (a small JSON file, no database).
 *
 * Why: the mail no longer picks orders by a time window (OrdHD.CreateDate is rewritten when a batch is approved again, e.g. 22 orders
 * approved on 15 Dec 2026 were stamped 16 Dec 08:43). A round takes every order Sales has approved and the mail has not carried yet.
 * The ledger is what remembers "carried": an order is never sent twice, and an order that missed a round goes out in the next one.
 *
 * File: data/approve-date-ledger.json (gitignored, this machine only, like the scheduler state)
 *   { "startedOn": "2026-12-18", "mailed": { "BBC2619795": "2026-12-18", ... } }
 * startedOn = the first day the ledger was used. Orders approved before it are never taken (they were sent by the old rule or by hand),
 * so switching on the ledger does not repeat yesterday's mails.
 */
const fs = require('fs');
const path = require('path');
const { previousWorkingDay } = require('./approveWindow');
const { addDays } = require('./thaiTime');

const DEFAULT_LEDGER_PATH = path.join(__dirname, '..', 'data', 'approve-date-ledger.json');
const KEEP_DAYS = 7; // how long an order number stays in the ledger

const empty = () => ({ startedOn: null, mailed: {} });

/** Reads the ledger fresh from disk; a missing or broken file is an empty ledger. */
function readLedger(ledgerPath = DEFAULT_LEDGER_PATH) {
  try {
    const parsed = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
    const mailed = parsed && typeof parsed.mailed === 'object' && parsed.mailed ? parsed.mailed : {};
    return { startedOn: typeof parsed.startedOn === 'string' ? parsed.startedOn : null, mailed };
  } catch {
    return empty();
  }
}

/** Saves the ledger (temporary file, then rename, so a crash never leaves half a file). */
function writeLedger(ledger, ledgerPath = DEFAULT_LEDGER_PATH) {
  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
  const tmp = `${ledgerPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(ledger, null, 2), 'utf8');
  fs.renameSync(tmp, ledgerPath);
}

/** First day orders are taken from: the previous working day (leftovers of the last round), but never before the ledger started. */
function sinceDate(dateThai, ledger) {
  const startedOn = ledger && ledger.startedOn ? ledger.startedOn : dateThai;
  const back = previousWorkingDay(dateThai);
  return back > startedOn ? back : startedOn;
}

/** The orders the ledger does not hold yet. */
function pickNew(orders, ledger) {
  return orders.filter((o) => !Object.prototype.hasOwnProperty.call(ledger.mailed, o.orderNo));
}

/** A new ledger with the order numbers added (day = the day they were sent) and the old entries dropped. The input is not changed. */
function markMailed(ledger, orderNos, dateThai) {
  const oldest = addDays(dateThai, -KEEP_DAYS);
  const mailed = {};
  for (const [no, day] of Object.entries(ledger.mailed)) if (day >= oldest) mailed[no] = day;
  for (const no of orderNos) mailed[no] = dateThai;
  return { startedOn: ledger.startedOn || dateThai, mailed };
}

/** Makes sure the ledger has a start day (the first real run sets it); writes only when it had none. */
function ensureStarted(dateThai, ledgerPath = DEFAULT_LEDGER_PATH) {
  const ledger = readLedger(ledgerPath);
  if (ledger.startedOn) return ledger;
  const started = { ...ledger, startedOn: dateThai };
  writeLedger(started, ledgerPath);
  return started;
}

module.exports = { readLedger, writeLedger, sinceDate, pickNew, markMailed, ensureStarted, DEFAULT_LEDGER_PATH, KEEP_DAYS };
