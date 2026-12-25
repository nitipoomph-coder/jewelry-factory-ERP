import { useEffect, useId, useRef, type KeyboardEvent } from 'react';
import { Eye, Hourglass, Send } from 'lucide-react';
import { ErpButton } from '../../ui/ErpButtons';
import { ClawdMascot } from './ClawdMascot';
import { TONE_META, clock, moodOf, waitSeconds, type JobRun, type Mood } from './testMailState';
import './testMail.css';

interface TestMailActionProps {
  jobLabel: string;
  run: JobRun;
  now: number;
  /** The address the open question names; null = no question */
  askingTo: string | null;
  /** The address in use now; null = there is none, undefined = not known (still reading, or it could not be read) */
  address: string | null | undefined;
  /** The page has a typed address that is not saved */
  unsavedAddress: boolean;
  /** Extra sentence for a job that sends more than one mail */
  beforeSend?: string;
  onPreview: () => void;
  onAsk: () => void;
  onSend: (to: string) => void;
  onCancel: () => void;
}

interface Line {
  headline: string;
  detail: string;
}

/** What Clawd says when no question is open */
function statusLine(run: JobRun, notice: JobRun['notice'], address: string | null | undefined): Line {
  if (run.phase === 'sending') return { headline: 'On my way with your test mail…', detail: 'I read the real data, build the mail and send it. That can take a minute.' };
  if (notice) return { headline: notice.text, detail: notice.failed ? '' : 'Each mail can be tested once a minute.' };
  if (address === undefined) return { headline: 'I do not know the test address yet.', detail: 'Send Test opens as soon as I can read it.' };
  if (address === null) return { headline: 'Where should I send it?', detail: 'Save a test address at the top of the page first.' };
  if (run.result) {
    const { tone, text, at, to } = run.result;
    const headline = tone === 'sent' ? `Sent at ${clock(at)} to ${to}` : tone === 'skipped' ? `No mail went out at ${clock(at)}` : `Failed at ${clock(at)}`;
    return { headline, detail: text };
  }
  return { headline: 'Ready when you are', detail: 'Preview shows the mail here. Send Test mails it to the test address.' };
}

/**
 * The strip above the mail: Clawd, one sentence on where this mail stands, and Preview and Send Test. Send Test asks first: the question takes the
 * place of the sentence and the buttons (both share one grid cell, the one that is off keeps its room), so nothing on the page moves.
 */
export function TestMailAction({ jobLabel, run, now, askingTo, address, unsavedAddress, beforeSend, onPreview, onAsk, onSend, onCancel }: TestMailActionProps) {
  const statusRef = useRef<HTMLDivElement>(null);
  const sendRef = useRef<HTMLSpanElement>(null);
  const askRef = useRef<HTMLSpanElement>(null);
  const previewRef = useRef<HTMLSpanElement>(null);
  const focusNext = useRef<'ask' | 'status' | null>(null);
  const previewPressed = useRef(false);
  const questionId = useId();

  const asking = askingTo !== null;
  const sending = run.phase === 'sending';
  const wait = sending ? 0 : waitSeconds(run, now);
  const mood: Mood = !asking && run.phase === 'idle' && !address
    ? { pose: address === null ? 'confused' : 'worried', color: 'var(--color-warning-600)' }
    : moodOf({ ...run, previewing: false }, asking, now); // the mail area has its own Clawd for the preview
  const notice = run.notice && (run.notice.failed || wait > 0) ? run.notice : null; // "tested a moment ago" is over when the wait is over
  const line = statusLine(run, notice, address);
  const lineColor = sending ? undefined
    : notice ? (notice.failed ? 'var(--color-danger-600)' : undefined)
    : run.result && address ? TONE_META[run.result.tone].color : undefined;

  // A button that turns busy loses the keyboard focus, so it is put back by hand: into the question when it opens, back to Send Test when there is no
  // question (or to the line that says why, when Send Test is off), and to the line that tells the result after a send
  const checking = run.phase === 'checking';
  useEffect(() => {
    if (checking) return; // the address is being read: the question, or the reason why not, comes next
    const askButton = askRef.current?.querySelector('button');
    if (asking) sendRef.current?.querySelector('button')?.focus();
    else if (focusNext.current === 'ask' && askButton && !askButton.disabled) askButton.focus();
    else if (focusNext.current) statusRef.current?.focus();
    focusNext.current = null;
  }, [asking, checking]);

  useEffect(() => {
    if (run.previewing || !previewPressed.current) return;
    previewPressed.current = false;
    // Only when it is really lost, and without a scroll: the reader may be at the mail already
    if (document.activeElement === document.body) previewRef.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [run.previewing]);

  const preview = () => {
    previewPressed.current = true;
    onPreview();
  };

  const ask = () => {
    focusNext.current = 'ask';
    onAsk();
  };

  const cancel = () => {
    focusNext.current = 'ask';
    onCancel();
  };

  const confirm = () => {
    if (askingTo === null) return;
    focusNext.current = 'status';
    onSend(askingTo);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!asking) return;
    if (e.key === 'Escape') cancel();
    if (e.key === 'Enter' && e.repeat) e.preventDefault(); // Enter still held from Send Test must not answer the question
  };

  return (
    <div className="testmail-action" onKeyDown={onKeyDown}>
      <ClawdMascot pose={mood.pose} size={5} accent={mood.color} className="testmail-action__clawd" />

      <div className="testmail-stack min-w-0">
        <div ref={statusRef} tabIndex={-1} role="status" data-off={asking || undefined} className="testmail-action__text rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ui-interactive)]">
          <p className="m-0 text-[length:var(--erp-text-panel)] font-bold leading-5 break-words text-[var(--color-text-primary)]" style={{ color: lineColor }}>{line.headline}</p>
          <p className="testmail-action__detail content-scrollbar m-0 text-[length:var(--erp-text-body)] leading-[18px] break-words text-[var(--color-text-secondary)]">{line.detail}</p>
        </div>
        <div id={questionId} data-off={!asking || undefined} className="testmail-action__text">
          <p className="m-0 text-[length:var(--erp-text-panel)] font-bold leading-5 break-words text-[var(--color-text-primary)]">
            Send the {jobLabel} test to {askingTo ?? address ?? 'the test address'} only?
          </p>
          <p className="m-0 text-[length:var(--erp-text-body)] leading-[18px] text-[var(--color-text-secondary)]">
            It is the real mail with real data. Nobody else gets it and nothing is saved.{beforeSend ? ` ${beforeSend}` : ''}
            {unsavedAddress && <strong className="text-[var(--color-warning-600)]"> The address you typed is not saved, so it is not used.</strong>}
          </p>
        </div>
      </div>

      <div className="testmail-stack testmail-action__buttons">
        <div data-off={asking || undefined} className="flex items-center gap-2">
          <span ref={previewRef} className="inline-flex">
            <ErpButton icon={<Eye size={14} aria-hidden="true" />} loading={run.previewing} onClick={preview} className="min-w-[96px]">Preview</ErpButton>
          </span>
          <span ref={askRef} className="inline-flex">
            <ErpButton
              className="erp-btn--risk-low min-w-[116px] tabular-nums"
              icon={wait > 0 ? <Hourglass size={14} aria-hidden="true" /> : <Send size={14} aria-hidden="true" />}
              loading={run.phase !== 'idle'}
              disabled={!address || wait > 0}
              title={wait > 0 ? 'Each mail can be tested once a minute' : 'Asks first, then sends the real mail to the test address only'}
              onClick={ask}
            >
              {sending ? 'Sending…' : wait > 0 ? `Wait ${wait} s` : 'Send Test'}
            </ErpButton>
          </span>
        </div>
        <div role="group" aria-label="Answer" aria-describedby={questionId} data-off={!asking || undefined} className="flex items-center gap-2">
          <span ref={sendRef} className="inline-flex">
            <ErpButton variant="primary" icon={<Send size={14} aria-hidden="true" />} onClick={confirm} className="min-w-[96px]">Send Test</ErpButton>
          </span>
          <ErpButton variant="ghost" onClick={cancel} className="min-w-[116px]">Cancel</ErpButton>
        </div>
      </div>
    </div>
  );
}
