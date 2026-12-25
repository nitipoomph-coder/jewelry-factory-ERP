import type { AutoJobTodayStatus, HistoryStatus, RecipientField } from '../../../types/autoJobs';

const TIME_FORMAT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const DATE_TIME_FORMAT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const DAY_FORMAT = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });

/** HH:MM:SS in Thailand time */
export const fmtThaiTime = (iso: string | number): string => TIME_FORMAT.format(new Date(iso));

/** "16 Dec, 08:00" in Thailand time */
export const fmtThaiDateTime = (iso: string | number): string => DATE_TIME_FORMAT.format(new Date(iso));

/** "16 Dec" from a Thai date such as 2026-12-16 */
export function fmtThaiDay(dateThai: string): string {
  const [y, m, d] = dateThai.split('-').map(Number);
  if (!y || !m || !d) return dateThai;
  return DAY_FORMAT.format(new Date(Date.UTC(y, m - 1, d)));
}

export interface StatusMeta {
  label: string;
  color: string;
}

export const TODAY_STATUS_META: Record<AutoJobTodayStatus, StatusMeta> = {
  waiting: { label: 'Waiting', color: 'var(--color-info-600)' },
  running: { label: 'Running', color: 'var(--color-info-600)' },
  retrying: { label: 'Retrying', color: 'var(--color-warning-600)' },
  ok: { label: 'Sent', color: 'var(--color-success-600)' },
  skipped: { label: 'Skipped', color: 'var(--color-text-tertiary)' },
  gave_up: { label: 'Failed', color: 'var(--color-danger-600)' },
  disabled: { label: 'Disabled', color: 'var(--color-text-tertiary)' },
  missed: { label: 'Not run', color: 'var(--color-warning-600)' },
  idle: { label: 'Not today', color: 'var(--color-text-tertiary)' },
};

export const HISTORY_STATUS_META: Record<HistoryStatus, StatusMeta> = {
  ok: TODAY_STATUS_META.ok,
  skipped: TODAY_STATUS_META.skipped,
  retrying: { label: 'Attempt failed', color: 'var(--color-warning-600)' },
  gave_up: TODAY_STATUS_META.gave_up,
};

export const FIELD_LABEL: Record<RecipientField, string> = { to: 'To', cc: 'CC', bcc: 'BCC' };

export const fmtMoney = (value: number): string => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtWhole = (value: number): string => value.toLocaleString('en-US', { maximumFractionDigits: 0 });
