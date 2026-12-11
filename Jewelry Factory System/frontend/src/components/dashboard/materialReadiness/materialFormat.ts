import { ALL_GROUPS, getCustomerGroupId } from '../../../config/customerGroups';
import type { MaterialBaselineReason, MaterialFilterBasis, MaterialLine, MaterialLinePart, MaterialPart } from '../../../types/materialForecast';
import { PK_ORDER_PREFIXES } from '../../../config/materialBuckets';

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

/**
 * A short part that is not covered and has a PO whose date has already passed. Overdue POs cover nothing
 * (decided 2026-12-08); they are shown so the purchase can be chased.
 */
export function waitsOnOverduePo(p: MaterialLinePart): boolean {
  return p.shortage > 0 && !p.unverified && !p.incomingCovered && p.overduePoQty > 0;
}

/** Overdue and not started or finished: the lines counted in the "past factory due" sentence and table filter */
export function isOpenOverdue(line: Pick<MaterialLine, 'overdue' | 'bucket'>): boolean {
  return line.overdue && line.bucket !== 'done';
}

/** Identity of a part: finding and packaging codes could overlap, so the kind is part of the key */
export const partKey = (p: { kind: string; code: string }): string => `${p.kind}:${p.code}`;

/** Toolbar chip (filter on/off, clear) shared by the Table and Parts views */
export const CHIP_CLASS = 'h-8 px-3 rounded-md border border-[var(--color-border-default)] bg-[var(--color-ui-surface)] text-[var(--color-text-primary)] text-[length:var(--erp-text-control)] font-bold cursor-pointer';

/** Status of a part across all open orders (the Parts view); the same wording as one line's part status in the drawer */
export function baselineWhy(reason: MaterialBaselineReason): string {
  if (reason === 'issuedNoReceipt') return 'Issued but never received in FD';
  if (reason === 'noRecord') return 'No stock record for this packaging';
  if (reason === 'noPo') return 'No purchase order was found for this label on this order';
  return 'Stock figure is negative';
}

export function partListStatus(p: MaterialPart): { text: string; title?: string; tone: 'bad' | 'warn' | 'ok' } {
  if (p.viaPo) {
    // Labels are decided per order by their own PO, never by stock
    if (p.shortage > 0) {
      return p.incomingOverdue > 0
        ? { text: 'Waiting · PO overdue', title: 'Some label POs are past their date with no arrival recorded: they are not counted as arriving', tone: 'bad' }
        : { text: 'Waiting · PO open', title: 'Label POs are open; see the PO column for the date', tone: 'warn' };
    }
    if (p.noPoLines > 0) return { text: 'Not verified', title: `${p.noPoLines} order lines have no PO for this label`, tone: 'warn' };
    if (p.inHouseLines > 0) return { text: 'Made in-house', title: 'The factory makes this label itself, so no purchase order is expected', tone: 'ok' };
    return { text: 'OK', title: 'Every label PO has arrived', tone: 'ok' };
  }
  if (p.noBaseline) {
    return { text: 'Not verified', title: baselineWhy(p.baselineReason), tone: 'warn' };
  }
  if (p.shortage > 0) {
    if (p.incomingUsed >= p.shortage - 0.0001) return { text: 'Short · PO covers', title: 'Open POs cover the shortage; see the PO column for the date', tone: 'warn' };
    if (p.incomingUsed > 0) return { text: 'Short · PO too small', tone: 'bad' };
    if (p.incomingOverdue > 0) return { text: 'Short · PO overdue', title: 'Only overdue POs: they are not counted as arriving', tone: 'bad' };
    return { text: 'Short · no PO', tone: 'bad' };
  }
  return { text: 'OK', tone: 'ok' };
}

/**
 * What PK says about a line's packaging (only meaningful when packaging is read):
 * - recorded: PK has need rows for the line
 * - missing: a customer order (BBC) with no rows. A data gap: ask the packing department. Never shown as "ready".
 * - notUsed: another order type with no rows. PK is not used for these types, so nothing is expected.
 * - done: the line has started or finished, so packaging no longer matters
 */
export type PackagingRecordStatus = 'recorded' | 'missing' | 'notUsed' | 'done';

export function packagingRecordStatus(line: Pick<MaterialLine, 'hasPackaging' | 'bucket' | 'ordNo'>): PackagingRecordStatus {
  if (line.bucket === 'done') return 'done';
  if (line.hasPackaging) return 'recorded';
  return PK_ORDER_PREFIXES.includes(line.ordNo.slice(0, 3)) ? 'missing' : 'notUsed';
}

export const NO_PACKAGING_RECORD_HINT = 'PK has no packaging need for this customer order line yet. Packaging is not checked: ask the packing department whether it has been keyed.';
export const NOT_IN_PK_HINT = 'PK does not hold packaging need for this order type (only customer orders, BBC), so packaging is not checked.';

/** A customer-order line whose packaging need is missing in PK: the one to chase */
export function lacksPackagingRecord(line: Pick<MaterialLine, 'hasPackaging' | 'bucket' | 'ordNo'>): boolean {
  return packagingRecordStatus(line) === 'missing';
}

/** A line of an order type PK is not used for: packaging is not expected to be recorded */
export function packagingNotInPk(line: Pick<MaterialLine, 'hasPackaging' | 'bucket' | 'ordNo'>): boolean {
  return packagingRecordStatus(line) === 'notUsed';
}

/** Customer group of a customer code, as used on every page ("N008 Group", "General") */
export function customerGroupLabel(custCode: string): string {
  const id = getCustomerGroupId(custCode);
  return ALL_GROUPS.find(g => g.id === id)?.label ?? id;
}

/** Name of the due date the page is using: "Factory due" or "Customer due" */
export function dueLabel(basis: MaterialFilterBasis): string {
  return basis === 'customer' ? 'Customer due' : 'Factory due';
}

export interface DueMargin {
  kind: 'late' | 'spare' | 'noPo' | 'poOverdue';
  /** Whole days: how late the parts arrive after the factory due date, or how many days to spare. 0 when no date is known. */
  days: number;
  text: string;
  tone: 'bad' | 'warn' | 'ok';
}

/**
 * Parts arrival vs factory due date. Only for lines still waiting for parts (material ready after today):
 * a line that is ready today shows the plain "days left" instead. No standard production days are used (decided 2026-12-08).
 */
export function dueMargin(line: MaterialLine, today: string): DueMargin | null {
  if (line.bucket === 'done' || !line.hasRecipe || !line.due) return null;
  // Still short with no usable arrival date: either the missing parts have no PO that covers them,
  // or the only PO left has already passed its date (overdue POs cover nothing).
  if (line.readyDate == null) {
    return line.parts.some(waitsOnOverduePo)
      ? { kind: 'poOverdue', days: 0, text: 'PO overdue, arrival unknown', tone: 'bad' }
      : { kind: 'noPo', days: 0, text: 'No PO for missing parts', tone: 'warn' };
  }
  if (line.readyDate <= today) return null;
  if (line.readyDate > line.due) {
    const days = diffDays(line.readyDate, line.due);
    return { kind: 'late', days, text: `Parts ${days} d after due`, tone: 'bad' };
  }
  const days = diffDays(line.due, line.readyDate);
  return { kind: 'spare', days, text: `Parts in ${days} d before due`, tone: 'ok' };
}

/** Short status of a line (no part codes: those are in the drawer) */
export function lineMessage(line: MaterialLine): { text: string; tone: 'bad' | 'warn' | 'ok' | 'muted' } {
  if (!line.hasRecipe) return { text: 'No recipe', tone: 'muted' };
  const short = firstShortPart(line);
  if (short) {
    const parts = line.shortParts > 1 ? ` · ${line.shortParts} parts` : '';
    if (waitsOnOverduePo(short)) return { text: `Short · PO overdue${parts}`, tone: 'bad' };
    if (short.incomingQty > 0 && short.eta) return { text: `Short · PO ${fmtDateShort(short.eta)}${parts}`, tone: 'warn' };
    return { text: `Short · no PO${parts}`, tone: 'bad' };
  }
  if (line.unverifiedParts > 0) return { text: 'Some parts not verified', tone: 'warn' };
  return { text: 'In stock', tone: 'ok' };
}

export function lineKey(line: Pick<MaterialLine, 'ordNo' | 'ordLineNo'>): string {
  return `${line.ordNo}|${line.ordLineNo}`;
}
