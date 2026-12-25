import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { AlertTriangle, Eye, FileSpreadsheet, Mail, RefreshCw } from 'lucide-react';
import { ErpButton } from '../../ui/ErpButtons';
import type { MailPreview, OldPendingMail, OldPendingPeek, OldPendingSalesRow } from '../../../types/autoJobs';
import { ClawdMascot } from './ClawdMascot';
import { MailPreviewDialog } from './MailPreviewDialog';
import type { ClawdPose } from './clawdPoses';
import { fmtThaiDay, fmtWhole } from './autoJobFormat';
import { runMoodLabel } from './mascotSpeech';

interface OldPendingManualRunProps {
  /** Disables the send button (a run is working now, or the job is switched off) */
  disabled: boolean;
  /** Why the button is disabled; written next to it so nobody has to guess */
  disabledReason?: string;
  /** Really sends the mails now; returns the job's result message */
  onRun: () => Promise<string>;
  /** Reads who has old pending orders now, the mail that carries them and its recipients */
  onPeek: () => Promise<OldPendingPeek>;
  /** Builds the mail of the first group that has orders, without sending anything */
  onPreview: () => Promise<MailPreview>;
}

const MOOD_MS = 6000; // how long Clawd keeps the result pose after a run

const MOOD_POSE: Record<'idle' | 'working' | 'ok' | 'fail', { pose: ClawdPose; accent: string }> = {
  idle: { pose: 'waiting', accent: 'var(--color-text-tertiary)' },
  working: { pose: 'working', accent: 'var(--color-info-600)' },
  ok: { pose: 'happy', accent: 'var(--color-success-600)' },
  fail: { pose: 'failed', accent: 'var(--color-danger-600)' },
};

const TH = 'sticky top-0 z-[1] bg-[var(--color-table-header)] px-3 py-2 font-bold';
const TD = 'px-3 py-2 align-top';
const TF = 'sticky bottom-0 z-[1] bg-[var(--color-table-footer)] px-3 py-2'; // the Total row stays in view when the table scrolls
const MAIL_EDGE = 'border-l border-[var(--color-border-light)]'; // the line between the sales name columns and the mail columns

/** "1 order", "123 orders" */
const count = (n: number, one: string, many = `${one}s`): string => `${fmtWhole(n)} ${n === 1 ? one : many}`;

/** Every address one send would reach, counted once even when it is in two groups */
const addressCount = (mails: OldPendingMail[]): number => new Set(mails.flatMap(m => [...m.to, ...m.cc, ...m.bcc])).size;

/** "22 Jul – 22 Sep", or "up to 22 Sep" when there is no upper age limit */
function windowText(peek: OldPendingPeek): string {
  if (!peek.to) return '';
  return peek.from ? `${fmtThaiDay(peek.from)} – ${fmtThaiDay(peek.to)}` : `up to ${fmtThaiDay(peek.to)}`;
}

/** The rows of one group stand together and share one mail cell: how many rows each first row spans (0 = covered by the row above) */
function groupSpans(rows: OldPendingSalesRow[]): number[] {
  const spans = rows.map(() => 0);
  for (let i = 0; i < rows.length;) {
    let j = i + 1;
    while (j < rows.length && rows[i].group !== null && rows[j].group === rows[i].group) j += 1;
    spans[i] = j - i;
    i = j;
  }
  return spans;
}

/** To / Cc / Bcc of one mail, or why the addresses are wrong */
function MailRecipients({ mail }: { mail: OldPendingMail }) {
  if (mail.error) return <span style={{ color: 'var(--color-danger-600)' }}>{mail.error}</span>;
  const lines = [
    { label: 'To', list: mail.to },
    { label: 'Cc', list: mail.cc },
    { label: 'Bcc', list: mail.bcc },
  ].filter(line => line.list.length > 0);
  return (
    <>
      {lines.map(line => (
        <div key={line.label}>
          <span className="font-semibold text-[var(--color-text-secondary)]">{line.label}</span> {line.list.join(', ')}
        </div>
      ))}
    </>
  );
}

/**
 * Old Pending Orders job: send the mails by hand on any day (the scheduled mail is Friday only), preview the first one, and check who has
 * old pending orders now. One row per sales name that has orders (a name without orders is not listed), with the mail that carries them.
 * Read only until "Send mail now" is confirmed; the job never writes to the database.
 */
export function OldPendingManualRun({ disabled, disabledReason, onRun, onPeek, onPreview }: OldPendingManualRunProps) {
  const [peek, setPeek] = useState<OldPendingPeek | null>(null);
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
  const actionsRef = useRef<HTMLSpanElement>(null);
  const focusBack = useRef(false);
  const confirmId = useId();

  useEffect(() => () => { if (moodTimer.current) clearTimeout(moodTimer.current); }, []);

  // The parent passes a new onPeek on every render (the page clock ticks each second), so keep it in a ref:
  // the orders are read once when the panel opens and again only when "Check orders" is pressed or after a send.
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
  const dim = peeking ? 'opacity-50' : ''; // only the window and the table dim while reading, never the buttons or the result
  const problem = peekError ?? peek?.error ?? null; // no block in the config, a config mistake, or the database could not be read
  const ready = !!peek && !problem;
  const rows = ready ? peek.sales : [];
  const mails = ready ? peek.mails : [];
  const groupErrors = ready ? peek.groupErrors : [];
  const mailOf = new Map(mails.map(m => [m.group, m]));
  const spans = groupSpans(rows);
  const loose = rows.filter(r => r.group === null);
  const looseOrders = loose.reduce((n, r) => n + r.orders, 0);
  const noMail = ready && mails.length === 0;
  // Excel files go with the mails only when jobs.oldPending.attachExcel is on; then the texts here say so
  const filesNote = mails.some(m => m.attachmentNames.length > 0) ? ', with one Excel file per sales name' : '';
  const addresses = count(addressCount(mails), 'address', 'addresses');
  const mailsText = mails.length === 1
    ? `1 real mail (${mails[0].group}, ${count(mails[0].orders, 'order')})`
    : `${mails.length} real mails (${mails.map(m => `${m.group}: ${count(m.orders, 'order')}`).join(', ')})`;
  const whyOff = disabled ? disabledReason
    : running ? 'A run is working now.'
      : peeking ? 'Reading the orders…'
        : problem ? 'There is nothing to send yet.'
          : groupErrors.length ? 'Fix the recipients above first.'
            : noMail ? 'No group has old pending orders now, so there is no mail to send.'
              : '';
  const previewTitle = noMail ? 'No group has old pending orders now, so there is no mail to show.'
    : mails.length ? `Shows the mail of ${mails[0].group} as it would be sent now. Nothing is sent.` : undefined;

  return (
    <div className="flex flex-col gap-2" onKeyDown={onKeyDown}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <ClawdMascot pose={MOOD_POSE[mood].pose} size={3} accent={MOOD_POSE[mood].accent} />
          <h3 className="m-0 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]" title={`Works on any day: one mail per group that has old pending orders (order date in the window shown)${filesNote}. The Friday schedule is not changed.`}>Run now</h3>
          <span className="text-[length:var(--erp-text-body)] text-[var(--color-text-tertiary)]">{runMoodLabel(mood)}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {ready && peek.to && (
            <span className={`mr-2 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)] ${dim}`}>Orders dated <strong className="text-[var(--color-text-primary)]">{windowText(peek)}</strong></span>
          )}
          <ErpButton variant="ghost" size="sm" icon={<Eye size={14} aria-hidden="true" />} loading={previewing} disabled={running || noMail} title={previewTitle} onClick={() => void openPreview()}>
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
              title={whyOff || `Sends the real mails now${filesNote}. Nothing is saved.`}
              size="sm"
              icon={<Mail size={14} aria-hidden="true" />}
              disabled={disabled || running || peeking || !!problem || noMail || groupErrors.length > 0 || pending}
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
      {groupErrors.length > 0 && (
        <div role="alert" className="flex flex-col gap-0.5 text-[length:var(--erp-text-body)]" style={{ color: 'var(--color-danger-600)' }}>
          <p className="m-0 font-semibold">Nothing can be sent until these recipients are fixed in config/autoJobs.json:</p>
          {groupErrors.map(e => <p key={e.group} className="m-0">Group {e.group}: {e.error}</p>)}
        </div>
      )}

      {!problem && (
        <div
          tabIndex={0}
          role="region"
          aria-label="Old pending orders by sales name"
          className={`overflow-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ui-focus-ring)] ${dim}`}
          style={{ minHeight: 80, maxHeight: 'clamp(160px, calc(100dvh - 440px), 380px)' }}
          aria-busy={peeking}
        >
          <table className="w-full border-collapse text-[length:var(--erp-text-body)] text-[var(--color-text-primary)]" style={{ minWidth: 640 }}>
            <caption className="sr-only">Sales names that have old pending orders now, the mail that carries them and its recipients</caption>
            <thead>
              <tr className="text-left text-[length:var(--erp-text-control)]">
                <th scope="col" className={TH}>Sales name</th>
                <th scope="col" className={`${TH} text-right`}>Orders</th>
                <th scope="col" className={`${TH} ${MAIL_EDGE}`}>Mail</th>
                <th scope="col" className={TH}>Recipients</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => {
                const mail = row.group ? mailOf.get(row.group) : undefined;
                return (
                  <tr key={`${row.group ?? ''}:${row.name}`} className="border-b border-[var(--color-border-light)]">
                    <td className={TD}>
                      <div className="whitespace-nowrap">{row.name}</div>
                      {row.excel && (
                        <div className="mt-0.5 flex items-start gap-1 text-[length:var(--erp-text-dense)] text-[var(--color-text-secondary)]">
                          <FileSpreadsheet size={13} aria-hidden="true" className="mt-px shrink-0" />
                          <span><span className="sr-only">Excel file: </span>{row.excel}</span>
                        </div>
                      )}
                    </td>
                    <td className={`${TD} text-right tabular-nums`}>{fmtWhole(row.orders)}</td>
                    {spans[i] > 0 && (
                      <>
                        <td rowSpan={spans[i]} className={`${TD} ${MAIL_EDGE}`}>
                          {row.group === null ? (
                            <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-semibold" style={{ color: 'var(--color-warning-600)' }}>
                              <AlertTriangle size={14} aria-hidden="true" className="shrink-0" />No group, no mail
                            </span>
                          ) : (
                            <>
                              <div className="whitespace-nowrap">
                                <strong>{row.group}</strong>
                                {mail && <span className="text-[var(--color-text-secondary)]"> · {count(mail.orders, 'order')}</span>}
                              </div>
                              {mail && mail.attachmentNames.length > 0 && (
                                <div className="mt-0.5 flex items-start gap-1 text-[length:var(--erp-text-dense)] text-[var(--color-text-secondary)]">
                                  <FileSpreadsheet size={13} aria-hidden="true" className="mt-px shrink-0" />
                                  <span>{count(mail.attachmentNames.length, 'Excel file')}</span>
                                </div>
                              )}
                            </>
                          )}
                        </td>
                        <td rowSpan={spans[i]} className={TD}>
                          {mail ? <MailRecipients mail={mail} /> : <span className="text-[var(--color-text-tertiary)]">—</span>}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
              {!peek && (
                <tr><td colSpan={4} className={`${TD} text-[var(--color-text-tertiary)]`}>Reading the orders…</td></tr>
              )}
              {ready && rows.length === 0 && (
                <tr>
                  <td colSpan={4} className={`${TD} text-[var(--color-text-tertiary)]`}>
                    No open {peek.prefixes.join('/')} order is dated {windowText(peek)}, so no mail would be sent.
                  </td>
                </tr>
              )}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr className="font-bold">
                  <td className={TF}>Total · {count(rows.length, 'sales name')}</td>
                  <td className={`${TF} text-right tabular-nums`}>{fmtWhole(peek?.orders ?? 0)}</td>
                  <td className={`${TF} ${MAIL_EDGE}`}>{count(mails.length, 'mail')}</td>
                  <td className={TF}>{addresses}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {looseOrders > 0 && (
        <p className={`m-0 flex items-start gap-1.5 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)] ${dim}`}>
          <AlertTriangle size={14} aria-hidden="true" className="mt-0.5 shrink-0" style={{ color: 'var(--color-warning-600)' }} />
          <span>
            {count(looseOrders, 'order')} of {count(loose.length, 'sales name')} {looseOrders === 1 ? 'is' : 'are'} in no mail. To mail them, add the exact name to a group in config/autoJobs.json (jobs.oldPending.groups), or give one group "sales": "*" (every sales name).
          </span>
        </p>
      )}

      {/* Only drawn when there is something to say: the question before a send, the answer after it, or why sending is off */}
      {(pending || result || disabled) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {pending && (
            <div ref={confirmRef} tabIndex={-1} role="group" aria-label="Confirm" aria-describedby={confirmId} className="flex flex-wrap items-center gap-x-3 gap-y-1 outline-none">
              <span id={confirmId} className="text-[length:var(--erp-text-body)] text-[var(--color-text-primary)]">
                Send {mailsText} now to {addresses}{filesNote}. Nothing is saved.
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
