import { useCallback, useEffect, useRef, useState } from 'react';
import { Database, Mail, RefreshCw } from 'lucide-react';
import { ErpButton } from '../../ui/ErpButtons';
import type { AutoJobRunAction, SilverPeek } from '../../../types/autoJobs';
import { ClawdMascot } from './ClawdMascot';
import type { ClawdPose } from './clawdPoses';
import { runMoodLabel } from './mascotSpeech';

interface SilverRateManualRunProps {
  /** Disables the buttons (the job is running now, or is switched off) */
  disabled: boolean;
  /** Number of recipients the mail goes to (shown in the confirmation) */
  recipientCount: number;
  /** Really sends and/or saves now; returns the job's result message */
  onRun: (action: AutoJobRunAction) => Promise<string>;
  /** Reads the current Kitco bar and today's database rows */
  onPeek: () => Promise<SilverPeek>;
}

const ACTIONS: { action: AutoJobRunAction; label: string }[] = [
  { action: 'mail', label: 'Send mail' },
  { action: 'save', label: 'Save to database' },
  { action: 'both', label: 'Save and send mail' },
];

const MOOD_MS = 6000; // how long Clawd keeps the result pose after a run

const MOOD_POSE: Record<'idle' | 'working' | 'ok' | 'fail', { pose: ClawdPose; accent: string }> = {
  idle: { pose: 'waiting', accent: 'var(--color-text-tertiary)' },
  working: { pose: 'working', accent: 'var(--color-info-600)' },
  ok: { pose: 'happy', accent: 'var(--color-success-600)' },
  fail: { pose: 'failed', accent: 'var(--color-danger-600)' },
};

const price = (n: number) => n.toFixed(2);
const signed = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(2)}`;

function confirmText(action: AutoJobRunAction, kitcoOpen: number | null, recipientCount: number): string {
  const at = kitcoOpen == null ? 'the latest Kitco price' : `the latest Kitco price (${price(kitcoOpen)})`;
  if (action === 'mail') return `Send the real mail now to ${recipientCount} address(es) with ${at}? Nothing is saved to the database.`;
  if (action === 'save') return `Save a row to the database now with ${at}? This adds a row to Info_UpMatCurr even if today already has one, and moves the Mat_CllRange mark to the new rate. No mail is sent.`;
  return `Save a row to the database (even if today already has one) and send the real mail to ${recipientCount} address(es) now, with ${at}?`;
}

/**
 * Silver rate job: run it by hand at any time of day. Uses the latest Kitco price and the current Thai time
 * (the scheduled 08:00 run is unchanged). Shows the Kitco numbers and today's database rows so they can be compared by eye.
 */
export function SilverRateManualRun({ disabled, recipientCount, onRun, onPeek }: SilverRateManualRunProps) {
  const [peek, setPeek] = useState<SilverPeek | null>(null);
  const [peekError, setPeekError] = useState<string | null>(null);
  const [peeking, setPeeking] = useState(true);
  const [pending, setPending] = useState<AutoJobRunAction | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [moodOn, setMoodOn] = useState(false);
  const moodTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (moodTimer.current) clearTimeout(moodTimer.current); }, []);

  const loadPeek = useCallback(async () => {
    setPeeking(true);
    try {
      setPeek(await onPeek());
      setPeekError(null);
    } catch (err) {
      setPeekError(err instanceof Error ? err.message : 'Could not read the price');
    } finally {
      setPeeking(false);
    }
  }, [onPeek]);

  useEffect(() => {
    void Promise.resolve().then(loadPeek); // start after the effect body, so state is set outside it
  }, [loadPeek]);

  const run = async () => {
    if (!pending) return;
    setRunning(true);
    setResult(null);
    setMoodOn(false);
    if (moodTimer.current) clearTimeout(moodTimer.current);
    try {
      setResult({ ok: true, text: await onRun(pending) });
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error ? err.message : 'Run failed' });
    } finally {
      setRunning(false);
      setPending(null);
      setMoodOn(true);
      moodTimer.current = setTimeout(() => setMoodOn(false), MOOD_MS);
      void loadPeek();
    }
  };

  const kitco = peek?.kitco ?? null;
  const mood = running ? 'working' : moodOn && result ? (result.ok ? 'ok' : 'fail') : 'idle';

  return (
    <div className={`flex flex-col gap-2 ${peeking ? 'opacity-50' : ''}`} aria-busy={peeking}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <ClawdMascot pose={MOOD_POSE[mood].pose} size={3} accent={MOOD_POSE[mood].accent} />
          <h3 className="m-0 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]">Run now</h3>
          <span className="text-[length:var(--erp-text-body)] text-[var(--color-text-tertiary)]">{runMoodLabel(mood)}</span>
        </div>
        <ErpButton variant="ghost" size="sm" icon={<RefreshCw size={14} aria-hidden="true" />} disabled={peeking || running} onClick={() => void loadPeek()}>
          Check price
        </ErpButton>
      </div>
      <p className="m-0 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]">
        Works at any time of day: uses the latest Kitco price (same as the Kitco website) and the current Thai time. The 08:00 run is not changed.
      </p>

      <p className="m-0 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]" style={{ minHeight: 20 }} role="status">
        {peekError && <span style={{ color: 'var(--color-danger-600)' }}>{peekError}</span>}
        {!peekError && peek?.kitcoError && <span style={{ color: 'var(--color-warning-600)' }}>Kitco: {peek.kitcoError}</span>}
        {!peekError && kitco && (
          <>
            Kitco now ({peek?.nowThai}) <strong className="text-[var(--color-text-primary)]">{price(kitco.price)}</strong> USD/oz
            <span className="text-[var(--color-text-tertiary)]">
              {' '}· this hour's bar {kitco.barStampUtc.slice(11, 16)}Z: open {kitco.open}, high {kitco.high}, low {kitco.low}, close {kitco.close}
              {kitco.partial ? ' (hour not finished, can still move)' : ''}
              {kitco.change != null && kitco.changePercent != null ? ` · ${signed(kitco.change)} (${signed(kitco.changePercent)}%) vs ${kitco.previousDateThai} 08:00` : ''}
            </span>
          </>
        )}
      </p>

      <div className="overflow-auto">
        <table className="w-full border-collapse text-[length:var(--erp-text-body)]" style={{ minWidth: 520 }}>
          <caption className="sr-only">Today's rows in Info_UpMatCurr</caption>
          <thead>
            <tr className="bg-[var(--color-table-header)] text-left text-[length:var(--erp-text-control)] text-[var(--color-text-primary)]">
              <th scope="col" className="px-3 py-2 font-bold">Database today{peek ? ` (${peek.dateThai})` : ''}</th>
              <th scope="col" className="px-3 py-2 font-bold text-right">Londonfix</th>
              <th scope="col" className="px-3 py-2 font-bold text-right">SilverRate</th>
              <th scope="col" className="px-3 py-2 font-bold text-right">Mat_SilverPrc</th>
              <th scope="col" className="px-3 py-2 font-bold text-right">Curr_Usd</th>
              <th scope="col" className="px-3 py-2 font-bold">User</th>
            </tr>
          </thead>
          <tbody>
            {peek?.rows.map((row, i) => (
              <tr key={`${row.time}:${i}`} className={`border-b border-[var(--color-border-light)] ${i % 2 ? 'bg-[var(--color-table-row-alt)]' : ''}`}>
                <td className="px-3 py-2">{row.time}</td>
                <td className="px-3 py-2 text-right">{price(row.londonFix)}</td>
                <td className="px-3 py-2 text-right">{row.silverRate}</td>
                <td className="px-3 py-2 text-right">{price(row.matSilverPrc)}</td>
                <td className="px-3 py-2 text-right">{price(row.currUsd)}</td>
                <td className="px-3 py-2 text-[var(--color-text-secondary)]">{row.user}</td>
              </tr>
            ))}
            {peek && peek.rows.length === 0 && !peek.rowsError && (
              <tr><td colSpan={6} className="px-3 py-2 text-[var(--color-text-tertiary)]">No row for today yet</td></tr>
            )}
            {peek?.rowsError && (
              <tr><td colSpan={6} className="px-3 py-2" style={{ color: 'var(--color-danger-600)' }}>{peek.rowsError}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-3" style={{ minHeight: 32 }}>
        {!pending && ACTIONS.map(({ action, label }) => (
          <ErpButton
            key={action}
            variant="secondary"
            size="sm"
            icon={action === 'mail' ? <Mail size={14} aria-hidden="true" /> : <Database size={14} aria-hidden="true" />}
            disabled={disabled || running || peeking}
            onClick={() => { setResult(null); setPending(action); }}
          >
            {label}
          </ErpButton>
        ))}
        {pending && (
          <>
            <span className="text-[length:var(--erp-text-body)] text-[var(--color-text-primary)]">{confirmText(pending, kitco ? kitco.price : null, recipientCount)}</span>
            <ErpButton variant="primary" size="sm" loading={running} onClick={() => void run()}>Run now</ErpButton>
            <ErpButton variant="ghost" size="sm" disabled={running} onClick={() => setPending(null)}>Cancel</ErpButton>
          </>
        )}
        {result && (
          <span role="status" className="text-[length:var(--erp-text-body)] font-semibold" style={{ color: result.ok ? 'var(--color-success-600)' : 'var(--color-danger-600)' }}>
            {result.text}
          </span>
        )}
      </div>
    </div>
  );
}
