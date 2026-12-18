/**
 * Read-only check of the "Data basis" switch (Sales Summary / Matrix / Order List).
 *
 * Usage (from the backend folder):  node scripts/test-sales-basis.js [YYYY-MM-DD YYYY-MM-DD]
 * Default period: 2026-12-01 to 2026-12-18 by order date. SELECT only, WITH (NOLOCK), parameters only.
 *
 * Checks
 *   1. VW_Web_SalesAllOrders (basis=all) and VW_Web_SalesDashboard (basis=po) have the same columns
 *      (names, order, types).
 *   2. all >= po for order count, line count and amount (the all view only drops the PO filter).
 *   3. all amount (SUM ItemAmnt) equals SUM(OrdHD.SumOrdExchAmnt) of the same orders (same filters).
 *   4. Reference numbers from 2026-12-18 (817 orders / 1,638,007.77 USD all; 783 / 1,223,513.08 USD po)
 *      are printed; new orders may have arrived, so they are not asserted for equality.
 * Exit code 0 = all checks pass, 1 = a check failed or an error happened. No host or password is printed.
 */
const { getPool, sql } = require('../db');

const VIEWS = { po: 'dbo.VW_Web_SalesDashboard', all: 'dbo.VW_Web_SalesAllOrders' };
const REFERENCE = {
  po: { orders: 783, amount: 1223513.08 },
  all: { orders: 817, amount: 1638007.77 },
};

const fromArg = process.argv[2] || '2026-12-01';
const toArg = process.argv[3] || '2026-12-18';
const ISO = /^\d{4}-\d{2}-\d{2}$/;
if (!ISO.test(fromArg) || !ISO.test(toArg)) {
  console.error('Dates must be YYYY-MM-DD');
  process.exit(1);
}

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
  if (!ok) failures += 1;
}
const money = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cents = (n) => Math.round(Number(n) * 100);

function dateRange(request) {
  // Whole days: from 00:00 of the first day up to (not including) the day after the last day
  const from = new Date(`${fromArg}T00:00:00`);
  const toExclusive = new Date(`${toArg}T00:00:00`);
  toExclusive.setDate(toExclusive.getDate() + 1);
  request.input('fromDate', sql.DateTime, from);
  request.input('toDate', sql.DateTime, toExclusive);
}

// Column list of a view without reading any row
async function columnsOf(pool, view) {
  const result = await pool.request().query(`SELECT TOP 0 * FROM ${view} WITH (NOLOCK)`);
  return Object.values(result.recordset.columns)
    .sort((a, b) => a.index - b.index)
    .map((c) => `${c.name}:${c.type.declaration}(${c.length ?? ''},${c.precision ?? ''},${c.scale ?? ''})`);
}

async function totalsOf(pool, view) {
  const request = pool.request();
  dateRange(request);
  const result = await request.query(`
    SELECT
      COUNT(DISTINCT v.OrdNo) AS orders,
      COUNT(*) AS lines,
      SUM(v.ItemAmnt) AS amount
    FROM ${view} v WITH (NOLOCK)
    WHERE v.OrdDate >= @fromDate AND v.OrdDate < @toDate
      AND ISNULL(v.CustStatus, 'Y') = 'Y'
  `);
  const row = result.recordset[0];
  return { orders: row.orders, lines: row.lines, amount: Number(row.amount || 0) };
}

// Same orders straight from the order headers: not cancelled, active customer, not a non-sales prefix,
// and with at least one line (the views join OrdHD to OrdDT)
async function headerTotal(pool) {
  const request = pool.request();
  dateRange(request);
  const result = await request.query(`
    SELECT COUNT(DISTINCT h.OrdNo) AS orders, SUM(ISNULL(h.SumOrdExchAmnt, 0.0)) AS amount
    FROM dbo.OrdHD h WITH (NOLOCK)
    WHERE h.OrdDate >= @fromDate AND h.OrdDate < @toDate
      AND ISNULL(h.OrdStatus, N'') <> 'C'
      AND SUBSTRING(h.OrdNo, 1, 3) NOT IN ('BBP','BBK','BBS','BBL','BBT','BBD')
      AND NOT EXISTS (SELECT 1 FROM dbo.GMCust c WITH (NOLOCK) WHERE c.CustCode = h.CustCode AND ISNULL(c.CustStatus, N'Y') <> 'Y')
      AND EXISTS (SELECT 1 FROM dbo.OrdDT d WITH (NOLOCK) WHERE d.OrdID = h.OrdID AND d.OrdNo = h.OrdNo)
  `);
  const row = result.recordset[0];
  return { orders: row.orders, amount: Number(row.amount || 0) };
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

  console.log(`Period ${fromArg} to ${toArg} by order date, active customers only`);

  const [colsPo, colsAll] = await Promise.all([columnsOf(pool, VIEWS.po), columnsOf(pool, VIEWS.all)]);
  check('Both views have the same columns (names, order, types)', JSON.stringify(colsPo) === JSON.stringify(colsAll), `${colsPo.length} vs ${colsAll.length} columns`);

  const po = await totalsOf(pool, VIEWS.po);
  const all = await totalsOf(pool, VIEWS.all);
  console.log(`po : ${po.orders} orders, ${po.lines} lines, ${money(po.amount)} USD   (2026-12-18 reference: ${REFERENCE.po.orders} orders, ${money(REFERENCE.po.amount)})`);
  console.log(`all: ${all.orders} orders, ${all.lines} lines, ${money(all.amount)} USD   (2026-12-18 reference: ${REFERENCE.all.orders} orders, ${money(REFERENCE.all.amount)})`);

  check('all orders >= po orders', all.orders >= po.orders, `${all.orders} >= ${po.orders}`);
  check('all lines >= po lines', all.lines >= po.lines, `${all.lines} >= ${po.lines}`);
  check('all amount >= po amount', cents(all.amount) >= cents(po.amount), `${money(all.amount)} >= ${money(po.amount)}`);
  check('all has orders without a PO number (more orders than po)', all.orders > po.orders, `${all.orders - po.orders} more`);
  check('Live numbers are not below the 2026-12-18 reference (data only grows)', all.orders >= REFERENCE.all.orders && po.orders >= REFERENCE.po.orders
    && cents(all.amount) >= cents(REFERENCE.all.amount) - 1 && cents(po.amount) >= cents(REFERENCE.po.amount) - 1,
    'a lower number means orders were cancelled or changed since then');

  const header = await headerTotal(pool);
  console.log(`OrdHD: ${header.orders} orders, SUM(SumOrdExchAmnt) ${money(header.amount)} USD`);
  check('all amount equals SUM(OrdHD.SumOrdExchAmnt) of the same orders', Math.abs(cents(all.amount) - cents(header.amount)) <= 1, `${money(all.amount)} vs ${money(header.amount)}, difference ${money(all.amount - header.amount)}`);
  check('all order count equals the OrdHD order count', all.orders === header.orders, `${all.orders} vs ${header.orders}`);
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
