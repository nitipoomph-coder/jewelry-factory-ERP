/**
 * Age buckets of the Subcontract Aging Report (days since the send date).
 * Colours are theme tokens. "Over 60 days" is muted: most of those lines are old partial receipts that were never closed.
 */
export interface AgingBucket {
  id: string;
  label: string;
  /** Inclusive lower bound in days */
  min: number;
  /** Inclusive upper bound; null = no limit */
  max: number | null;
  color: string;
}

export const AGING_BUCKETS: AgingBucket[] = [
  { id: 'd0-3', label: '0–3 days', min: 0, max: 3, color: 'var(--color-success-500)' },
  { id: 'd4-7', label: '4–7 days', min: 4, max: 7, color: 'var(--color-info-600)' },
  { id: 'd8-14', label: '8–14 days', min: 8, max: 14, color: 'var(--color-warning-600)' },
  { id: 'd15-60', label: '15–60 days', min: 15, max: 60, color: 'var(--color-danger-600)' },
  { id: 'd61', label: 'Over 60 days', min: 61, max: null, color: 'var(--color-text-tertiary)' },
];

export function agingBucketOf(ageDays: number): AgingBucket {
  return AGING_BUCKETS.find(b => ageDays >= b.min && (b.max === null || ageDays <= b.max)) ?? AGING_BUCKETS[AGING_BUCKETS.length - 1];
}

/** Months of send history the page can load */
export const AGING_MONTH_OPTIONS = [6, 12, 24] as const;
export const AGING_DEFAULT_MONTHS = 24;
