import type { AgingLine } from '../../../types/subcontract';
import { fmtQty } from '../materialReadiness/materialFormat';

/** "121,314 pcs · 17,299 pairs": quantities in different units are never added together */
export function fmtOpenByUnit(rows: Pick<AgingLine, 'unit' | 'openQty'>[]): string {
  const totals = new Map<string, number>();
  for (const r of rows) {
    const unit = (r.unit || 'pcs').toLowerCase();
    totals.set(unit, (totals.get(unit) ?? 0) + r.openQty);
  }
  if (totals.size === 0) return '0 pcs';
  return [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([unit, qty]) => `${fmtQty(qty)} ${unit}`)
    .join(' · ');
}

export const vendorLabel = (code: string, name: string): string => (name ? `${code} · ${name}` : code);
