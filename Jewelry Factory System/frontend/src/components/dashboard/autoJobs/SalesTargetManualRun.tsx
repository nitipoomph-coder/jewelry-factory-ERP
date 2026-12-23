import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Eye, Mail, RefreshCw } from 'lucide-react';
import { ErpButton } from '../../ui/ErpButtons';
import type { MailPreview, SalesTargetFigures, SalesTargetPeek } from '../../../types/autoJobs';
import { ClawdMascot } from './ClawdMascot';
import { MailPreviewDialog } from './MailPreviewDialog';
import type { ClawdPose } from './clawdPoses';
import { fmtMoney, fmtThaiDay, fmtWhole } from './autoJobFormat';
import { runMoodLabel } from './mascotSpeech';

interface SalesTargetManualRunProps {
  /** Disables the send button (a run is working now, or the job is switched off) */
  disabled: boolean;
  /** Why the button is disabled; written next to it so nobody has to guess */
  disabledReason?: string;
  /** Number of recipients the mail goes to (shown in the confirmation) */
  recipientCount: number;
  /** Really sends the mail now; returns the job's result message */
  onRun: () => Promise<string>;
  /** Reads the month so far and the target */
  onPeek: () => Promise<SalesTargetPeek>;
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

// Same four cells, labels and order as the mail: the money sign before the number, the percent sign after it
const SUMMARY_CELLS: { label: string; unit: string; value: (s: SalesTargetFigures) => string }[] = [
  { label: 'Target', unit: '$', value: s => fmtMoney(s.target) },
  { label: 'Achieved', unit: '$', value: s => fmtMoney(s.achieved) },
  { label: 'Amount to achieve Target', unit: '$', value: s => fmtMoney(s.remaining) },
  { label: '% to Target', unit: '%', value: s => fmtWhole(s.percent) },
];

/**
 * Sales Target job: send the mail by hand on any day (the scheduled mail is Friday only). The figures are the month so far, up to and including
 * today. Read only: the job never writes to the database.
 */
export function SalesTargetManualRun({ disabled, disabledReason, recipientCount, onRun, onPeek, onPreview }: SalesTargetManualRunProps) {
  const [peek, setPeek] = useState<SalesTargetPeek | null>(null);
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
  // the figures are read once when the panel opens and again only when "Check sales" is pressed.
  const onPeekRef = useRef(onPeek);
  useEffect(() => { onPeekRef.current = onPeek; });

  const loadPeek = useCallback(async () => {
    setPeeking(true);
    try {
      setPeek(await onPeekRef.current());
      setPeekError(null);
    } catch (err) {
      setPeekError(err instanceof Error ? err.message : 'Could not read the sales');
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
  const dim = peeking ? 'opacity-50' : ''; // only the numbers dim while reading, never the buttons or the result
  const sales = peek?.sales ?? null;
  const problem = peekError ?? peek?.error ?? null; // no target in the config, or the database could not be read
  const whyOff = disabled ? disabledReason : running ? 'A run is working now.' : peeking ? 'Reading the sales…' : problem ? 'There are no figures to send yet.' : '';
  const addresses = `${recipientCount} address${recipientCount === 1 ? '' : 'es'}`;

  return (
    <div className="flex flex-col gap-2" onKeyDown={onKeyDown}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <ClawdMascot pose={MOOD_POSE[mood].pose} size={3} accent={MOOD_POSE[mood].accent} />
          <h3 className="m-0 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]" title="Works on any day: sends the month so far, up to and including today. The Friday schedule is not changed.">Run now</h3>
          <span className="text-[length:var(--erp-text-body)] text-[var(--color-text-tertiary)]">{runMoodLabel(mood)}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {peek && !problem && (
            <span className={`mr-2 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)] ${dim}`}>Month so far <strong className="text-[var(--color-text-primary)]">{fmtThaiDay(peek.from)} – {fmtThaiDay(peek.to)}</strong></span>
          )}
          <ErpButton variant="ghost" size="sm" icon={<Eye size={14} aria-hidden="true" />} loading={previewing} disabled={running} onClick={() => void openPreview()}>
            Preview mail
          </ErpButton>
          <ErpButton variant="ghost" size="sm" icon={<RefreshCw size={14} aria-hidden="true" />} disabled={peeking || running} onClick={() => void loadPeek()}>
            Check sales
          </ErpButton>
          <span ref={actionsRef} title={whyOff || undefined}>
            <ErpButton
              data-action="send"
              variant="secondary"
              className="erp-btn--risk-low"
              title={whyOff || 'Sends the real mail. Nothing is saved.'}
              size="sm"
              icon={<Mail size={14} aria-hidden="true" />}
              disabled={disabled || running || peeking || !!problem || !sales || pending}
              onClick={() => { setResult(null); setPending(true); }}
            >
              Send mail now
            </ErpButton>
          </span>
        </div>
      </div>

      {problem && (
        <p role="alert" className="m-0 text-[length:var(--erp-text-body)]" style={{ color: 'var(--color-danger-600)' }}>{problem}</p>
      )}

      <div className={`grid grid-cols-2 gap-y-1 border-y border-[var(--color-border-light)] py-1 sm:grid-cols-4 ${dim}`} aria-busy={peeking}>
        {SUMMARY_CELLS.map(cell => {
          const number = <span className="text-[length:var(--erp-text-kpi)]">{sales ? cell.value(sales) : '—'}</span>;
          const sign = <span className="text-[length:var(--erp-text-body)]">{cell.unit}</span>;
          return (
            <div key={cell.label} className="border-[var(--color-border-light)] px-3 py-1 sm:border-l sm:first:border-l-0">
              <div className="text-[length:var(--erp-text-control)] text-[var(--color-text-secondary)]">{cell.label}</div>
              <div className="whitespace-nowrap font-bold tabular-nums text-[var(--color-text-primary)]">
                {cell.unit === '%' ? <>{number} {sign}</> : <>{sign} {number}</>}
              </div>
            </div>
          );
        })}
      </div>

      {/* Only drawn when there is something to say: the question before a send, the answer after it, or why sending is off */}
      {(pending || result || disabled) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {pending && (
            <div ref={confirmRef} tabIndex={-1} role="group" aria-label="Confirm" aria-describedby={confirmId} className="flex flex-wrap items-center gap-x-3 gap-y-1 outline-none">
              <span id={confirmId} className="text-[length:var(--erp-text-body)] text-[var(--color-text-primary)]">
                Send the real mail to {addresses} with the figures above. Nothing is saved.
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
