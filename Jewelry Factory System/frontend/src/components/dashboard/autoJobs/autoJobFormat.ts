import type { AutoJobRoundView, AutoJobTodayStatus, HistoryStatus, RecipientField, RecipientResult } from '../../../types/autoJobs';

const TIME_FORMAT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const DATE_TIME_FORMAT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

const DATE_TIME_SECONDS_FORMAT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const DAY_FORMAT = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short' });

/** HH:MM:SS in Thailand time */
export const fmtThaiTime = (iso: string | number): string => TIME_FORMAT.format(new Date(iso));

/** "16 Dec, 08:00" in Thailand time */
export const fmtThaiDateTime = (iso: string | number): string => DATE_TIME_FORMAT.format(new Date(iso));

/** "16 Dec, 08:00:12" in Thailand time (history rows) */
export const fmtThaiDateTimeSeconds = (iso: string | number): string => DATE_TIME_SECONDS_FORMAT.format(new Date(iso));

/** "16 Dec" from a Thai date such as 2026-12-16 (same look as the date part of the time column) */
export function fmtThaiDay(dateThai: string): string {
  const [y, m, d] = dateThai.split('-').map(Number);
  if (!y || !m || !d) return dateThai;
  return DAY_FORMAT.format(new Date(Date.UTC(y, m - 1, d)));
}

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
  idle: { label: 'Not today', color: 'var(--color-text-tertiary)' },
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

/** "Morning" or "Evening" for a round time (before 16:00 = morning) */
export const roundName = (time: string): string => (Number(time.slice(0, 2)) < 16 ? 'Morning' : 'Evening');

/** The round that matters now (same rule as the backend): one that is working, else retrying, else the next waiting one, else the last of the day */
export function focusRound(rounds: AutoJobRoundView[]): AutoJobRoundView | undefined {
  return rounds.find(r => r.status === 'running')
    ?? rounds.find(r => r.status === 'retrying')
    ?? rounds.find(r => r.status === 'waiting')
    ?? rounds[rounds.length - 1];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "17 Dec 12:00" from a Thai stamp 'YYYY-MM-DD HH:MM:SS' (window ends) */
export function fmtStamp(stamp: string): string {
  const [date, time = ''] = stamp.split(' ');
  const [, m, d] = date.split('-').map(Number);
  return `${d} ${MONTHS[m - 1] ?? ''} ${time.slice(0, 5)}`;
}

export const fmtMoney = (value: number): string => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtWhole = (value: number): string => value.toLocaleString('en-US', { maximumFractionDigits: 0 });
