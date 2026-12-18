/**
 * Read-only check of the Sales amount rule (legacy VB.NET FrmSalesYear_SumCust).
 *
 * Usage (from the backend folder):  node scripts/test-sales-view.js [YEAR]      default YEAR = 2026
 * SELECT only, WITH (NOLOCK), parameters only. No host or password is printed.
 *
 * Checks
 *   1. VW_Web_SalesAllOrdersHD (one row per order) total of the year equals SUM(OrdHD.SumOrdExchAmnt) under the legacy
 *      rule: not a BBP/BBK/BBS/BBL/BBT/BBD order, active customer, cancelled orders INCLUDED, no PO filter.
 *   2. The order count of the view equals the OrdHD order count (one row per order, no duplicates).
 *   3. /api/dashboard/customer-summary (the real handler) gives the same year total as the view, and the same total
 *      for every customer, so the Sales Summary and the Matrix match the legacy report.
 *   4. Exclude filter (excludePo): the handler total with excludePo=blank, and with blank,top,test,stock, equals the view total
 *      read with its own PONo condition, and kept + left out = everything. A bad key answers 400.
 *   5. Reference of 2026-12-17 (legacy report): 2026 total 33,561,289.55 USD over 22,443 orders. New orders only add to it,
 *      so the live total must not be lower.
 * Exit code 0 = all checks pass, 1 = a check failed or an error happened.
 */
const { getPool, sql } = require('../db');

const YEAR = Number(process.argv[2] || 2026);
if (!Number.isInteger(YEAR)) {
  console.error('YEAR must be a number');
  process.exit(1);
}
const REFERENCE = { year: 2026, orders: 22443, amount: 33561289.55 };

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
  if (!ok) failures += 1;
}
const money = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cents = (n) => Math.round(Number(n) * 100);

function yearRange(request) {
  request.input('fromDate', sql.DateTime, new Date(`${YEAR}-01-01T00:00:00`));
  request.input('toDate', sql.DateTime, new Date(`${YEAR + 1}-01-01T00:00:00`));
}

// Call the real route handler without HTTP
function callCustomerSummary(query) {
  const router = require('../routes/customerReportMatrix');
  const layer = router.stack.find((l) => l.route && l.route.path === '/customer-summary');
  const handler = layer.route.stack[0].handle;
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ status: this.statusCode, body }); },
    };
    handler({ query }, res).catch(reject);
  });
}

async function main() {
  // db.js prints the server name when it connects: keep it out of the output
  const realLog = console.log;
  console.log = () => {};
  let pool;
  try {
    pool = await getPool();
  } finally {
    console.log = realLog;
  }

  console.log(`Year ${YEAR} by order date, active customers, cancelled orders included`);

  const viewReq = pool.request();
  yearRange(viewReq);
  const viewRes = await viewReq.query(`
    SELECT CustCode, COUNT(*) AS orders, SUM(OrderAmnt) AS amount
    FROM dbo.VW_Web_SalesAllOrdersHD WITH (NOLOCK)
    WHERE OrdDate >= @fromDate AND OrdDate < @toDate AND ISNULL(CustStatus, 'Y') = 'Y'
    GROUP BY CustCode`);
  const view = { orders: 0, amount: 0, byCust: {} };
  for (const r of viewRes.recordset) {
    view.orders += r.orders;
    view.amount += Number(r.amount || 0);
    view.byCust[r.CustCode] = Number(r.amount || 0);
  }

  const hdReq = pool.request();
  yearRange(hdReq);
  const hdRes = await hdReq.query(`
    SELECT COUNT(*) AS orders, SUM(ISNULL(OrdHD.SumOrdExchAmnt, 0.0)) AS amount
    FROM dbo.OrdHD WITH (NOLOCK)
    WHERE OrdHD.OrdDate >= @fromDate AND OrdHD.OrdDate < @toDate
      AND SUBSTRING(OrdHD.OrdNo, 1, 3) NOT IN ('BBP','BBK','BBS','BBL','BBT','BBD')
      AND NOT EXISTS (SELECT 1 FROM dbo.GMCust WITH (NOLOCK) WHERE GMCust.CustCode = OrdHD.CustCode AND ISNULL(GMCust.CustStatus, N'Y') <> 'Y')`);
  const hd = { orders: hdRes.recordset[0].orders, amount: Number(hdRes.recordset[0].amount || 0) };

  console.log(`view : ${view.orders} orders, ${money(view.amount)} USD`);
  console.log(`OrdHD: ${hd.orders} orders, ${money(hd.amount)} USD`);
  check('View amount equals SUM(OrdHD.SumOrdExchAmnt) under the legacy rule', Math.abs(cents(view.amount) - cents(hd.amount)) <= 1, `difference ${money(view.amount - hd.amount)}`);
  check('View has one row per order (same count as OrdHD)', view.orders === hd.orders, `${view.orders} vs ${hd.orders}`);

  const api = await callCustomerSummary({ years: String(YEAR) });
  check('customer-summary answers 200', api.status === 200 && api.body.ok === true, `status ${api.status}`);
  let apiTotal = 0;
  let wrongCust = 0;
  for (const c of api.body.data || []) {
    const v = Number((c.data || {})[String(YEAR)] || 0);
    apiTotal += v;
    if (Math.abs(cents(v) - cents(view.byCust[c.id] || 0)) > 1) wrongCust += 1;
  }
  check('customer-summary year total equals the view total', Math.abs(cents(apiTotal) - cents(view.amount)) <= 1, `${money(apiTotal)} vs ${money(view.amount)}`);
  check('customer-summary matches the view for every customer', wrongCust === 0, `${wrongCust} customers differ`);

  // Exclude filter: the same total from the view with an independent PONo condition
  const poCases = [
    { key: 'blank', values: [''] },
    { key: 'blank,top,test,stock', values: ['', 'TOP', 'Test', 'Testing', 'Stock', 'STOCK'] },
  ];
  for (const poCase of poCases) {
    const poReq = pool.request();
    yearRange(poReq);
    const names = poCase.values.map((v, i) => { poReq.input(`p${i}`, sql.NVarChar, v); return `@p${i}`; });
    const poRes = await poReq.query(`
      SELECT SUM(OrderAmnt) AS amount, COUNT(*) AS orders
      FROM dbo.VW_Web_SalesAllOrdersHD WITH (NOLOCK)
      WHERE OrdDate >= @fromDate AND OrdDate < @toDate AND ISNULL(CustStatus, 'Y') = 'Y'
        AND LTRIM(RTRIM(ISNULL(PONo, ''))) NOT IN (${names.join(',')})`);
    const kept = Number(poRes.recordset[0].amount || 0);
    const apiPo = await callCustomerSummary({ years: String(YEAR), excludePo: poCase.key });
    let apiPoTotal = 0;
    for (const c of apiPo.body.data || []) apiPoTotal += Number((c.data || {})[String(YEAR)] || 0);
    console.log(`excludePo=${poCase.key}: keeps ${poRes.recordset[0].orders} of ${view.orders} orders, ${money(kept)} USD`);
    check(`excludePo=${poCase.key}: handler total equals the view with the same PO condition`, apiPo.status === 200 && Math.abs(cents(apiPoTotal) - cents(kept)) <= 1, `${money(apiPoTotal)} vs ${money(kept)}`);
    check(`excludePo=${poCase.key}: never adds to the total`, cents(kept) <= cents(view.amount) + 1);
  }
  const badPo = await callCustomerSummary({ years: String(YEAR), excludePo: 'blank,nope' });
  check('excludePo with an unknown key answers 400', badPo.status === 400, `status ${badPo.status}`);

  if (YEAR === REFERENCE.year) {
    console.log(`Reference 2026-12-17 (legacy report): ${REFERENCE.orders} orders, ${money(REFERENCE.amount)} USD`);
    check('Live total is not below the legacy reference (data only grows)', view.orders >= REFERENCE.orders && cents(view.amount) >= cents(REFERENCE.amount) - 1, 'a lower number means orders were changed or cancelled');
  }
}

main()
  .then(() => {
    console.log(failures === 0 ? '\nAll checks passed' : `\n${failures} check(s) failed`);
    process.exit(failures === 0 ? 0 : 1);
  })
  .catch((err) => {
    console.error('ERROR:', err.message);
    process.exit(1);
  });
