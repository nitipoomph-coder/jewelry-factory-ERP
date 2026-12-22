import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Eye, Mail, RefreshCw } from 'lucide-react';
import { ErpButton } from '../../ui/ErpButtons';
import { ALL_GROUPS, getCustomerGroupId } from '../../../config/customerGroups';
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
}

const MOOD_MS = 6000; // how long Clawd keeps the result pose after a run

const MOOD_POSE: Record<'idle' | 'working' | 'ok' | 'fail', { pose: ClawdPose; accent: string }> = {
  idle: { pose: 'waiting', accent: 'var(--color-text-tertiary)' },
  working: { pose: 'working', accent: 'var(--color-info-600)' },
  ok: { pose: 'happy', accent: 'var(--color-success-600)' },
  fail: { pose: 'failed', accent: 'var(--color-danger-600)' },
};

const groupLabel = (customer: string): string => {
  const id = getCustomerGroupId(customer);
  return ALL_GROUPS.find(g => g.id === id)?.id ?? id;
};

type PeekOrder = ApprovePeek['orders'][number];

interface CustomerGroup {
  code: string;
  orders: PeekOrder[];
  count: number;
  qty: number;
  usd: number;
  eur: number;
  usdCount: number;
  eurCount: number;
  silverG: number;
}

const startsWithAny = (orderNo: string, prefixes: string[]): boolean => {
  const no = orderNo.toUpperCase();
  return prefixes.some(p => no.startsWith(p));
};

/** Same rule as the mail: customers in order of first appearance; an order left out of the totals stays listed but is not counted in its customer line */
function groupByCustomer(orders: PeekOrder[], excluded: string[], qtyExcluded: string[]): CustomerGroup[] {
  const groups = new Map<string, CustomerGroup>();
  for (const o of orders) {
    let g = groups.get(o.customer);
    if (!g) { g = { code: o.customer, orders: [], count: 0, qty: 0, usd: 0, eur: 0, usdCount: 0, eurCount: 0, silverG: 0 }; groups.set(o.customer, g); }
    g.orders.push(o);
    if (startsWithAny(o.orderNo, excluded)) continue;
    g.count += 1;
    if (!startsWithAny(o.orderNo, qtyExcluded)) g.qty += o.qty || 0;
    if (o.currency === 'EUR') { g.eur += o.amountOrder || 0; g.eurCount += 1; } else { g.usd += o.amountUsd || 0; g.usdCount += 1; }
    g.silverG += o.silverG || 0;
  }
  return [...groups.values()];
}

/**
 * Customer band, same fields and order as the mail: the sign or unit always comes after the number. Dollars and euros are never mixed or
 * converted; the € amount shows only for a customer with EUR orders, and a customer with EUR orders only does not show a 0.00 $.
 */
function bandFields(g: CustomerGroup): { label: string; text: string }[] {
  const fields = [
    { label: 'Total Order', text: `${fmtWhole(g.count)} Order` },
    { label: 'Total Quantity', text: `${fmtWhole(g.qty)} PCS` },
  ];
  if (!(g.eurCount > 0 && g.usdCount === 0)) fields.push({ label: 'Total Amount', text: `${fmtMoney(g.usd)} $` });
  if (g.eurCount > 0) fields.push({ label: 'Total Amount', text: `${fmtMoney(g.eur)} €` });
  fields.push({ label: 'Total Silver Weight', text: `${fmtMoney(g.silverG)} g` });
  return fields;
}

/** Every order shows its amount in its own currency, never converted */
const orderAmount = (o: PeekOrder): string => (o.currency === 'EUR' ? `${fmtMoney(o.amountOrder)} €` : `${fmtMoney(o.amountUsd)} $`);

type Summary = NonNullable<ApprovePeek['summary']>;
const SUMMARY_CELLS: { label: string; unit: string; value: (s: Summary) => string }[] = [
  { label: 'Total Order', unit: 'Order', value: s => fmtWhole(s.orders) },
  { label: 'Total Quantity', unit: 'PCS', value: s => fmtWhole(s.qty) },
  { label: 'Total Amount', unit: '$', value: s => fmtMoney(s.usd) },
  // Always shown, 0.00 when the window has no EUR order
  { label: 'Total Amount', unit: '€', value: s => fmtMoney(s.eur) },
  { label: 'Total Silver Weight', unit: 'g', value: s => fmtMoney(s.silverG ?? 0) },
];

/**
 * Approve Date job: send the mail by hand at any time of day. It holds the orders Sales has approved that no mail has carried yet, the same
 * orders the next scheduled round would take; a manual send marks them as mailed, so that round does not repeat them. Read only on the database
 * (the mailed orders are remembered in a file on the backend machine).
 */
export function ApproveDateManualRun({ disabled, disabledReason, recipientCount, onRun, onPeek, onPreview }: ApproveDateManualRunProps) {
  const [peek, setPeek] = useState<ApprovePeek | null>(null);
  const [peekError, setPeekError] = useState<string | null>(null);
  const [peeking, setPeeking] = useState(true);
  const [pending, setPending] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [moodOn, setMoodOn] = useState(false);
  const [preview, setPreview] = useState<MailPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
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

      <div className={`grid grid-cols-2 gap-y-1 border-y border-[var(--color-border-light)] py-1 sm:grid-cols-5 ${dim}`} aria-busy={peeking}>
        {SUMMARY_CELLS.map(cell => (
          <div key={`${cell.label}:${cell.unit}`} className="border-[var(--color-border-light)] px-3 py-1 sm:border-l sm:first:border-l-0">
            <div className="text-[length:var(--erp-text-control)] text-[var(--color-text-secondary)]">{cell.label}</div>
            <div className="whitespace-nowrap font-bold tabular-nums text-[var(--color-text-primary)]">
              <span className="text-[length:var(--erp-text-kpi)]">{summary ? cell.value(summary) : '—'}</span>{' '}
              <span className="text-[length:var(--erp-text-body)]">{cell.unit}</span>
            </div>
          </div>
        ))}
      </div>

      <div className={`overflow-auto ${dim}`} style={{ minHeight: 80, maxHeight: 'clamp(112px, calc(100dvh - 520px), 260px)' }} aria-busy={peeking}>
        {customers.map(g => (
          <section key={g.code} className="mb-2" aria-label={`Customer ${g.code}`}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-[var(--color-border-light)] bg-[var(--color-table-header)] px-3 py-1.5 text-[length:var(--erp-text-body)]">
              <strong className="text-[var(--color-text-primary)]">{g.code}</strong>
              {groupLabel(g.code) !== g.code && <span className="text-[var(--color-text-secondary)]">{groupLabel(g.code)}</span>}
              <span className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 tabular-nums">
                {bandFields(g).map(f => (
                  <span key={`${f.label}:${f.text.split(' ').pop()}`} className="whitespace-nowrap">
                    <span className="font-bold text-[var(--color-text-secondary)]">{f.label}</span>{' '}
                    <strong className="text-[var(--color-info-600)]">{f.text}</strong>
                  </span>
                ))}
              </span>
            </div>
            <ul className="m-0 grid list-none grid-cols-2 p-0 sm:grid-cols-4 xl:grid-cols-8">
              {g.orders.map((o, i) => (
                <li key={`${o.orderNo}:${i}`} className="border-b border-r border-[var(--color-border-light)] px-2 py-1.5 text-[length:var(--erp-text-body)]">
                  <div className="whitespace-nowrap tabular-nums text-[var(--color-text-primary)]">{o.orderNo}</div>
                  <div className="whitespace-nowrap tabular-nums text-[var(--color-text-secondary)]">{orderAmount(o)}</div>
                </li>
              ))}
            </ul>
          </section>
        ))}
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
