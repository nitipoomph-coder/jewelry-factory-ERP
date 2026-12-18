// Data basis of the Sales pages (Sales Summary, Customer Report Matrix, Order List): which orders are counted.
// `po` is the default (orders with a PO number); `all` counts every order, the same as the legacy system.
// The URL carries `basis=all` only when it is not the default; the API takes the same `basis` query value.
export type SalesBasis = 'po' | 'all';

export const DEFAULT_SALES_BASIS: SalesBasis = 'po';

export const SALES_BASIS_OPTIONS: { value: SalesBasis; label: string }[] = [
  { value: 'po', label: 'Orders with PO' },
  { value: 'all', label: 'All orders (legacy)' },
];

// One line under or beside the switch; changes with the choice.
export const SALES_BASIS_HELP: Record<SalesBasis, string> = {
  po: 'Orders without a PO number are not counted.',
  all: 'Orders without a PO number are counted, same as the legacy system.',
};

export function salesBasisLabel(basis: SalesBasis): string {
  return SALES_BASIS_OPTIONS.find(option => option.value === basis)?.label ?? SALES_BASIS_OPTIONS[0].label;
}

// URL value -> basis; anything but `all` is the default.
export function parseSalesBasis(value: string | null | undefined): SalesBasis {
  return value === 'all' ? 'all' : DEFAULT_SALES_BASIS;
}
