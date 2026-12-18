/**
 * Read-only check of the Top Item Gallery source (GET /api/items/top-gallery).
 *
 * Usage (from the backend folder):  node scripts/test-top-gallery.js [YEAR]      default YEAR = 2026
 * SELECT only, WITH (NOLOCK), parameters only. No host or password is printed.
 *
 * The gallery now reads the order-line view VW_Web_SalesAllOrders (no PO filter). The view it used before,
 * VW_Web_SalesDashboard, is the same lines minus the orders with a blank PO, TOP, Test, Testing or Stock. So:
 *   1. Default (nothing excluded): the handler totals equal SUM over the new line view.
 *   2. excludePo=blank,top,test,stock: the handler totals equal SUM over the OLD view (the numbers users saw before).
 *   3. excludePo=blank: the handler total equals the new view with a blank PO left out; the total never grows.
 *   4. An unknown excludePo key answers 400.
 * Totals are compared by quantity and by amount (cents). Order date basis, all groups, all product types.
 * Exit code 0 = all checks pass, 1 = a check failed or an error happened.
 */
const { getPool, sql } = require('../db');

const YEAR = Number(process.argv[2] || 2026);
if (!Number.isInteger(YEAR)) {
  console.error('YEAR must be a number');
  process.exit(1);
}

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
  if (!ok) failures += 1;
}
const money = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cents = (n) => Math.round(Number(n) * 100);

// Call the real route handler without HTTP
function callGallery(query) {
  const router = require('../routes/topOrdersGallery');
  const layer = router.stack.find((l) => l.route && l.route.path === '/top-gallery');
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

// Same rows as the gallery query: order date in the year, an item number, with an optional PO condition
async function viewTotals(pool, view, poValues) {
  const request = pool.request();
  request.input('fromDate', sql.DateTime, new Date(`${YEAR}-01-01T00:00:00`));
  request.input('toDate', sql.DateTime, new Date(`${YEAR + 1}-01-01T00:00:00`));
  let poCondition = '';
  if (poValues && poValues.length > 0) {
    const names = poValues.map((v, i) => { request.input(`p${i}`, sql.NVarChar, v); return `@p${i}`; });
    poCondition = ` AND LTRIM(RTRIM(ISNULL(PONo, ''))) NOT IN (${names.join(',')})`;
  }
  const result = await request.query(`
    SELECT SUM(ISNULL(ItemQty, 0)) AS qty, SUM(ISNULL(ItemAmnt, 0)) AS amnt
    FROM ${view} WITH (NOLOCK)
    WHERE OrdDate >= @fromDate AND OrdDate < @toDate
      AND ItemNo IS NOT NULL AND LTRIM(RTRIM(ItemNo)) <> ''${poCondition}`);
  return { qty: Number(result.recordset[0].qty || 0), amnt: Number(result.recordset[0].amnt || 0) };
}

async function galleryTotals(excludePo) {
  const query = { years: String(YEAR), baseYear: String(YEAR), dateField: 'ordDate', groups: 'all', limit: '5' };
  if (excludePo) query.excludePo = excludePo;
  const api = await callGallery(query);
  const summary = (api.body && api.body.summary) || {};
  return { status: api.status, qty: Number(summary.portfolioTotalQty || 0), amnt: Number(summary.portfolioTotalAmnt || 0) };
}

function sameTotals(a, b) {
  return a.qty === b.qty && Math.abs(cents(a.amnt) - cents(b.amnt)) <= 1;
}
const show = (t) => `${t.qty} pcs, ${money(t.amnt)} USD`;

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

  console.log(`Year ${YEAR} by order date, every group, every product type`);

  const lineAll = await viewTotals(pool, 'dbo.VW_Web_SalesAllOrders', null);
  const oldView = await viewTotals(pool, 'dbo.VW_Web_SalesDashboard', null);
  const lineBlank = await viewTotals(pool, 'dbo.VW_Web_SalesAllOrders', ['']);
  console.log(`new line view     : ${show(lineAll)}`);
  console.log(`old view          : ${show(oldView)}`);
  console.log(`new, blank PO out : ${show(lineBlank)}`);

  const byDefault = await galleryTotals(null);
  check('top-gallery answers 200 by default', byDefault.status === 200, `status ${byDefault.status}`);
  check('Default: handler totals equal the new line view', sameTotals(byDefault, lineAll), `${show(byDefault)} vs ${show(lineAll)}`);

  const excludeAll = await galleryTotals('blank,top,test,stock');
  check('Exclude all four: handler totals equal the old view (what users saw before)', sameTotals(excludeAll, oldView), `${show(excludeAll)} vs ${show(oldView)}`);

  const excludeBlank = await galleryTotals('blank');
  check('Exclude blank PO: handler totals equal the new view without blank PO', sameTotals(excludeBlank, lineBlank), `${show(excludeBlank)} vs ${show(lineBlank)}`);
  check('Excluding never adds to the total', excludeAll.qty <= excludeBlank.qty && excludeBlank.qty <= byDefault.qty);

  const bad = await callGallery({ years: String(YEAR), excludePo: 'blank,nope' });
  check('excludePo with an unknown key answers 400', bad.status === 400, `status ${bad.status}`);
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
