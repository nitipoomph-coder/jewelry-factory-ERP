import type { AutoJobTodayStatus, HistoryStatus, RecipientField, RecipientResult } from '../../../types/autoJobs';

const TIME_FORMAT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const DATE_TIME_FORMAT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

/** HH:MM:SS in Thailand time */
export const fmtThaiTime = (iso: string | number): string => TIME_FORMAT.format(new Date(iso));

/** "16 Dec, 08:00" in Thailand time */
export const fmtThaiDateTime = (iso: string | number): string => DATE_TIME_FORMAT.format(new Date(iso));

/** HH:MM:SS countdown (never negative) */
export function fmtCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h, m, s].map(n => String(n).padStart(2, '0')).join(':');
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
};

export const HISTORY_STATUS_META: Record<HistoryStatus, StatusMeta> = {
  ok: TODAY_STATUS_META.ok,
  skipped: TODAY_STATUS_META.skipped,
  retrying: { label: 'Attempt failed', color: 'var(--color-warning-600)' },
  gave_up: TODAY_STATUS_META.gave_up,
};

export const FIELD_LABEL: Record<RecipientField, string> = { to: 'To', cc: 'CC', bcc: 'BCC' };

export const RESULT_META: Record<RecipientResult, StatusMeta> = {
  accepted: { label: 'Accepted by mail server', color: 'var(--color-success-600)' },
  rejected: { label: 'Rejected by mail server', color: 'var(--color-danger-600)' },
  not_sent: { label: 'Not sent', color: 'var(--color-text-tertiary)' },
};
