import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Send } from 'lucide-react';
import { ErpButton } from '../../ui/ErpButtons';
import { fetchTestAddress, sendTestMail, setTestAddress, type TestAddress } from '../../../services/testMailAPI';
import type { AutoJobView } from '../../../types/autoJobs';
import { fmtThaiDateTime } from './autoJobFormat';

interface TestMailPanelProps {
  /** The jobs of the status: one Send Test button each */
  jobs: Pick<AutoJobView, 'id' | 'label'>[];
}

interface JobResult {
  tone: 'ok' | 'skipped' | 'error';
  text: string;
}

// A job can answer without sending a mail (status "skipped", e.g. nothing to report): only "ok" means a mail went out
const RESULT_META: Record<JobResult['tone'], { label: string; color: string }> = {
  ok: { label: 'Sent: ', color: 'var(--color-success-600)' },
  skipped: { label: 'Skipped: ', color: 'var(--color-text-secondary)' },
  error: { label: 'Not sent: ', color: 'var(--color-danger-600)' },
};

const FIELD_CLASS =
  'h-8 w-[min(300px,100%)] rounded-md border border-[var(--color-border-default)] bg-[var(--color-ui-surface)] px-2 text-[length:var(--erp-text-body)] text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-ui-interactive)] disabled:opacity-60';

// A job whose test sends more than one mail says so in the question
const MORE_THAN_ONE: Record<string, string> = {
  oldPending: ' It sends one mail per sales group that has orders, so several mails may arrive.',
};

/**
 * Test Mail (live page only): the one test address of every job, and a Send Test button per job.
 * A test mail is the same mail as the real one and goes ONLY to the test address: the one saved here, else "testTo" in the config file.
 * It writes nothing (no state, history, ledger, sent file or database row). Each Send Test asks first and names the address.
 */
export function TestMailPanel({ jobs }: TestMailPanelProps) {
  const [info, setInfo] = useState<TestAddress | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, JobResult>>({});
  const rowRefs = useRef<Record<string, HTMLLIElement | null>>({});
  const askRef = useRef<HTMLSpanElement>(null);
  const headingId = useId();
  const inputId = useId();
  const hintId = useId();

  useEffect(() => {
    const controller = new AbortController();
    fetchTestAddress(controller.signal)
      .then(value => { setInfo(value); setDraft(value.address ?? ''); setLoadError(null); })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setLoadError(err instanceof Error ? err.message : 'Could not read the test address');
      });
    return () => controller.abort();
  }, []);

  // Keyboard focus moves into the question when it opens
  useEffect(() => {
    if (asking !== null) askRef.current?.querySelector('button')?.focus();
  }, [asking]);

  const focusSendButton = (jobId: string) => {
    rowRefs.current[jobId]?.querySelector<HTMLButtonElement>('button[data-send-test]')?.focus();
  };

  const save = async (address: string) => {
    setSaving(true);
    setSaveError(null);
    setSavedNote(null);
    try {
      const next = await setTestAddress(address);
      setInfo(next);
      setDraft(next.address ?? '');
      setSavedNote(next.address ? 'Saved' : 'Cleared: the address in the config file is used');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save the test address');
    } finally {
      setSaving(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void save(draft.trim());
  };

  const cancel = () => {
    const jobId = asking;
    setAsking(null);
    if (jobId) focusSendButton(jobId);
  };

  const send = async (jobId: string) => {
    setSending(jobId);
    try {
      const result = await sendTestMail(jobId);
      setResults(prev => ({ ...prev, [jobId]: { tone: result.status === 'ok' ? 'ok' : 'skipped', text: result.message } }));
    } catch (err) {
      setResults(prev => ({ ...prev, [jobId]: { tone: 'error', text: err instanceof Error ? err.message : 'The test mail failed' } }));
    } finally {
      setSending(null);
      setAsking(null);
      setTimeout(() => focusSendButton(jobId), 0); // after the button is enabled again
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && asking !== null && sending === null) cancel();
  };

  const effective = info?.effective ?? null;
  const unchanged = draft.trim().toLowerCase() === (info?.address ?? '');

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2 min-w-0" onKeyDown={onKeyDown}>
      <h2 id={headingId} className="m-0 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]">Test Mail</h2>

      <p className="m-0 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]" style={{ minHeight: 20 }}>
        {!info && !loadError && <span className="text-[var(--color-text-tertiary)]">Reading the test address…</span>}
        {loadError && <span role="alert" style={{ color: 'var(--color-danger-600)' }}>{loadError}</span>}
        {info && effective && (
          <>
            Test mails go only to <strong className="text-[var(--color-text-primary)]">{effective}</strong>
            <span className="text-[var(--color-text-tertiary)]">
              {info.source === 'page'
                ? ` · set on this page${info.changedBy ? ` by ${info.changedBy}` : ''}${info.changedAt ? `, ${fmtThaiDateTime(info.changedAt)}` : ''}`
                : ' · from "testTo" in the config file'}
            </span>
          </>
        )}
        {info && !effective && (
          <strong style={{ color: 'var(--color-danger-600)' }}>No test address yet: save one below. Send Test is off until then.</strong>
        )}
      </p>

      <form onSubmit={onSubmit} className="flex flex-wrap items-center gap-2">
        <label htmlFor={inputId} className="text-[length:var(--erp-text-control)] font-semibold text-[var(--color-text-secondary)]">Test Address</label>
        <input
          id={inputId}
          type="email"
          inputMode="email"
          autoComplete="email"
          spellCheck={false}
          placeholder={info?.configTo ?? 'name@clljewelry.com'}
          value={draft}
          onChange={e => { setDraft(e.target.value); setSaveError(null); setSavedNote(null); }}
          aria-describedby={hintId}
          disabled={!info || saving}
          className={FIELD_CLASS}
        />
        <ErpButton type="submit" variant="secondary" size="sm" loading={saving} disabled={!info || unchanged}>Save</ErpButton>
        {info?.address && (
          <ErpButton variant="ghost" size="sm" disabled={saving} onClick={() => void save('')}>Use Config Address</ErpButton>
        )}
        <span id={hintId} className="text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">One company address only. Empty = the config file&apos;s address.</span>
        {saveError && <span role="alert" className="font-semibold" style={{ color: 'var(--color-danger-600)' }}>{saveError}</span>}
        {savedNote && <span role="status" className="font-semibold" style={{ color: 'var(--color-success-600)' }}>{savedNote}</span>}
      </form>

      <ul className="m-0 p-0 list-none flex flex-col" aria-label="Send a test mail per job">
        {jobs.map(job => {
          const result = results[job.id];
          const busy = sending === job.id;
          return (
            <li
              key={job.id}
              ref={el => { rowRefs.current[job.id] = el; }}
              className="relative flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 border-0 border-b border-solid border-[var(--color-border-light)] text-[length:var(--erp-text-body)]"
            >
              <span className="min-w-[180px] font-semibold text-[var(--color-text-primary)]">{job.label}</span>
              <span role="status" className="flex-1 min-w-0 break-words">
                {result && (
                  <span style={{ color: result.tone === 'error' ? 'var(--color-danger-600)' : 'var(--color-text-secondary)' }}>
                    <strong style={{ color: RESULT_META[result.tone].color }}>{RESULT_META[result.tone].label}</strong>
                    {result.text}
                  </span>
                )}
              </span>
              <ErpButton
                data-send-test
                variant="secondary"
                size="sm"
                icon={<Send size={14} aria-hidden="true" />}
                loading={busy}
                disabled={!effective || (sending !== null && !busy)}
                aria-expanded={asking === job.id}
                onClick={() => setAsking(asking === job.id ? null : job.id)}
              >
                Send Test
              </ErpButton>

              {/* The question floats under the row, so opening it never pushes the page down */}
              {asking === job.id && effective && (
                <span
                  ref={askRef}
                  role="group"
                  aria-label={`Send a test mail of ${job.label}`}
                  className="absolute right-0 top-full z-20 mt-1 flex w-max max-w-[min(440px,90vw)] flex-wrap items-center gap-x-3 gap-y-2 border border-[var(--color-border-strong)] bg-[var(--color-ui-surface)] p-3 text-[var(--color-text-primary)]"
                >
                  <span>
                    Send the {job.label} test mail to <strong>{effective}</strong> only? It is the same mail as the real one; nobody else gets it and nothing is saved.
                    {MORE_THAN_ONE[job.id] ?? ''}
                  </span>
                  <ErpButton variant="primary" size="sm" loading={busy} onClick={() => void send(job.id)}>Send</ErpButton>
                  <ErpButton variant="ghost" size="sm" disabled={busy} onClick={cancel}>Cancel</ErpButton>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
