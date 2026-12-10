/** Money with its currency, e.g. "6.77 USD"; a missing price shows a dash */
export function fmtMoney(amount: number | null | undefined, currency: string): string {
  if (amount == null || !Number.isFinite(amount)) return '—';
  const text = amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency ? `${text} ${currency}` : text;
}

/** Currency to show: PK purchase orders carry none, and the page says so instead of guessing one */
export function curLabel(currency: string): string {
  return currency || 'no currency recorded';
}

/** Descriptions in the database carry line breaks and runs of spaces: show them on one flowing line */
export function cleanText(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

/** Price range of one currency: "6.77" or "6.77 – 7.10" (currency added by the caller) */
export function fmtPriceRange(min: number | null, max: number | null): string {
  if (min == null || max == null) return '—';
  const f = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return min === max ? f(min) : `${f(min)} – ${f(max)}`;
}

/** Quantity per piece, up to 4 decimals ("2", "0.5", "0.3333") */
export function fmtPerPiece(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', { maximumFractionDigits: 4 });
}
