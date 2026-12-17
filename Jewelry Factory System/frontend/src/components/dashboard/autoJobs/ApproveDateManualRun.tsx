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
  /** Reads the orders of the open window */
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

/**
 * Approve Date job: send the mail by hand at any time of day. The window runs from the last round time until now, so it holds the orders
 * the next scheduled round would also take (the scheduled rounds are unchanged). Read only: the job never writes to the database.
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

  const loadPeek = useCallback(async () => {
    setPeeking(true);
    try {
      setPeek(await onPeek());
      setPeekError(null);
    } catch (err) {
      setPeekError(err instanceof Error ? err.message : 'Could not read the orders');
    } finally {
      setPeeking(false);
    }
  }, [onPeek]);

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
  const whyOff = disabled ? disabledReason : running ? 'A run is working now.' : peeking ? 'Reading the orders…' : empty ? 'No orders in this window, so no mail is sent.' : '';
  const addresses = `${recipientCount} address${recipientCount === 1 ? '' : 'es'}`;

  return (
    <div className="flex flex-col gap-2" onKeyDown={onKeyDown}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <ClawdMascot pose={MOOD_POSE[mood].pose} size={3} accent={MOOD_POSE[mood].accent} />
          <h3 className="m-0 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]" title="Works at any time of day: takes the orders approved since the last round time. The scheduled rounds are not changed.">Run now</h3>
          <span className="text-[length:var(--erp-text-body)] text-[var(--color-text-tertiary)]">{runMoodLabel(mood)}</span>
        </div>
        <div className="flex items-center gap-2">
          <ErpButton variant="ghost" size="sm" icon={<Eye size={14} aria-hidden="true" />} loading={previewing} disabled={running} onClick={() => void openPreview()}>
            Preview mail
          </ErpButton>
          <ErpButton variant="ghost" size="sm" icon={<RefreshCw size={14} aria-hidden="true" />} disabled={peeking || running} onClick={() => void loadPeek()}>
            Check orders
          </ErpButton>
        </div>
      </div>

      <p className={`m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)] ${dim}`} style={{ minHeight: 40 }} aria-busy={peeking}>
        {peekError && <span style={{ color: 'var(--color-danger-600)' }}>{peekError}</span>}
        {!peekError && peek?.error && <span style={{ color: 'var(--color-danger-600)' }}>{peek.error}</span>}
        {!peekError && peek && !peek.error && (
          <>
            <span>Window <strong className="text-[var(--color-text-primary)]">{fmtStamp(peek.window.from)} – {fmtStamp(peek.window.to)}</strong></span>
            <span>Orders <strong className="text-[var(--color-text-primary)]">{summary ? fmtWhole(summary.orders) : '—'}</strong></span>
            <span>Pieces <strong className="text-[var(--color-text-primary)]">{summary ? fmtWhole(summary.qty) : '—'}</strong></span>
            <span>Amount <strong className="text-[var(--color-text-primary)]">{summary ? `$${fmtMoney(summary.usd)}` : '—'}</strong></span>
            {summary && summary.eur > 0 && <span>Amount <strong className="text-[var(--color-text-primary)]">€{fmtMoney(summary.eur)}</strong></span>}
            {summary && summary.silverG != null && <span>Silver <strong className="text-[var(--color-text-primary)]">{fmtMoney(summary.silverG)} g</strong></span>}
            {summary && summary.leftOutOfTotals > 0 && (
              <span className="text-[var(--color-text-tertiary)]">Pieces and amounts leave out {summary.leftOutOfTotals} order{summary.leftOutOfTotals === 1 ? '' : 's'} ({summary.excludedPrefixes.join(', ')})</span>
            )}
          </>
        )}
      </p>

      <div className={`overflow-auto ${dim}`} style={{ minHeight: 112, maxHeight: 220 }} aria-busy={peeking}>
        <table className="w-full border-collapse text-[length:var(--erp-text-body)]" style={{ minWidth: 520 }}>
          <caption className="sr-only">Orders approved in the open window</caption>
          <thead>
            <tr className="bg-[var(--color-table-header)] text-left text-[length:var(--erp-text-control)] text-[var(--color-text-primary)]">
              <th scope="col" className="px-3 py-2 font-bold sticky top-0 z-[1] bg-[var(--color-table-header)]">Order No</th>
              <th scope="col" className="px-3 py-2 font-bold sticky top-0 z-[1] bg-[var(--color-table-header)]">Customer</th>
              <th scope="col" className="px-3 py-2 font-bold sticky top-0 z-[1] bg-[var(--color-table-header)]">Group</th>
              <th scope="col" className="px-3 py-2 font-bold sticky top-0 z-[1] bg-[var(--color-table-header)] text-right">Total Amt ( $ )</th>
              <th scope="col" className="px-3 py-2 font-bold sticky top-0 z-[1] bg-[var(--color-table-header)] text-right">Pcs</th>
            </tr>
          </thead>
          <tbody>
            {peek?.orders.map((o, i) => (
              <tr key={`${o.orderNo}:${i}`} className={`border-b border-[var(--color-border-light)] ${i % 2 ? 'bg-[var(--color-table-row-alt)]' : ''}`}>
                <td className="px-3 py-2 tabular-nums">{o.orderNo}</td>
                <td className="px-3 py-2">{o.customer}</td>
                <td className="px-3 py-2 text-[var(--color-text-secondary)]">{groupLabel(o.customer)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtMoney(o.amountUsd)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtWhole(o.qty)}</td>
              </tr>
            ))}
            {empty && (
              <tr><td colSpan={5} className="px-3 py-2 text-[var(--color-text-tertiary)]">No approved orders in this window yet</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Two lines are reserved, so opening the question never moves the page */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1" style={{ minHeight: 48 }}>
        {!pending && (
          <div ref={actionsRef} className="flex flex-wrap items-center gap-3">
            <ErpButton
              data-action="send"
              variant="secondary"
              size="sm"
              icon={<Mail size={14} aria-hidden="true" />}
              disabled={disabled || running || peeking || empty || !!peek?.error}
              onClick={() => { setResult(null); setPending(true); }}
            >
              Send mail now
            </ErpButton>
            {whyOff && <span className="text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">{whyOff}</span>}
          </div>
        )}
        {pending && (
          <div ref={confirmRef} tabIndex={-1} role="group" aria-label="Confirm" aria-describedby={confirmId} className="flex flex-wrap items-center gap-x-3 gap-y-1 outline-none">
            <span id={confirmId} className="text-[length:var(--erp-text-body)] text-[var(--color-text-primary)]">
              Send the real mail to {addresses} with the {summary ? fmtWhole(summary.orders) : ''} orders above. Nothing is saved.
            </span>
            <ErpButton variant="primary" size="sm" loading={running} onClick={() => void run()}>Send mail now</ErpButton>
            <ErpButton variant="ghost" size="sm" disabled={running} onClick={closeQuestion}>Cancel</ErpButton>
          </div>
        )}
        <span role="status" aria-live="polite" className="text-[length:var(--erp-text-body)] font-semibold" style={{ color: result?.ok ? 'var(--color-success-600)' : 'var(--color-danger-600)' }}>
          {result?.text}
        </span>
      </div>
      {preview && <MailPreviewDialog preview={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
