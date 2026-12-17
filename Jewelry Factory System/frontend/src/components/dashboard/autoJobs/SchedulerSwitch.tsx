import { useId, useRef, useState, type KeyboardEvent } from 'react';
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
  const labelId = useId();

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
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1" onKeyDown={onKeyDown}>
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
            width: 36,
            height: 20,
            padding: 0,
            background: enabled ? 'var(--color-ui-interactive)' : 'var(--color-ui-raised)',
            borderColor: enabled ? 'var(--color-ui-interactive)' : 'var(--color-border-strong)',
          }}
        >
          <span
            aria-hidden="true"
            className="absolute rounded-full motion-safe:transition-[left] duration-150"
            style={{
              top: 2,
              left: enabled ? 18 : 2,
              width: 14,
              height: 14,
              background: enabled ? 'var(--color-ui-on-interactive)' : 'var(--color-text-secondary)',
            }}
          />
        </button>
        <strong style={{ color: enabled ? 'var(--color-success-600)' : 'var(--color-danger-600)' }}>{enabled ? 'On' : 'Off'}</strong>
      </span>

      {target !== null && (
        <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--color-text-primary)]">
          <span>
            {target
              ? 'Turn the scheduler on? It sends the mail at the set time on this backend. Keep it on for one machine only.'
              : 'Turn the scheduler off? Nothing is sent automatically. A run that is working now will finish.'}
          </span>
          <ErpButton variant="primary" size="sm" loading={saving} onClick={() => void confirm()}>{target ? 'Turn On' : 'Turn Off'}</ErpButton>
          <ErpButton variant="ghost" size="sm" disabled={saving} onClick={cancel}>Cancel</ErpButton>
        </span>
      )}
      {error && <span role="alert" className="font-semibold" style={{ color: 'var(--color-danger-600)' }}>{error}</span>}
    </span>
  );
}
