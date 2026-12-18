// Orders the Sales Summary and Customer Report Matrix can leave out, by the value of the order's PO.
// Default is nothing left out (the same numbers as the legacy system). The ids are sent as
// excludePo=blank,top,... and must match PO_EXCLUSIONS in backend/utils/dateFilters.js.

export type PoExclusionId = 'blank' | 'top' | 'test' | 'stock';

export interface PoExclusionOption {
  id: PoExclusionId;
  label: string;
  hint: string;
}

export const PO_EXCLUSION_OPTIONS: PoExclusionOption[] = [
  { id: 'blank', label: 'Blank PO', hint: 'PO is empty' },
  { id: 'top', label: 'TOP', hint: 'PO is TOP' },
  { id: 'test', label: 'Test', hint: 'PO is Test or Testing' },
  { id: 'stock', label: 'Stock', hint: 'PO is Stock' },
];

const PO_EXCLUSION_IDS = PO_EXCLUSION_OPTIONS.map(option => option.id);

// URL value → ids in the fixed option order; unknown ids are dropped
export function parsePoExclusions(value: string | null): PoExclusionId[] {
  const wanted = new Set(String(value || '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean));
  return PO_EXCLUSION_IDS.filter(id => wanted.has(id));
}
