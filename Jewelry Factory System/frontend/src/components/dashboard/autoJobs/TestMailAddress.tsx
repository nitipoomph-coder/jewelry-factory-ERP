import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ErpButton } from '../../ui/ErpButtons';
import { setTestAddress, type TestAddress } from '../../../services/testMailAPI';
import { getErrorMessage } from '../../../utils/errors';
import { fmtThaiDateTime } from './autoJobFormat';
import './testMail.css';

interface TestMailAddressProps {
  /** null until it was read once */
  info: TestAddress | null;
  /** Why the address could not be read; the last known one stays on the page */
  error: string | null;
  loading: boolean;
  /** The text in the field while it differs from the saved address; null = not edited */
  draft: string | null;
  onDraft: (draft: string | null) => void;
  onSaved: (info: TestAddress) => void;
  onRetry: () => void;
}

const FIELD_CLASS =
  'h-8 min-w-0 max-w-[300px] flex-[1_1_220px] rounded-md border border-[var(--color-border-default)] bg-[var(--color-ui-surface)] px-2 text-[length:var(--erp-text-body)] text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-ui-interactive)] disabled:opacity-60 read-only:opacity-60';

/** Where the address comes from: who set it on this page and when, or the config file */
function sourceText(info: TestAddress): string {
  if (info.source !== 'page') return 'from "testTo" in the config file';
  return `set on this page${info.changedBy ? ` by ${info.changedBy}` : ''}${info.changedAt ? `, ${fmtThaiDateTime(info.changedAt)}` : ''}`;
}

/** Top of the Test Mail page: the one address every test goes to, the field to change it, and what a test mail is. Always visible. */
export function TestMailAddress({ info, error, loading, draft, onDraft, onSaved, onRetry }: TestMailAddressProps) {
  const [saving, setSaving] = useState<'save' | 'clear' | null>(null);
  const [answer, setAnswer] = useState<{ ok: boolean; text: string } | null>(null);
  const inputId = useId();
  const hintId = useId();
  const hintRef = useRef<HTMLSpanElement>(null);

  // Save and Clear turn busy and lose the keyboard focus, so it goes to the line that tells the answer (a press of Enter in the field keeps it there)
  useEffect(() => {
    if (saving === null && answer && document.activeElement === document.body) hintRef.current?.focus({ preventScroll: true });
  }, [saving, answer]);

  const effective = info?.effective ?? null;
  const unsaved = draft !== null;

  const save = async (address: string) => {
    setSaving(address ? 'save' : 'clear');
    setAnswer(null);
    try {
      const next = await setTestAddress(address);
      onSaved(next);
      onDraft(null);
      setAnswer({ ok: true, text: next.address ? 'Saved' : next.effective ? 'Cleared. The address in the config file is used.' : 'Cleared. There is no test address now.' });
    } catch (err) {
      setAnswer({ ok: false, text: getErrorMessage(err, 'Could not save the test address') });
    } finally {
      setSaving(null);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (draft !== null) void save(draft.trim());
  };

  const onType = (text: string) => {
    setAnswer(null);
    onDraft(text.trim().toLowerCase() === (info?.address ?? '') ? null : text);
  };

  return (
    <section aria-label="Test address" className="testmail-address flex flex-col gap-2 pb-3 border-b border-[var(--color-border-light)]">
      <p className="testmail-address__line m-0 text-[length:var(--erp-text-panel)] leading-5 text-[var(--color-text-secondary)]">
        {error ? (
          <span role="alert" className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--color-danger-600)]">
            <strong>{error}</strong>
            {/* As tall as the line: the button must not push the page down */}
            <ErpButton size="sm" loading={loading} onClick={onRetry} className="-my-1">Try Again</ErpButton>
          </span>
        ) : !info ? (
          <span className="text-[var(--color-text-tertiary)]">Reading the test address…</span>
        ) : effective ? (
          <>
            Test mails go only to <strong className="break-all text-[var(--color-text-primary)]">{effective}</strong>
            <span className="text-[length:var(--erp-text-body)] text-[var(--color-text-tertiary)]"> · {sourceText(info)}</span>
          </>
        ) : (
          <strong className="text-[var(--color-danger-600)]">No test address yet. Save one here, Send Test is off until then.</strong>
        )}
      </p>

      {/* noValidate: the server checks the address and says what is wrong, in the line next to the field */}
      <form noValidate onSubmit={onSubmit} className="flex flex-wrap items-center gap-2">
        <label htmlFor={inputId} className="sr-only">Test address</label>
        <input
          id={inputId}
          type="email"
          inputMode="email"
          autoComplete="email"
          spellCheck={false}
          placeholder={info?.configTo ?? 'name@clljewelry.com'}
          value={draft ?? info?.address ?? ''}
          onChange={e => onType(e.target.value)}
          aria-describedby={hintId}
          disabled={!info}
          readOnly={saving !== null}
          className={FIELD_CLASS}
        />
        <ErpButton type="submit" loading={saving === 'save'} disabled={!info || !unsaved || !draft?.trim() || saving !== null}>Save</ErpButton>
        <ErpButton variant="ghost" loading={saving === 'clear'} disabled={!info?.address || saving !== null} title="Forget this address and use the one in the config file" onClick={() => void save('')}>Clear</ErpButton>
        <span ref={hintRef} id={hintId} role="status" tabIndex={-1} className="min-h-5 rounded-sm text-[length:var(--erp-text-body)] leading-5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ui-interactive)]">
          {answer ? (
            <strong className={answer.ok ? 'text-[var(--color-success-600)]' : 'text-[var(--color-danger-600)]'}>{answer.text}</strong>
          ) : unsaved ? (
            <strong className="text-[var(--color-warning-600)]">Not saved yet{effective ? `, Send Test still uses ${effective}` : ''}</strong>
          ) : (
            <span className="text-[var(--color-text-tertiary)]">One company address</span>
          )}
        </span>
      </form>

      <p className="m-0 text-[length:var(--erp-text-body)] leading-5 text-[var(--color-text-secondary)]">
        <strong className="text-[var(--color-text-primary)]">Real data, not a sample.</strong> Each mail is built the moment you press. Only the test address gets it, and nothing is saved.
      </p>
    </section>
  );
}
