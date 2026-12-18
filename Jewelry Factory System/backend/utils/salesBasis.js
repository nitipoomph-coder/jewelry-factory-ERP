// Data basis of the Sales pages (query parameter `basis`):
//   po  (default) -> dbo.VW_Web_SalesDashboard : only orders with a real PO number
//   all           -> dbo.VW_Web_SalesAllOrders : every order, same as the legacy VB.NET system
// Both views have the same 42 columns. The view name comes from this fixed list only; the query
// value is never written into SQL. Any other value is a 400 (the client must fix it).
const SALES_VIEWS = Object.freeze({
  po: 'dbo.VW_Web_SalesDashboard',
  all: 'dbo.VW_Web_SalesAllOrders'
});

function resolveSalesBasis(req) {
  const raw = req.query.basis;
  const key = raw === undefined || raw === '' ? 'po' : String(raw).trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(SALES_VIEWS, key)) {
    const err = new Error('Invalid basis: expected po or all');
    err.statusCode = 400;
    throw err;
  }
  return { basis: key, view: SALES_VIEWS[key] };
}

module.exports = { SALES_VIEWS, resolveSalesBasis };
