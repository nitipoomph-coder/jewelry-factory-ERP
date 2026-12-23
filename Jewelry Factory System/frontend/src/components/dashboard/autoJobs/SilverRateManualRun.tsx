import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Database, Eye, Mail, RefreshCw } from 'lucide-react';
import { ErpButton } from '../../ui/ErpButtons';
import type { AutoJobRunAction, MailPreview, SilverPeek } from '../../../types/autoJobs';
import { ClawdMascot } from './ClawdMascot';
import { MailPreviewDialog } from './MailPreviewDialog';
import type { ClawdPose } from './clawdPoses';
import { runMoodLabel } from './mascotSpeech';

interface SilverRateManualRunProps {
  /** Disables the buttons (the job is running now, or is switched off) */
  disabled: boolean;
  /** Why the buttons are disabled; written next to them so nobody has to guess */
  disabledReason?: string;
  /** The three run buttons are locked while the scheduled rounds work (silverManualLock.ts); the Unlock link opens them by hand */
  locked?: boolean;
  /** The line under the buttons that says why they are locked or open */
  lockReason?: string;
  /** Number of recipients the mail goes to (shown in the confirmation) */
  recipientCount: number;
  /** Really sends and/or saves now; returns the job's result message */
  onRun: (action: AutoJobRunAction) => Promise<string>;
  /** Reads the current Kitco bar and today's database rows */
  onPeek: () => Promise<SilverPeek>;
  /** Builds the mail as it would be sent now, without sending or saving anything */
  onPreview: () => Promise<MailPreview>;
}

/** The colour says how hard the press is to undo: blue = only a mail, light red = writes a database row, solid red = writes a row and sends a mail */
const ACTIONS: { action: AutoJobRunAction; label: string; hint: string; variant: 'primary' | 'secondary' | 'danger'; risk: string }[] = [
  { action: 'mail', label: 'Send mail', hint: 'Sends the real mail. Nothing is saved.', variant: 'secondary', risk: 'erp-btn--risk-low' },
  { action: 'save', label: 'Save to database', hint: 'Adds a row to Info_UpMatCurr. No mail is sent.', variant: 'danger', risk: 'erp-btn--risk-mid' },
  { action: 'both', label: 'Save and send mail', hint: 'Adds a row to Info_UpMatCurr and sends the real mail.', variant: 'danger', risk: 'erp-btn--risk-high' },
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
/** SilverRate arrives as text from the database; show it with two decimals like the other columns */
const rate = (v: string) => (Number.isFinite(Number(v)) && v.trim() !== '' ? Number(v).toFixed(2) : v);

/** The question before a real run: what it does in one short sentence, and a bold warning when it adds a database row. */
function confirmText(action: AutoJobRunAction, kitcoOpen: number | null, recipientCount: number, todayRows: number): { danger: string | null; text: string } {
  const at = kitcoOpen == null ? 'the latest Kitco price' : `the latest Kitco price (${price(kitcoOpen)})`;
  const addresses = `${recipientCount} address${recipientCount === 1 ? '' : 'es'}`;
  const rows = todayRows > 0 ? `Today already has ${todayRows} row${todayRows === 1 ? '' : 's'}. ` : '';
  if (action === 'mail') return { danger: null, text: `Send the real mail to ${addresses} with ${at}. Nothing is saved.` };
  if (action === 'save') return { danger: 'Adds a new row to Info_UpMatCurr.', text: `${rows}Uses ${at}, moves the Mat_CllRange mark. No mail is sent.` };
  return { danger: 'Adds a new row to Info_UpMatCurr.', text: `${rows}Uses ${at}, moves the Mat_CllRange mark, then sends the real mail to ${addresses}.` };
}

/**
 * Silver rate job: run it by hand at any time of day. Uses the latest Kitco price and the current Thai time
 * (the scheduled 08:00 run is unchanged). Shows the Kitco numbers and today's database rows so they can be compared by eye.
 */
export function SilverRateManualRun({ disabled, disabledReason, locked = false, lockReason, recipientCount, onRun, onPeek, onPreview }: SilverRateManualRunProps) {
  // Unlocked by hand (Unlock link + confirm): stays open until the page is reloaded
  const [unlocked, setUnlocked] = useState(false);
  const [askUnlock, setAskUnlock] = useState(false);
  const [peek, setPeek] = useState<SilverPeek | null>(null);
  const [peekError, setPeekError] = useState<string | null>(null);
  const [peeking, setPeeking] = useState(true);
  const [pending, setPending] = useState<AutoJobRunAction | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [moodOn, setMoodOn] = useState(false);
  const [preview, setPreview] = useState<MailPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const moodTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const focusBack = useRef<AutoJobRunAction | null>(null);
  const confirmId = useId();

  useEffect(() => () => { if (moodTimer.current) clearTimeout(moodTimer.current); }, []);

  // The parent passes a new onPeek on every render (the page clock ticks each second), so keep it in a ref:
  // Kitco and the database are read once when the panel opens and again only when the refresh button is pressed.
  const onPeekRef = useRef(onPeek);
  useEffect(() => { onPeekRef.current = onPeek; });

  const loadPeek = useCallback(async () => {
    setPeeking(true);
    try {
      setPeek(await onPeekRef.current());
      setPeekError(null);
    } catch (err) {
      setPeekError(err instanceof Error ? err.message : 'Could not read the price');
    } finally {
      setPeeking(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(loadPeek); // start after the effect body, so state is set outside it
  }, [loadPeek]);

  // Keyboard focus follows the question: into it when it opens, back to the button that opened it when it closes
  useEffect(() => {
    if (pending) {
      confirmRef.current?.focus();
    } else if (focusBack.current) {
      actionsRef.current?.querySelector<HTMLButtonElement>(`[data-action="${focusBack.current}"]`)?.focus();
      focusBack.current = null;
    }
  }, [pending]);

  const closeQuestion = () => {
    focusBack.current = pending;
    setPending(null);
  };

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

  const kitco = peek?.kitco ?? null;
  const mood = running ? 'working' : moodOn && result ? (result.ok ? 'ok' : 'fail') : 'idle';
  const dim = peeking ? 'opacity-50' : ''; // only the price and the table dim while reading, never the buttons or the result
  const question = pending ? confirmText(pending, kitco ? kitco.price : null, recipientCount, peek?.rows.length ?? 0) : null;
  const lockedNow = locked && !unlocked;
  const whyOff = disabled ? disabledReason : running ? 'A run is working now.' : peeking ? 'Reading the price…' : lockedNow ? lockReason : '';
  const pendingAction = ACTIONS.find(a => a.action === pending);

  return (
    <div className="flex flex-col gap-2" onKeyDown={onKeyDown}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <ClawdMascot pose={MOOD_POSE[mood].pose} size={3} accent={MOOD_POSE[mood].accent} />
          <h3 className="m-0 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]" title="Works at any time of day: uses the latest Kitco price (same as the Kitco website) and the current Thai time. The 08:00 run is not changed.">Run now</h3>
          <span className="text-[length:var(--erp-text-body)] text-[var(--color-text-tertiary)]">{runMoodLabel(mood)}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ErpButton variant="ghost" size="sm" icon={<Eye size={14} aria-hidden="true" />} loading={previewing} disabled={running} onClick={() => void openPreview()}>
            Preview mail
          </ErpButton>
          <ErpButton variant="ghost" size="sm" icon={<RefreshCw size={14} aria-hidden="true" />} disabled={peeking || running} onClick={() => void loadPeek()}>
            Check price
          </ErpButton>
          <div ref={actionsRef} className="ml-1 flex flex-wrap items-center gap-2 border-l border-[var(--color-border-light)] pl-3">
            {ACTIONS.map(({ action, label, hint, variant, risk }) => (
              <ErpButton
                key={action}
                variant={variant}
                className={risk}
                size="sm"
                data-action={action}
                title={whyOff || hint}
                icon={action === 'mail' ? <Mail size={14} aria-hidden="true" /> : <Database size={14} aria-hidden="true" />}
                disabled={disabled || lockedNow || running || peeking || !!pending}
                onClick={() => { setResult(null); setPending(action); }}
              >
                {label}
              </ErpButton>
            ))}
          </div>
        </div>
      </div>
      {/* Lock line: why the three run buttons are locked or open, with the Unlock link and its question */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]" style={{ minHeight: 28 }}>
        {askUnlock ? (
          <>
            <span className="text-[length:var(--erp-text-body)] text-[var(--color-text-primary)]">
              Unlock the three buttons? The scheduled rounds still run. A press after a round's time ends that round.
            </span>
            <ErpButton variant="primary" size="sm" onClick={() => { setUnlocked(true); setAskUnlock(false); }}>Unlock</ErpButton>
            <ErpButton variant="ghost" size="sm" onClick={() => setAskUnlock(false)}>Cancel</ErpButton>
          </>
        ) : locked && unlocked ? (
          <>
            <span>Unlocked by hand (until the page is reloaded).</span>
            <ErpButton variant="ghost" size="sm" disabled={running || !!pending} onClick={() => setUnlocked(false)}>Lock again</ErpButton>
          </>
        ) : (
          <>
            <span>{lockReason}</span>
            {lockedNow && <ErpButton variant="ghost" size="sm" onClick={() => setAskUnlock(true)}>Unlock</ErpButton>}
          </>
        )}
      </div>
      <p className={`m-0 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)] ${dim}`} style={{ minHeight: 40 }} aria-busy={peeking}>
        {peekError && <span style={{ color: 'var(--color-danger-600)' }}>{peekError}</span>}
        {!peekError && peek?.kitcoError && <span style={{ color: 'var(--color-warning-600)' }}>Kitco: {peek.kitcoError}</span>}
        {!peekError && kitco && (
          <>
            <span className="block">
              Kitco now ({peek?.nowThai}) <strong className="text-[var(--color-text-primary)]">{price(kitco.price)}</strong> USD/oz
              {kitco.change != null && kitco.changePercent != null ? ` · ${signed(kitco.change)} (${signed(kitco.changePercent)}%) vs ${kitco.previousDateThai} 08:00` : ''}
            </span>
            <span className="block text-[var(--color-text-tertiary)]">
              This hour's bar {kitco.barStampUtc.slice(11, 16)}Z: open {kitco.open}, high {kitco.high}, low {kitco.low}, close {kitco.close}
              {kitco.partial ? ' (hour not finished, can still move)' : ''}
            </span>
          </>
        )}
      </p>

      <div className={`overflow-auto ${dim}`} style={{ minHeight: 80, maxHeight: 'clamp(112px, calc(100dvh - 560px), 240px)' }} aria-busy={peeking}>
        <table className="w-full border-collapse text-[length:var(--erp-text-body)]" style={{ minWidth: 520 }}>
          <caption className="sr-only">Today's rows in Info_UpMatCurr</caption>
          <thead>
            <tr className="bg-[var(--color-table-header)] text-left text-[length:var(--erp-text-control)] text-[var(--color-text-primary)]">
              <th scope="col" className="px-3 py-2 font-bold sticky top-0 z-[1] bg-[var(--color-table-header)]">Database today{peek ? ` (${peek.dateThai})` : ''}{peek && peek.rows.length > 0 ? ` · ${peek.rows.length} row${peek.rows.length === 1 ? '' : 's'}` : ''}</th>
              <th scope="col" className="px-3 py-2 font-bold sticky top-0 z-[1] bg-[var(--color-table-header)] text-right">Londonfix</th>
              <th scope="col" className="px-3 py-2 font-bold sticky top-0 z-[1] bg-[var(--color-table-header)] text-right">SilverRate</th>
              <th scope="col" className="px-3 py-2 font-bold sticky top-0 z-[1] bg-[var(--color-table-header)] text-right">Mat_SilverPrc</th>
              <th scope="col" className="px-3 py-2 font-bold sticky top-0 z-[1] bg-[var(--color-table-header)] text-right">Curr_Usd</th>
              <th scope="col" className="px-3 py-2 font-bold sticky top-0 z-[1] bg-[var(--color-table-header)]">User</th>
            </tr>
          </thead>
          <tbody>
            {peek?.rows.slice().reverse().map((row, i) => (
              <tr key={`${row.time}:${i}`} className={`border-b border-[var(--color-border-light)] ${i % 2 ? 'bg-[var(--color-table-row-alt)]' : ''}`}>
                <td className="px-3 py-2 tabular-nums">{row.time}</td>
                <td className="px-3 py-2 text-right tabular-nums">{price(row.londonFix)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{rate(row.silverRate)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{price(row.matSilverPrc)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{price(row.currUsd)}</td>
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

      {/* Only drawn when there is something to say: the question before a run, the answer after it, or why the buttons are off */}
      {(pending || result || disabled) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {pending && question && (
            <div ref={confirmRef} tabIndex={-1} role="group" aria-label="Confirm" aria-describedby={confirmId} className="flex flex-wrap items-center gap-x-3 gap-y-1 outline-none">
              <span id={confirmId} className="text-[length:var(--erp-text-body)] text-[var(--color-text-primary)]">
                {question.danger && <strong style={{ color: 'var(--color-danger-600)' }}>{question.danger} </strong>}
                {question.text}
              </span>
              <ErpButton variant={pendingAction?.variant === 'secondary' ? 'primary' : pendingAction?.variant} className={pendingAction?.risk === 'erp-btn--risk-low' ? '' : pendingAction?.risk} size="sm" loading={running} onClick={() => void run()}>
                {pendingAction?.label}
              </ErpButton>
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
