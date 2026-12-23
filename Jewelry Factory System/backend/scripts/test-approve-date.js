/**
 * Checks of the Approve Date job, its ledger and the two-round scheduler (no mail is sent, nothing is written to the database).
 *
 *   node scripts/test-approve-date.js            logic checks only (no database, no network)
 *   node scripts/test-approve-date.js --db       also reads the real orders (SELECT only) and prints what the next mail would hold
 *                                                  --since=YYYY-MM-DD   every order Sales approved since that day (the ledger is not used)
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { roundName, previousWorkingDay, isWeekend } = require('../jobs/approveWindow');
const ledgerLib = require('../jobs/approveLedger');
const { jobSlots } = require('../jobs/jobConfig');
const { summarize, queueFromRows } = require('../services/approveOrdersService');
const { buildEmail, clock12 } = require('../jobs/approveDateJob');
const { senderWithName } = require('../services/mailService');
const { createScheduler } = require('../jobs/scheduler');
const { buildStatus } = require('../jobs/statusView');

let passed = 0;
function check(name, fn) {
  return Promise.resolve().then(fn).then(() => { passed += 1; console.log(`ok   ${name}`); }, (err) => { console.error(`FAIL ${name}: ${err.message}`); process.exitCode = 1; });
}

const ORDERS = [
  { orderNo: 'BBC2619536', customer: 'A003', currency: 'USD', qty: 100, amountOrder: 7920, amountUsd: 7920, silverG: 811.9, createdAt: '' },
  { orderNo: 'BBQ2600001', customer: 'N080', currency: 'EUR', qty: 50, amountOrder: 1000, amountUsd: 1100.5, silverG: 20.05, createdAt: '' },
  { orderNo: 'BBT2600002', customer: 'Q037', currency: 'USD', qty: 7, amountOrder: 364, amountUsd: 364, silverG: 5, createdAt: '' },
  { orderNo: 'BBP2600668', customer: 'N044', currency: 'USD', qty: 210, amountOrder: 0, amountUsd: 0, silverG: 0, createdAt: '' },
];

async function main() {
  await check('Monday looks back to Friday (Saturday and Sunday have no round)', () => {
    assert.strictEqual(previousWorkingDay('2026-12-21'), '2026-12-18'); // 21 Dec 2026 is a Monday
    assert.strictEqual(previousWorkingDay('2026-12-10'), '2026-12-09');
    assert(isWeekend('2026-12-19') && isWeekend('2026-12-20') && !isWeekend('2026-12-18') && !isWeekend('2026-12-21'));
  });
  await check('round names', () => {
    assert.strictEqual(roundName('12:00'), 'รอบเช้า');
    assert.strictEqual(roundName('18:00'), 'รอบเย็น');
  });
  await check('slots: time keeps the job id, times adds a key per round', () => {
    assert.deepStrictEqual(jobSlots('silverRate', { time: '08:00' }).map((s) => s.key), ['silverRate']);
    assert.deepStrictEqual(jobSlots('approveDate', { times: ['18:00', '12:00'] }).map((s) => s.key), ['approveDate#1200', 'approveDate#1800']);
    assert.throws(() => jobSlots('x', { times: ['12:00', '12:00'] }));
    assert.throws(() => jobSlots('x', { times: ['25:00'] }));
  });
  await check('summary: Total Order counts all, qty and amounts leave out BBT, USD and EUR are separate (no conversion)', () => {
    const s = summarize(ORDERS);
    assert.deepStrictEqual({ o: s.orders, q: s.qty, u: s.usd, e: s.eur, eo: s.eurOrders, g: s.silverG, l: s.leftOutOfTotals }, { o: 4, q: 150, u: 7920, e: 1000, eo: 1, g: 831.95, l: 1 });
  });
  await check('summary: BBP pieces are left out of Total Quantity only (legacy mail 16 Dec 2026: 41 orders, 3,660 pcs)', () => {
    const s = summarize(ORDERS);
    assert.strictEqual(s.orders, 4);
    assert.strictEqual(s.leftOutOfQty, 1);
    assert.strictEqual(summarize(ORDERS, ['BBT'], []).qty, 360, 'without the BBP rule the 210 pieces count');
  });
  await check('mail: subject, heading, Total row, one row per customer (largest $ first), customer codes only, no order numbers', () => {
    const mail = buildEmail({ dateThai: '2026-12-10', roundLabel: 'รอบเย็น', orders: ORDERS, summary: summarize(ORDERS) });
    assert.strictEqual(mail.subject, 'SSA_Daily Order Approve 10 December 2026');
    assert(mail.html.includes('ออเดอร์ Approve Date 10 December 2026 (รอบเย็น)'));
    assert(mail.html.includes('>Total<') && mail.html.includes('Silver Weight') && mail.html.includes('7,920.00'));
    assert(mail.html.includes('A003') && mail.html.includes('Quantity'), 'customer rows');
    assert(!/BB[A-Z]\d{7}/.test(mail.html + mail.text), 'no order numbers in the mail (removed 2026-12-22)');
    const codes = [...mail.html.matchAll(/font-size:16px;font-weight:bold;color:#1f3864;">([A-Z]\d{3})</g)].map((m) => m[1]);
    assert.deepStrictEqual(codes, ['A003', 'N044', 'N080', 'Q037'], '$ customers first, then EUR-only, then nothing counted');
    assert(!mail.html.includes('†') && !mail.html.includes('BBT2600002 *') && !/Left out|leave out|leaves out/.test(mail.html + mail.text), 'no marks after order numbers, no note about the left-out prefixes (removed 2026-12-22)');
    assert(mail.text.includes('A003  Total Order 1, Total Quantity 100, Total Amount $ 7,920.00, Total Silver Weight (g) 811.90'), 'customer line: currency sign before the number, silver (g) in the label, per customer');
    assert(!mail.text.includes('1,100.50'), 'a EUR amount is never converted');
    assert(mail.text.split('\n').includes('Q037  Total Order 1'), 'BBT-only customer: counted as an order, blank cells (no dash, not 0.00) for what is left out');
    assert(mail.text.includes('N044  Total Order 1, Total Amount $ 0.00, Total Silver Weight (g) 0.00'), 'BBP-only customer: no pieces counted (blank), amount and silver still count');
    assert(mail.html.includes('Silver Weight') && mail.html.includes('831.95') && mail.text.includes('Total Silver Weight (g) : 831.95') && mail.html.includes('Silver Weight (g)'));
    assert(!/<script|<style|<img/i.test(mail.html), 'table layout and inline styles only');
    const timed = buildEmail({ dateThai: '2026-12-10', roundLabel: 'รอบเย็น', roundTime: '18:00', orders: ORDERS, summary: summarize(ORDERS) });
    assert(timed.html.includes('(รอบเย็น 06:00 PM)'), 'round time in the heading, 12-hour clock');
    assert.strictEqual(clock12('12:00'), '12:00 PM', 'noon is PM');
    assert.strictEqual(clock12('00:30'), '12:30 AM');
    assert.strictEqual(clock12('13:10'), '01:10 PM');
    assert(!buildEmail({ dateThai: '2026-12-10', roundLabel: 'x', orders: [], summary: summarize([]) }).subject.includes('[TEST]'), 'no [TEST] mark (a test mail looks like the real one)');
  });
  await check('mail: no orders = heading + one big red line, no zero strip, Outlook-safe table', () => {
    const e = buildEmail({ dateThai: '2026-12-22', roundLabel: 'รอบเช้า', roundTime: '12:20', orders: [], summary: summarize([]) });
    assert(e.html.includes('ออเดอร์ Approve Date 22 December 2026 (รอบเช้า 12:20 PM)'));
    assert(e.html.includes('font-size:32px;font-weight:bold') && e.html.includes('No orders received'));
    assert(e.html.includes('ไม่มีออเดอร์เข้า') && !e.html.includes('ตรวจรอบ'), 'Thai line under the English one, no grey explanation');
    assert(!e.html.includes('Silver Weight') && !e.html.includes('>Total<') && !/<script|<style|<img/i.test(e.html));
    assert(e.text.includes('No orders received') && !e.text.includes('Total Order'));
  });

  await check('mail: EUR amount is separate from the dollars, customer line shows it only with a EUR order', () => {
    const mail = buildEmail({ dateThai: '2026-12-10', roundLabel: 'รอบเย็น', orders: ORDERS, summary: summarize(ORDERS) });
    assert(mail.text.includes('Total Amount : € 1,000.00') && mail.text.includes('Total Amount : $ 7,920.00'), 'strip has both cells');
    assert(mail.html.includes('Amount $') && mail.html.includes('Amount €'), 'both amount columns are in the table');
    assert(mail.text.includes('N080  Total Order 1, Total Quantity 50, Total Amount € 1,000.00, Total Silver Weight (g) 20.05'), 'EUR-only customer: only the EUR amount, no 0.00 $');
    const mixed = [...ORDERS, { orderNo: 'BBC2600009', customer: 'N080', currency: 'USD', qty: 5, amountOrder: 200, amountUsd: 200, silverG: 1, createdAt: '' }];
    const m = buildEmail({ dateThai: '2026-12-10', roundLabel: 'x', orders: mixed, summary: summarize(mixed) });
    assert(m.text.includes('N080  Total Order 2, Total Quantity 55, Total Amount $ 200.00, Total Amount € 1,000.00, Total Silver Weight (g) 21.05'), 'mixed customer: $ then €');
    const none = buildEmail({ dateThai: '2026-12-10', roundLabel: 'x', orders: [ORDERS[0]], summary: summarize([ORDERS[0]]) });
    assert(none.text.includes('Total Amount : € 0.00') && none.html.includes('>€</td>') && none.html.includes('0.00</span></td></tr></table></td>'), 'no EUR order: the Total row still has the EUR cell, 0.00');
    assert(!none.text.includes('N080') && none.text.split('€').length - 1 === 1, 'no EUR order: customer lines carry no €');
  });

  const row = (no, by, extra = {}) => ({ OrdNo: no, CustCode: 'A003', CurrCode: 'USD', SumOrdQty: 10, SumOrdAmnt: 100, SumOrdExchAmnt: 100, SalesAppvBy: by, ...extra });
  await check('customer rows: largest Amount $ first, then EUR-only by EUR, then nothing counted, ties by code', () => {
    const o = (orderNo, customer, currency, usd, own) => ({ orderNo, customer, currency, qty: 1, amountOrder: own === undefined ? usd : own, amountUsd: usd, silverG: 1, createdAt: '' });
    const list = [
      o('BBC2600001', 'B001', 'USD', 500), o('BBC2600002', 'Z001', 'USD', 9000), o('BBC2600003', 'M001', 'USD', 500),
      o('BBC2600004', 'E002', 'EUR', 5500, 5000), o('BBC2600005', 'E003', 'EUR', 110, 100), o('BBT2600006', 'A009', 'USD', 70),
      o('BBC2600007', 'C001', 'USD', 0), o('BBC2600008', 'B001', 'USD', 4000),
    ];
    const mail = buildEmail({ dateThai: '2026-12-10', roundLabel: 'รอบเย็น', orders: list, summary: summarize(list) });
    const codes = [...mail.html.matchAll(/font-size:16px;font-weight:bold;color:#1f3864;">([A-Z]\d{3})</g)].map((m) => m[1]);
    assert.deepStrictEqual(codes, ['Z001', 'B001', 'M001', 'C001', 'E002', 'E003', 'A009'], codes.join(','));
  });
  await check('selection: Sales Assistant and ADMINISTRATOR orders are left out, one row per order number, sorted', () => {
    const q = queueFromRows([row('BBC2', 'Beau'), row('BBI1', 'Sales Assistant'), row('BBC1', 'Neng'), row('BBC2', 'Beau'), row('BBQ9', 'administrator'), row('BBC3', ' Fah ')]);
    assert.deepStrictEqual(q.orders.map((o) => o.orderNo), ['BBC1', 'BBC2', 'BBC3']);
    assert.strictEqual(q.skipped, 2);
    assert.strictEqual(queueFromRows([row('BBI1', 'Sales Assistant')], []).orders.length, 1, 'an empty skip list keeps every order');
    assert.deepStrictEqual(queueFromRows([row('BBC1', 'Beau', { CurrCode: ' eur ', SumOrdQty: '5', SumOrdAmnt: '1000', SumOrdExchAmnt: '1100.5' })]).orders[0],
      { orderNo: 'BBC1', customer: 'A003', currency: 'EUR', qty: 5, amountOrder: 1000, amountUsd: 1100.5, silverG: 0 });
  });
  await check('ledger: since = previous working day, never before the ledger started', () => {
    assert.strictEqual(ledgerLib.sinceDate('2026-12-18', { startedOn: null, mailed: {} }), '2026-12-18', 'no ledger yet: today only');
    assert.strictEqual(ledgerLib.sinceDate('2026-12-18', { startedOn: '2026-12-18', mailed: {} }), '2026-12-18');
    assert.strictEqual(ledgerLib.sinceDate('2026-12-19', { startedOn: '2026-12-18', mailed: {} }), '2026-12-18', 'next day looks back to the day before');
    assert.strictEqual(ledgerLib.sinceDate('2026-12-14', { startedOn: '2026-12-01', mailed: {} }), '2026-12-11', 'Monday looks back to Friday');
  });
  await check('ledger: a round takes only orders not mailed yet; a re-stamped or late order is never lost or repeated', () => {
    let ledger = { startedOn: '2026-12-18', mailed: {} };
    const noon = [{ orderNo: 'BBC1' }, { orderNo: 'BBC2' }];
    assert.deepStrictEqual(ledgerLib.pickNew(noon, ledger).map((o) => o.orderNo), ['BBC1', 'BBC2']);
    ledger = ledgerLib.markMailed(ledger, ['BBC1', 'BBC2'], '2026-12-18');
    const evening = [{ orderNo: 'BBC1' }, { orderNo: 'BBC2' }, { orderNo: 'BBC3' }]; // BBC1 was approved again, its CreateDate changed: no effect
    assert.deepStrictEqual(ledgerLib.pickNew(evening, ledger).map((o) => o.orderNo), ['BBC3']);
    assert.deepStrictEqual(ledgerLib.pickNew([{ orderNo: 'BBC3' }], ledger).map((o) => o.orderNo), ['BBC3'], 'a mail that failed marks nothing: the order stays new');
    assert.deepStrictEqual(Object.keys(ledger.mailed), ['BBC1', 'BBC2']);
  });
  await check('ledger: entries older than 7 days are dropped, the input is not changed', () => {
    const before = { startedOn: '2026-12-01', mailed: { OLD1: '2026-12-01', EDGE: '2026-12-11', KEEP: '2026-12-17' } };
    const after = ledgerLib.markMailed(before, ['NEW1'], '2026-12-18');
    assert.deepStrictEqual(Object.keys(after.mailed).sort(), ['EDGE', 'KEEP', 'NEW1']);
    assert.strictEqual(after.startedOn, '2026-12-01');
    assert.deepStrictEqual(Object.keys(before.mailed).sort(), ['EDGE', 'KEEP', 'OLD1'], 'input untouched');
    assert.strictEqual(ledgerLib.markMailed({ startedOn: null, mailed: {} }, [], '2026-12-18').startedOn, '2026-12-18');
  });
  await check('ledger file: missing or broken file = empty ledger, round trip, start day is set once', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-')), 'ledger.json');
    assert.deepStrictEqual(ledgerLib.readLedger(file), { startedOn: null, mailed: {} });
    fs.writeFileSync(file, '{ not json', 'utf8');
    assert.deepStrictEqual(ledgerLib.readLedger(file), { startedOn: null, mailed: {} });
    assert.strictEqual(ledgerLib.ensureStarted('2026-12-18', file).startedOn, '2026-12-18');
    assert.strictEqual(ledgerLib.ensureStarted('2026-12-19', file).startedOn, '2026-12-18', 'the first start day stays');
    ledgerLib.writeLedger(ledgerLib.markMailed(ledgerLib.readLedger(file), ['BBC1'], '2026-12-19'), file);
    assert.deepStrictEqual(ledgerLib.readLedger(file), { startedOn: '2026-12-18', mailed: { BBC1: '2026-12-19' } });
  });

  await check('run: a real send writes the ledger; a test mail, a skipped round and a failed send do not; the next round takes only new orders', async () => {
    const orderSvc = require('../services/approveOrdersService');
    const mailSvc = require('../services/mailService');
    const saved = { read: orderSvc.readSalesApprovedOrders, send: mailSvc.sendMail };
    const jobPath = require.resolve('../jobs/approveDateJob');
    const ledgerPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-run-')), 'ledger.json');
    const mk = (no) => ({ orderNo: no, customer: 'A003', currency: 'USD', qty: 10, amountOrder: 100, amountUsd: 100, silverG: 1 });
    let visible = [mk('BBC1'), mk('BBC2')]; // what the database says Sales has approved
    const sent = [];
    let failSend = false;
    let dbDown = false;
    orderSvc.readSalesApprovedOrders = async () => { if (dbDown) throw new Error('DB down'); return { orders: visible, skipped: 3 }; };
    const attached = []; // the attachments of every mail sent
    mailSvc.sendMail = async (m) => { if (failSend) throw new Error('SMTP down'); sent.push(m.html); attached.push(m.attachments || []); return { accepted: m.to, rejected: [] }; };
    delete require.cache[jobPath];
    try {
      const job = require('../jobs/approveDateJob');
      const ctx = { jobConfig: { to: ['a@clljewelry.com'] }, allowedDomains: ['@clljewelry.com'], dateThai: '2026-12-18', ledgerPath };
      const round1 = { time: '12:10', index: 0, count: 2, times: ['12:10', '18:10'] };
      const round2 = { time: '18:10', index: 1, count: 2, times: ['12:10', '18:10'] };

      await assert.rejects(() => job.run({ ...ctx, test: true }), /test address/, 'a test mail without a test address is refused');
      const withCopies = { ...ctx.jobConfig, cc: ['b@clljewelry.com'], bcc: ['c@clljewelry.com'] };
      const tested = await job.run({ ...ctx, jobConfig: withCopies, test: true, overrides: { to: 'tester@clljewelry.com', cc: 'b@clljewelry.com' } });
      assert.deepStrictEqual(tested.recipientLists, { to: ['tester@clljewelry.com'], cc: [], bcc: [] }, 'a test mail goes only to the test address');
      assert.strictEqual(sent.length, 1, 'the test mail went out');
      assert(!fs.existsSync(ledgerPath), 'a test mail writes no ledger');
      assert.strictEqual(attached[0].length, 1, 'a test mail carries the Excel file too');
      assert.strictEqual(attached[0][0].filename, 'SSA_Daily Order Approve 18 December 2026.xlsx');
      assert(Buffer.isBuffer(attached[0][0].content) && attached[0][0].content.length > 1000);

      const noon = await job.run({ ...ctx, round: round1 });
      assert.strictEqual(noon.status, 'ok');
      assert.strictEqual(noon.data.summary.orders, 2);
      assert.strictEqual(noon.data.summary.skippedApprovers, 3);
      assert.deepStrictEqual(ledgerLib.readLedger(ledgerPath), { startedOn: '2026-12-18', mailed: { BBC1: '2026-12-18', BBC2: '2026-12-18' } });

      visible = [mk('BBC1'), mk('BBC2'), mk('BBC3')]; // BBC3 approved after noon; BBC1 and BBC2 are still there (e.g. their CreateDate was rewritten)
      const evening = await job.run({ ...ctx, round: round2 });
      assert.strictEqual(evening.data.summary.orders, 1);
      assert.strictEqual(evening.data.summary.alreadyMailed, 2);
      const lastMail = sent[sent.length - 1];
      assert(lastMail.includes('>1</span></td>') && !lastMail.includes('>2</span></td>') && !lastMail.includes('>3</span></td>'), 'the evening mail holds only the new order (Total row: 1)');

      const nothing = await job.run({ ...ctx, round: { ...round2 } });
      assert.strictEqual(nothing.status, 'ok', 'no new order: the scheduled round sends the short notice');
      assert.strictEqual(sent.length, 4);
      const notice = sent[sent.length - 1];
      assert(notice.includes('No orders received') && notice.includes('font-size:32px') && notice.includes('#c00000'), 'big red line');
      assert.strictEqual(attached[attached.length - 1].length, 0, 'the "No orders received" notice has no Excel file');
      assert(!notice.includes('Total Order') && !notice.includes('BBC'), 'no summary strip, no order list');
      assert.deepStrictEqual(Object.keys(ledgerLib.readLedger(ledgerPath).mailed), ['BBC1', 'BBC2', 'BBC3'], 'the notice marks nothing');
      const off = await job.run({ ...ctx, jobConfig: { ...ctx.jobConfig, sendWhenEmpty: false }, round: { ...round2 } });
      assert.strictEqual(off.status, 'skipped', 'sendWhenEmpty false: no mail');
      const manual = await job.run({ ...ctx, mode: 'mail' });
      assert.strictEqual(manual.status, 'skipped', 'manual Send mail now with nothing: no mail');
      const testNotice = await job.run({ ...ctx, test: true, overrides: { to: 'tester@clljewelry.com' } });
      assert.strictEqual(testNotice.status, 'ok', 'a test mail shows the empty layout');
      assert(sent[sent.length - 1].includes('No orders received'), 'test mail, empty layout');
      assert.strictEqual(sent.length, 5);

      visible = [...visible, mk('BBC4')];
      failSend = true;
      await assert.rejects(() => job.run({ ...ctx, round: round2 }), /SMTP down/);
      assert(!('BBC4' in ledgerLib.readLedger(ledgerPath).mailed), 'a failed send marks nothing, the retry takes BBC4');
      failSend = false;
      const retry = await job.run({ ...ctx, round: round2 });
      assert.strictEqual(retry.data.summary.orders, 1);
      assert('BBC4' in ledgerLib.readLedger(ledgerPath).mailed);
      dbDown = true;
      const sentBefore = sent.length;
      await assert.rejects(() => job.run({ ...ctx, round: round2 }), /DB down/);
      assert.strictEqual(sent.length, sentBefore, 'a database error is never sent as "no new orders"');
      dbDown = false;

      assert.strictEqual((await job.run({ ...ctx, dateThai: '2026-12-19', round: round1 })).status, 'skipped', 'Saturday: no mail');
      assert.strictEqual((await job.run({ ...ctx, dateThai: '2026-12-20', round: round1 })).status, 'skipped', 'Sunday: no mail');
    } finally {
      orderSvc.readSalesApprovedOrders = saved.read;
      mailSvc.sendMail = saved.send;
      delete require.cache[jobPath];
    }
  });
  await check('excel: Summary = the mail table (same numbers), Orders = one row per order largest $ first, EUR after, BBT / BBP noted', async () => {
    const ExcelJS = require('exceljs');
    const job = require('../jobs/approveDateJob');
    const orders = [...ORDERS, { orderNo: 'BBC2619600', customer: 'A003', currency: 'USD', qty: 5, amountOrder: 50, amountUsd: 50, silverG: 2.5 }];
    const summary = summarize(orders, ['BBT'], ['BBP']);
    const email = job.buildEmail({ dateThai: '2026-12-10', roundLabel: 'รอบเช้า', roundTime: '12:30', orders, summary });
    assert.strictEqual(email.attachmentName, 'SSA_Daily Order Approve 10 December 2026.xlsx');
    const file = await job.excelFor({ email, orders, summary });
    assert.strictEqual(file.filename, email.attachmentName);
    assert(file.contentType.includes('spreadsheetml'));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file.content);
    assert.deepStrictEqual(wb.worksheets.map((w) => w.name), ['Summary', 'Orders']);
    const sum = wb.getWorksheet('Summary');
    assert.strictEqual(sum.getCell('A1').value, email.heading, 'same title as the mail');
    assert.deepStrictEqual([2, 3, 4, 5, 6].map((c) => sum.getCell(2, c).value), ['Order', 'Quantity', 'Amount $', 'Amount €', 'Silver Weight (g)']);
    const total = (c) => sum.getCell(3, c).value.result;
    assert.strictEqual(total(2), summary.orders, 'Total Order');
    assert.strictEqual(total(3), summary.qty, 'Total Quantity');
    assert.strictEqual(total(4), summary.usd, 'Total Amount $');
    assert.strictEqual(total(5), summary.eur, 'Total Amount EUR');
    assert.strictEqual(total(6), summary.silverG, 'Total Silver Weight');
    assert.strictEqual(sum.getCell(3, 4).value.formula, 'SUM(D4:D7)', 'the Total row is a formula over the customer rows');
    const codes = [4, 5, 6, 7].map((r) => sum.getCell(r, 1).value);
    assert.deepStrictEqual(codes, ['A003', 'N044', 'N080', 'Q037'], 'one row per customer: largest $ first, then the EUR-only one, then the BBT-only one');
    assert.strictEqual(sum.getCell(4, 2).value, 2, 'A003 has 2 orders');
    assert.strictEqual(sum.getCell(5, 3).value, null, 'BBP-only customer: no quantity counted');
    assert.strictEqual(sum.getCell(7, 4).value, null, 'BBT-only customer: nothing counted, blank cell');
    assert.strictEqual(sum.getCell(4, 4).numFmt, '_("$"* #,##0.00_)', 'the currency sign at the left edge of the cell');
    const ord = wb.getWorksheet('Orders');
    assert.deepStrictEqual([1, 2, 3, 4, 5, 6, 7, 8].map((c) => ord.getCell(1, c).value), ['Order', 'Customer', 'Currency', 'Quantity', 'Amount $', 'Amount €', 'Silver Weight (g)', 'Note']);
    assert.strictEqual(ord.rowCount, orders.length + 1, 'one row per order');
    const nos = [2, 3, 4, 5, 6].map((r) => ord.getCell(r, 1).value);
    assert.deepStrictEqual(nos, ['BBC2619536', 'BBT2600002', 'BBC2619600', 'BBP2600668', 'BBQ2600001'], 'largest Amount $ first, the EUR order last');
    assert.strictEqual(ord.getCell(3, 8).value, 'Not counted in the totals', 'BBT noted');
    assert.strictEqual(ord.getCell(5, 8).value, 'Quantity not counted', 'BBP noted');
    assert.strictEqual(ord.getCell(6, 6).value, 1000, 'EUR order: the amount is in the EUR column');
    assert.strictEqual(ord.getCell(6, 5).value, null, 'EUR order: nothing in the $ column');
    assert.strictEqual(ord.autoFilter, `A1:H${orders.length + 1}`, 'the heading row has filter buttons');
    await assert.rejects(() => job.excelFor({ email, orders: [], summary }), /at least one order/, 'an empty file is never built');
  });
  await check('excel: no file when nothing is waiting; a failing file build never stops the mail', async () => {
    const orderSvc = require('../services/approveOrdersService');
    const mailSvc = require('../services/mailService');
    const saved = { read: orderSvc.readSalesApprovedOrders, send: mailSvc.sendMail };
    const jobPath = require.resolve('../jobs/approveDateJob');
    const excelPath = require.resolve('../jobs/approveExcel');
    const ledgerPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-xl-')), 'ledger.json');
    const sent = [];
    let visible = [];
    orderSvc.readSalesApprovedOrders = async () => ({ orders: visible, skipped: 0 });
    mailSvc.sendMail = async (m) => { sent.push(m); return { accepted: m.to, rejected: [] }; };
    delete require.cache[jobPath];
    try {
      let job = require('../jobs/approveDateJob');
      await assert.rejects(() => job.excel(), (err) => err.noOrders === true, 'nothing waiting: no file (the route answers 404)');
      visible = [{ orderNo: 'BBC1', customer: 'A003', currency: 'USD', qty: 10, amountOrder: 100, amountUsd: 100, silverG: 1 }];
      const file = await job.excel();
      assert.strictEqual(file.orderCount, 1);
      assert(file.filename.endsWith('.xlsx') && file.content.length > 1000);
      assert(!fs.existsSync(ledgerPath), 'the download writes nothing');
      // the file builder fails: the mail still goes out, without the file, and the message says so
      require.cache[excelPath].exports = { ...require.cache[excelPath].exports, buildExcel: async () => { throw new Error('boom'); } };
      delete require.cache[jobPath];
      job = require('../jobs/approveDateJob');
      const ctx = { jobConfig: { to: ['a@clljewelry.com'] }, allowedDomains: ['@clljewelry.com'], dateThai: '2026-12-18', ledgerPath, round: { time: '12:30', index: 0, count: 2, times: ['12:30', '18:30'] } };
      const result = await job.run(ctx);
      assert.strictEqual(result.status, 'ok');
      assert(result.message.includes('Excel file not attached'));
      assert.strictEqual(sent.length, 1);
      assert(!sent[0].attachments, 'no file on that mail');
      assert('BBC1' in ledgerLib.readLedger(ledgerPath).mailed, 'the mail was sent, so the order is in the ledger');
    } finally {
      orderSvc.readSalesApprovedOrders = saved.read;
      mailSvc.sendMail = saved.send;
      delete require.cache[excelPath];
      delete require.cache[jobPath];
    }
  });
  await check('sender name: a job can show its own name, the address stays MAIL_FROM', () => {
    const from = 'CLL Silver Rate <hello@clljewelry.com>';
    assert.strictEqual(senderWithName(from), from, 'no name set keeps MAIL_FROM');
    assert.strictEqual(senderWithName(from, '   '), from, 'blank name keeps MAIL_FROM');
    assert.deepStrictEqual(senderWithName(from, 'CLL Approve Date'), { name: 'CLL Approve Date', address: 'hello@clljewelry.com' });
    assert.deepStrictEqual(senderWithName('hello@clljewelry.com', 'CLL Approve Date'), { name: 'CLL Approve Date', address: 'hello@clljewelry.com' });
    assert.strictEqual(senderWithName(from, 'Bad\r\nBcc: x@y.com <a>"').name, 'Bad Bcc: x@y.com a', 'line breaks, quotes and brackets are removed');
  });

  // Scheduler with two rounds, a fake clock and a fake job (temporary state file)
  const statePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'autojobs-')), 'state.json');
  let nowMs = Date.parse('2026-12-10T04:59:00Z'); // 11:59 Thai
  const calls = [];
  let failNext = false;
  const fakeJob = {
    id: 'approveDate', label: 'Approve Date Mail', steps: [{ key: 'read', label: 'Read' }, { key: 'send', label: 'Send' }],
    run: async ({ round, report }) => {
      report('read', 'active'); report('read', 'done'); report('send', 'active');
      if (failNext) { failNext = false; throw new Error('SMTP down'); }
      report('send', 'done');
      calls.push(round.time);
      return { status: 'ok', message: `sent ${round.time}`, data: { summary: { orders: 1 } }, recipientResults: [] };
    },
  };
  const cfg = { allowedDomains: ['@clljewelry.com'], jobs: { approveDate: { enabled: true, times: ['12:00', '18:00'], to: ['a@clljewelry.com'], retryEveryMinutes: 5, giveUpAfterMinutes: 120 } } };
  const silent = { log() {}, error() {} };
  const scheduler = createScheduler({ jobs: { approveDate: fakeJob }, readConfig: () => cfg, statePath, clock: () => new Date(nowMs), log: silent, isEnabled: () => true });
  const at = (iso) => { nowMs = Date.parse(iso); };

  await check('scheduler: nothing before 12:00, morning round at 12:00, evening round at 18:00, each once', async () => {
    await scheduler.tick();
    assert.deepStrictEqual(calls, []);
    at('2026-12-10T05:00:30Z'); await scheduler.tick(); await scheduler.tick();
    assert.deepStrictEqual(calls, ['12:00']);
    at('2026-12-10T11:00:30Z'); await scheduler.tick(); await scheduler.tick();
    assert.deepStrictEqual(calls, ['12:00', '18:00']);
    const keys = Object.keys(scheduler.getState().jobs).sort();
    assert.deepStrictEqual(keys, ['approveDate#1200', 'approveDate#1800']);
    assert.deepStrictEqual(scheduler.getState().history.map((h) => h.round), ['12:00', '18:00']);
  });
  await check('scheduler: a failed round retries after 5 minutes and the other round is not affected', async () => {
    at('2026-12-11T05:00:30Z'); failNext = true; // next day, morning round fails
    await scheduler.tick();
    assert.strictEqual(scheduler.getState().jobs['approveDate#1200'].status, 'retrying');
    at('2026-12-11T05:03:00Z'); await scheduler.tick();
    assert.strictEqual(calls.length, 2, 'no retry before 5 minutes');
    at('2026-12-11T05:06:00Z'); await scheduler.tick();
    assert.strictEqual(scheduler.getState().jobs['approveDate#1200'].status, 'ok');
    assert.strictEqual(scheduler.getState().jobs['approveDate#1200'].attempts, 2);
  });
  await check('scheduler: a round missed by more than giveUpAfterMinutes is marked missed, not sent late', async () => {
    at('2026-12-12T09:30:00Z'); // Saturday 16:30 Thai: morning round is 4.5 h late, evening round still open
    await scheduler.tick();
    assert.strictEqual(scheduler.getState().jobs['approveDate#1200'].status, 'gave_up');
    assert.strictEqual(calls.length, 3, 'the late morning round was not sent');
    assert.strictEqual(scheduler.getState().jobs['approveDate#1800'].date, '2026-12-10', 'evening round of 12 Dec has not started');
  });
  await check('status view: two rounds, focus on the one that is waiting', () => {
    const state = { history: [], jobs: { 'approveDate#1200': { date: '2026-12-10', status: 'ok', attempts: 1, message: 'sent', data: { summary: { orders: 1 } }, steps: {}, recipients: [] } } };
    const status = buildStatus({ config: cfg, configError: null, state, jobs: { approveDate: fakeJob }, schedulerEnabled: true, nowMs: Date.parse('2026-12-10T08:00:00Z') }); // 15:00 Thai
    const view = status.jobs[0];
    assert.deepStrictEqual(view.times, ['12:00', '18:00']);
    assert.deepStrictEqual(view.rounds.map((r) => r.status), ['ok', 'waiting']);
    assert.strictEqual(view.status, 'waiting');
    assert.strictEqual(view.rounds[0].summary.orders, 1);
  });

  if (process.argv.includes('--db')) {
    const { readSalesApprovedOrders } = require('../services/approveOrdersService');
    const approve = require('../jobs/approveDateJob');
    const since = (process.argv.find((a) => a.startsWith('--since=')) || '').slice(8);
    console.log('\n--db: reading real orders (SELECT only)');
    if (since) {
      const found = await readSalesApprovedOrders({ since }); // every order Sales approved since that day, the ledger is not used
      console.log({ since, skippedApprovers: found.skipped }, summarize(found.orders));
    } else {
      const peek = await approve.peek();
      console.log({ since: peek.since, alreadyMailed: peek.alreadyMailed, skippedApprovers: peek.skippedApprovers }, peek.summary, `${peek.orders.length} order(s)`, peek.error || '');
    }
    process.exit(process.exitCode || 0);
  }
  console.log(`\n${passed} checks passed`);
}

main().catch((err) => { console.error(err); process.exit(1); });
