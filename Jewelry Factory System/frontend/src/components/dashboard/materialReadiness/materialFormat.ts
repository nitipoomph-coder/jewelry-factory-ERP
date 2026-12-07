import type { MaterialLine, MaterialLinePart } from '../../../types/materialForecast';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Local calendar date as YYYY-MM-DD (not UTC: the factory runs in local time) */
export function localYmd(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return localYmd(new Date(y, m - 1, d + days));
}

/** Whole days from YYYY-MM-DD `b` to `a` (a - b), timezone safe */
export function diffDays(a: string, b: string): number {
  const [ya, ma, da] = a.split('-').map(Number);
  const [yb, mb, db] = b.split('-').map(Number);
  return Math.round((Date.UTC(ya, ma - 1, da) - Date.UTC(yb, mb - 1, db)) / 86400000);
}

/** 2027-01-05 → "5 Jan 2027" */
export function fmtDate(ymd: string | null | undefined): string {
  if (!ymd) return '—';
  const [y, m, d] = ymd.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** 2027-01-05 → "5 Jan" */
export function fmtDateShort(ymd: string | null | undefined): string {
  if (!ymd) return '—';
  const [, m, d] = ymd.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

export function fmtQty(n: number): string {
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

/** Pieces still to produce on a line (a partly finished line counts only what is left) */
export function remainingQty(line: Pick<MaterialLine, 'itemQty' | 'finishQty'>): number {
  return Math.max(line.itemQty - line.finishQty, 0);
}

export function daysLeftText(line: Pick<MaterialLine, 'daysLeft'>): string {
  if (line.daysLeft == null) return 'No due date';
  if (line.daysLeft < 0) return `${Math.abs(line.daysLeft)} d late`;
  if (line.daysLeft === 0) return 'Due today';
  return `${line.daysLeft} d left`;
}

export function firstShortPart(line: MaterialLine): MaterialLinePart | undefined {
  return line.parts.find(p => p.shortage > 0);
}

/** PO is overdue when its expected arrival is before today */
export function isPoOverdue(eta: string | null, today: string): boolean {
  return !!eta && eta < today;
}

/** Short status of a line (no part codes: those are in the drawer) */
export function lineMessage(line: MaterialLine, today: string): { text: string; tone: 'bad' | 'warn' | 'ok' | 'muted' } {
  if (!line.hasRecipe) return { text: 'No recipe', tone: 'muted' };
  const short = firstShortPart(line);
  if (short) {
    const parts = line.shortParts > 1 ? ` · ${line.shortParts} parts` : '';
    if (short.incomingQty > 0 && short.eta) {
      return isPoOverdue(short.eta, today)
        ? { text: `Short · PO overdue${parts}`, tone: 'bad' }
        : { text: `Short · PO ${fmtDateShort(short.eta)}${parts}`, tone: 'warn' };
    }
    return { text: `Short · no PO${parts}`, tone: 'bad' };
  }
  if (line.unverifiedParts > 0) return { text: 'Stock not verified', tone: 'warn' };
  return { text: 'In stock', tone: 'ok' };
}

export function lineKey(line: Pick<MaterialLine, 'ordNo' | 'ordLineNo'>): string {
  return `${line.ordNo}|${line.ordLineNo}`;
}
