import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Eye, FileSpreadsheet, Mail, RefreshCw } from 'lucide-react';
import { ErpButton } from '../../ui/ErpButtons';
import type { ApprovePeek, MailPreview } from '../../../types/autoJobs';
import { ClawdMascot } from './ClawdMascot';
import { MailPreviewDialog } from './MailPreviewDialog';
import type { ClawdPose } from './clawdPoses';
import { fmtMoney, fmtStamp, fmtWhole } from './autoJobFormat';
import { runMoodLabel } from './mascotSpeech';

interface ApproveDateManualRunProps {
  /** Disables the send button (a round is running now, or the job is switched off) */
  disabled: boolean;
  /** Why the button is disabled; written next to it so nobody has to guess */
  disabledReason?: string;
  /** Number of recipients the mail goes to (shown in the confirmation) */
  recipientCount: number;
  /** Really sends the mail now; returns the job's result message */
  onRun: () => Promise<string>;
  /** Reads the orders the next mail would hold */
  onPeek: () => Promise<ApprovePeek>;
  /** Builds the mail as it would be sent now, without sending anything */
  onPreview: () => Promise<MailPreview>;
  /** Downloads the Excel file the next mail would carry (the orders above); returns the file name */
  onDownload: () => Promise<string>;
}

const MOOD_MS = 6000; // how long Clawd keeps the result pose after a run

const MOOD_POSE: Record<'idle' | 'working' | 'ok' | 'fail', { pose: ClawdPose; accent: string }> = {
  idle: { pose: 'waiting', accent: 'var(--color-text-tertiary)' },
  working: { pose: 'working', accent: 'var(--color-info-600)' },
  ok: { pose: 'happy', accent: 'var(--color-success-600)' },
  fail: { pose: 'failed', accent: 'var(--color-danger-600)' },
};

type PeekOrder = ApprovePeek['orders'][number];

interface CustomerGroup {
  code: string;
  count: number; // every order of the customer (BBT included, like the mail)
  counted: number; // orders left after the excluded prefixes (BBT)
  qty: number;
  qtyN: number;
  usd: number;
  usdN: number;
  eur: number;
  eurN: number;
  silverG: number;
}

const startsWithAny = (orderNo: string, prefixes: string[]): boolean => {
  const no = orderNo.toUpperCase();
  return prefixes.some(p => no.startsWith(p));
};

/**
 * Same rule as the mail (jobs/approveDateJob.js): largest Amount $ first, then customers with only EUR orders (largest EUR first), then
 * customers with nothing counted (all BBT); ties by customer code. Order counts every order; the other columns leave out the excluded prefixes.
 */
function groupByCustomer(orders: PeekOrder[], excluded: string[], qtyExcluded: string[]): CustomerGroup[] {
  const groups = new Map<string, CustomerGroup>();
  for (const o of orders) {
    let g = groups.get(o.customer);
    if (!g) { g = { code: o.customer, count: 0, counted: 0, qty: 0, qtyN: 0, usd: 0, usdN: 0, eur: 0, eurN: 0, silverG: 0 }; groups.set(o.customer, g); }
    g.count += 1;
    if (startsWithAny(o.orderNo, excluded)) continue;
    g.counted += 1;
    if (!startsWithAny(o.orderNo, qtyExcluded)) { g.qty += o.qty || 0; g.qtyN += 1; }
    if (o.currency === 'EUR') { g.eur += o.amountOrder || 0; g.eurN += 1; } else { g.usd += o.amountUsd || 0; g.usdN += 1; }
    g.silverG += o.silverG || 0;
  }
  const cents = (x: number) => Math.round(x * 100);
  const tier = (g: CustomerGroup) => (g.usdN ? 0 : g.eurN ? 1 : 2);
  return [...groups.values()].sort((a, b) => (
    tier(a) - tier(b)
    || (tier(a) === 0 ? cents(b.usd) - cents(a.usd) : tier(a) === 1 ? cents(b.eur) - cents(a.eur) : 0)
    || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)
  ));
}

/** One cell of the table: the number, and the currency sign for the two Amount columns. null = blank (nothing to show, no dash) */
type Cell = { value: string; sign?: string } | null;

/** Order, Quantity, Amount $, Amount €, Silver Weight (g). Dollars and euros are never mixed or converted. */
function customerCells(g: CustomerGroup): Cell[] {
  return [
    { value: fmtWhole(g.count) },
    g.qtyN ? { value: fmtWhole(g.qty) } : null,
    g.usdN ? { value: fmtMoney(g.usd), sign: '$' } : null,
    g.eurN ? { value: fmtMoney(g.eur), sign: '€' } : null,
    g.counted ? { value: fmtMoney(g.silverG) } : null,
  ];
}

type Summary = NonNullable<ApprovePeek['summary']>;

/** The Total row: € always shows, 0.00 when there is no EUR order; dashes while the first read is running, so the table keeps its footprint */
const totalCells = (s: Summary | null): Cell[] => (s ? [
  { value: fmtWhole(s.orders) },
  { value: fmtWhole(s.qty) },
  { value: fmtMoney(s.usd), sign: '$' },
  { value: fmtMoney(s.eur), sign: '€' },
  { value: fmtMoney(s.silverG ?? 0) },
] : [{ value: '—' }, { value: '—' }, { value: '—', sign: '$' }, { value: '—', sign: '€' }, { value: '—' }]);

// Same columns as the mail: customer, Order and Quantity narrow and centered, then the three wider columns
const COLUMNS: { label: string; width: number; center: boolean }[] = [
  { label: '', width: 90, center: false },
  { label: 'Order', width: 70, center: true },
  { label: 'Quantity', width: 100, center: true },
  { label: 'Amount $', width: 150, center: false },
  { label: 'Amount €', width: 150, center: false },
  { label: 'Silver Weight (g)', width: 150, center: false },
];

function ValueCell({ cell, center, big }: { cell: Cell; center: boolean; big: boolean }) {
  const size = big ? 'text-[length:var(--erp-text-kpi)]' : 'text-[length:var(--erp-text-body)]';
  const number = <span className={`font-bold tabular-nums text-[var(--color-info-600)] ${size}`}>{cell?.value}</span>;
  return (
    <td className={`border-l border-[var(--color-border-light)] px-3 ${big ? 'py-2' : 'py-1.5'} ${center ? 'text-center' : 'text-right'}`}>
      {cell && (cell.sign
        ? <div className="flex items-baseline justify-between"><span className="text-[var(--color-text-primary)]">{cell.sign}</span>{number}</div>
        : number)}
    </td>
  );
}

/**
 * Approve Date job: send the mail by hand at any time of day. It holds the orders Sales has approved that no mail has carried yet, the same
 * orders the next scheduled round would take; a manual send marks them as mailed, so that round does not repeat them. Read only on the database
 * (the mailed orders are remembered in a file on the backend machine).
 */
export function ApproveDateManualRun({ disabled, disabledReason, recipientCount, onRun, onPeek, onPreview, onDownload }: ApproveDateManualRunProps) {
  const [peek, setPeek] = useState<ApprovePeek | null>(null);
  const [peekError, setPeekError] = useState<string | null>(null);
  const [peeking, setPeeking] = useState(true);
  const [pending, setPending] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [moodOn, setMoodOn] = useState(false);
  const [preview, setPreview] = useState<MailPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const moodTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const focusBack = useRef(false);
  const confirmId = useId();

  useEffect(() => () => { if (moodTimer.current) clearTimeout(moodTimer.current); }, []);

  // The parent passes a new onPeek on every render (the page clock ticks each second), so keep it in a ref:
  // the orders are read once when the panel opens and again only when "Check orders" is pressed.
  const onPeekRef = useRef(onPeek);
  useEffect(() => { onPeekRef.current = onPeek; });

  const loadPeek = useCallback(async () => {
    setPeeking(true);
    try {
      setPeek(await onPeekRef.current());
      setPeekError(null);
    } catch (err) {
      setPeekError(err instanceof Error ? err.message : 'Could not read the orders');
    } finally {
      setPeeking(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(loadPeek); // start after the effect body, so state is set outside it
  }, [loadPeek]);

  // Keyboard focus follows the question: into it when it opens, back to the send button when it closes
  useEffect(() => {
    if (pending) {
      confirmRef.current?.focus();
    } else if (focusBack.current) {
      actionsRef.current?.querySelector<HTMLButtonElement>('[data-action="send"]')?.focus();
      focusBack.current = false;
    }
  }, [pending]);

  const closeQuestion = () => {
    focusBack.current = true;
    setPending(false);
  };

  const run = async () => {
    setRunning(true);
    setResult(null);
    setMoodOn(false);
    if (moodTimer.current) clearTimeout(moodTimer.current);
    try {
      setResult({ ok: true, text: await onRun() });
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error ? err.message : 'Run failed' });
    } finally {
      setRunning(false);
      closeQuestion();
      setMoodOn(true);
      moodTimer.current = setTimeout(() => setMoodOn(false), MOOD_MS);
      void loadPeek();
    }
  };

  const openPreview = async () => {
    setPreviewing(true);
    setResult(null);
    try {
      setPreview(await onPreview());
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error ? err.message : 'Preview failed' });
    } finally {
      setPreviewing(false);
    }
  };

  const download = async () => {
    setDownloading(true);
    setResult(null);
    try {
      setResult({ ok: true, text: `Downloaded ${await onDownload()}` });
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error ? err.message : 'Download failed' });
    } finally {
      setDownloading(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && pending && !running) closeQuestion();
  };

  const mood = running ? 'working' : moodOn && result ? (result.ok ? 'ok' : 'fail') : 'idle';
  const dim = peeking ? 'opacity-50' : ''; // only the numbers and the table dim while reading, never the buttons or the result
  const summary = peek?.summary ?? null;
  const empty = !!peek && !peek.error && peek.orders.length === 0;
  const excludedPrefixes = summary?.excludedPrefixes ?? [];
  const qtyExcludedPrefixes = summary?.qtyExcludedPrefixes ?? [];
  const customers = peek ? groupByCustomer(peek.orders, excludedPrefixes, qtyExcludedPrefixes) : [];
  const whyOff = disabled ? disabledReason : running ? 'A run is working now.' : peeking ? 'Reading the orders…' : empty ? 'No new orders, so no mail is sent.' : '';
  const addresses = `${recipientCount} address${recipientCount === 1 ? '' : 'es'}`;

  return (
    <div className="flex flex-col gap-2" onKeyDown={onKeyDown}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <ClawdMascot pose={MOOD_POSE[mood].pose} size={3} accent={MOOD_POSE[mood].accent} />
          <h3 className="m-0 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]" title="Works at any time of day: takes the orders Sales approved that no mail has carried yet. A manual send marks them as mailed, so the next scheduled round does not repeat them.">Run now</h3>
          <span className="text-[length:var(--erp-text-body)] text-[var(--color-text-tertiary)]">{runMoodLabel(mood)}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!peekError && peek && !peek.error && (
            <span className={`mr-2 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)] ${dim}`}>Orders approved since <strong className="text-[var(--color-text-primary)]">{fmtStamp(peek.since).trim()}</strong></span>
          )}
          <ErpButton variant="ghost" size="sm" icon={<Eye size={14} aria-hidden="true" />} loading={previewing} disabled={running} onClick={() => void openPreview()}>
            Preview mail
          </ErpButton>
          <ErpButton
            variant="ghost"
            size="sm"
            icon={<FileSpreadsheet size={14} aria-hidden="true" />}
            loading={downloading}
            disabled={running || peeking || empty || !!peek?.error}
            title={empty ? 'No new orders, so there is no file.' : 'Downloads the Excel file the next mail will carry (the orders below). Nothing is sent or saved.'}
            onClick={() => void download()}
          >
            Download Excel
          </ErpButton>
          <ErpButton variant="ghost" size="sm" icon={<RefreshCw size={14} aria-hidden="true" />} disabled={peeking || running} onClick={() => void loadPeek()}>
            Check orders
          </ErpButton>
          <span ref={actionsRef} title={whyOff || undefined}>
            <ErpButton
              data-action="send"
              variant="secondary"
              className="erp-btn--risk-low"
              title={whyOff || 'Sends the real mail. Its orders are marked as mailed (nothing is written to the database).'}
              size="sm"
              icon={<Mail size={14} aria-hidden="true" />}
              disabled={disabled || running || peeking || empty || !!peek?.error || pending}
              onClick={() => { setResult(null); setPending(true); }}
            >
              Send mail now
            </ErpButton>
          </span>
        </div>
      </div>

      {(peekError || peek?.error) && (
        <p role="alert" className="m-0 text-[length:var(--erp-text-body)]" style={{ color: 'var(--color-danger-600)' }}>{peekError ?? peek?.error}</p>
      )}

      <div className={`overflow-auto ${dim}`} style={{ minHeight: 80, maxHeight: 'clamp(112px, calc(100dvh - 520px), 260px)' }} aria-busy={peeking}>
        {!empty && !peek?.error && (
          <table className="table-fixed border-collapse border border-[var(--color-border-light)]" style={{ width: COLUMNS.reduce((sum, c) => sum + c.width, 0) }}>
            <colgroup>{COLUMNS.map((c, i) => <col key={i} style={{ width: c.width }} />)}</colgroup>
            <thead>
              <tr className="sticky top-0 bg-[var(--color-table-header)]">
                {COLUMNS.map((c, i) => (
                  <th key={i} scope="col" className={`border-b border-[var(--color-border-light)] px-3 py-1.5 text-[length:var(--erp-text-body)] font-bold text-[var(--color-text-secondary)] ${i > 0 ? 'border-l' : ''} ${c.center ? 'text-center' : i === 0 ? 'text-left' : 'text-right'}`}>{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="bg-[var(--color-table-footer)]">
                <th scope="row" className="border-b border-[var(--color-border-light)] px-3 py-2 text-left text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]">Total</th>
                {totalCells(summary).map((cell, i) => <ValueCell key={i} cell={cell} center={COLUMNS[i + 1].center} big />)}
              </tr>
              {customers.map(g => (
                <tr key={g.code} className="border-b border-[var(--color-border-light)]">
                  <th scope="row" className="px-3 py-1.5 text-left text-[length:var(--erp-text-body)] font-bold text-[var(--color-text-primary)]">{g.code}</th>
                  {customerCells(g).map((cell, i) => <ValueCell key={i} cell={cell} center={COLUMNS[i + 1].center} big={false} />)}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {empty && (
          <p className="m-0 px-3 py-2 text-[length:var(--erp-text-body)] text-[var(--color-text-tertiary)]">No new orders approved by Sales yet</p>
        )}
        {peek && !peek.error && peek.alreadyMailed > 0 && (
          <p className="m-0 px-3 py-1 text-[length:var(--erp-text-dense)] text-[var(--color-text-secondary)]">
            {fmtWhole(peek.alreadyMailed)} order{peek.alreadyMailed === 1 ? '' : 's'} approved since {fmtStamp(peek.since).trim()} {peek.alreadyMailed === 1 ? 'was' : 'were'} already mailed and {peek.alreadyMailed === 1 ? 'is' : 'are'} not listed.
          </p>
        )}
        {peek && !peek.error && peek.skippedApprovers > 0 && (
          <p className="m-0 px-3 py-1 text-[length:var(--erp-text-dense)] text-[var(--color-text-secondary)]">
            {fmtWhole(peek.skippedApprovers)} order{peek.skippedApprovers === 1 ? '' : 's'} approved in one click by Sales Assistant or ADMINISTRATOR {peek.skippedApprovers === 1 ? 'is' : 'are'} left out, like the legacy mail.
          </p>
        )}
        {summary && summary.leftOutOfTotals > 0 && (
          <p className="m-0 px-3 py-1 text-[length:var(--erp-text-dense)] text-[var(--color-text-secondary)]">
            Quantity, silver weight and amounts leave out {summary.leftOutOfTotals} order{summary.leftOutOfTotals === 1 ? '' : 's'} ({excludedPrefixes.join(', ')}). Total Order counts every order.
          </p>
        )}
        {summary && !!summary.leftOutOfQty && (
          <p className="m-0 px-3 py-1 text-[length:var(--erp-text-dense)] text-[var(--color-text-secondary)]">
            Quantity leaves out {summary.leftOutOfQty} order{summary.leftOutOfQty === 1 ? '' : 's'} ({qtyExcludedPrefixes.join(', ')}).
          </p>
        )}
      </div>

      {/* Only drawn when there is something to say: the question before a send, the answer after it, or why sending is off */}
      {(pending || result || disabled) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {pending && (
            <div ref={confirmRef} tabIndex={-1} role="group" aria-label="Confirm" aria-describedby={confirmId} className="flex flex-wrap items-center gap-x-3 gap-y-1 outline-none">
              <span id={confirmId} className="text-[length:var(--erp-text-body)] text-[var(--color-text-primary)]">
                Send the real mail to {addresses} with the {summary ? fmtWhole(summary.orders) : ''} orders above. They are marked as mailed, so the next round will not repeat them.
              </span>
              <ErpButton variant="primary" size="sm" loading={running} onClick={() => void run()}>Send mail now</ErpButton>
              <ErpButton variant="ghost" size="sm" disabled={running} onClick={closeQuestion}>Cancel</ErpButton>
            </div>
          )}
          {!pending && disabled && whyOff && <span className="text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">{whyOff}</span>}
          <span role="status" aria-live="polite" className="text-[length:var(--erp-text-body)] font-semibold" style={{ color: result?.ok ? 'var(--color-success-600)' : 'var(--color-danger-600)' }}>
            {result?.text}
          </span>
        </div>
      )}
      {preview && <MailPreviewDialog preview={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
