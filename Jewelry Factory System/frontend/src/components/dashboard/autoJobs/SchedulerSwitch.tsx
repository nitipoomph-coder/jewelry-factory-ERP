import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { ErpButton } from '../../ui/ErpButtons';

interface SchedulerSwitchProps {
  /** The state in effect now (from the status API) */
  enabled: boolean;
  /** Saves the new state on the backend; rejects with a message when it fails */
  onChange: (enabled: boolean) => Promise<void>;
}

/**
 * Scheduler On/Off switch. A click does not change anything yet: it asks for a confirmation first.
 * While saving the switch is busy; a failure is written next to it and the old state stays.
 */
export function SchedulerSwitch({ enabled, onChange }: SchedulerSwitchProps) {
  const [target, setTarget] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const switchRef = useRef<HTMLButtonElement>(null);
  const askRef = useRef<HTMLSpanElement>(null);
  const labelId = useId();

  // Keyboard focus moves into the question when it opens
  useEffect(() => {
    if (target !== null) askRef.current?.querySelector('button')?.focus();
  }, [target]);

  const cancel = () => {
    setTarget(null);
    switchRef.current?.focus();
  };

  const confirm = async () => {
    if (target === null) return;
    setSaving(true);
    setError(null);
    try {
      await onChange(target);
      setTarget(null);
      switchRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the scheduler');
    } finally {
      setSaving(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && target !== null && !saving) cancel();
  };

  return (
    <span className="relative inline-flex items-center gap-x-3" onKeyDown={onKeyDown}>
      <span className="inline-flex items-center gap-2">
        <span id={labelId}>Scheduler</span>
        <button
          ref={switchRef}
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-labelledby={labelId}
          aria-busy={saving}
          disabled={saving}
          onClick={() => { setError(null); setTarget(!enabled); }}
          className="relative shrink-0 rounded-full border cursor-pointer disabled:cursor-wait disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ui-interactive)]"
          style={{
            width: 44,
            height: 24, // hit area of at least 24px
            padding: 0,
            background: enabled ? 'var(--color-ui-interactive)' : 'var(--color-ui-raised)',
            borderColor: enabled ? 'var(--color-ui-interactive)' : 'var(--color-border-strong)',
          }}
        >
          <span
            aria-hidden="true"
            className="absolute rounded-full motion-safe:transition-[left] duration-150"
            style={{
              top: 3,
              left: enabled ? 23 : 3,
              width: 16,
              height: 16,
              background: enabled ? 'var(--color-ui-on-interactive)' : 'var(--color-text-secondary)',
            }}
          />
        </button>
        <strong style={{ color: enabled ? 'var(--color-success-600)' : 'var(--color-danger-600)' }}>{enabled ? 'On' : 'Off'}</strong>
      </span>

      {/* The question floats under the switch, so opening it never pushes the page down */}
      {target !== null && (
        <span
          ref={askRef}
          role="group"
          aria-label={target ? 'Turn the scheduler on' : 'Turn the scheduler off'}
          className="absolute right-0 top-full z-20 mt-2 flex w-max max-w-[min(420px,90vw)] flex-wrap items-center gap-x-3 gap-y-2 border border-[var(--color-border-strong)] bg-[var(--color-ui-surface)] p-3 text-[var(--color-text-primary)]"
        >
          <span>
            {target
              ? 'Turn on? It sends the mail at the set time from this machine only.'
              : 'Turn off? Nothing is sent automatically. A run that is working now will finish.'}
          </span>
          <ErpButton variant="primary" size="sm" loading={saving} onClick={() => void confirm()}>{target ? 'Turn On' : 'Turn Off'}</ErpButton>
          <ErpButton variant="ghost" size="sm" disabled={saving} onClick={cancel}>Cancel</ErpButton>
        </span>
      )}
      {error && <span role="alert" className="absolute right-0 top-full z-20 mt-2 w-max max-w-[min(420px,90vw)] border border-[var(--color-border-strong)] bg-[var(--color-ui-surface)] p-3 font-semibold" style={{ color: 'var(--color-danger-600)' }}>{error}</span>}
    </span>
  );
}
