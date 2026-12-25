import { useEffect, useState } from 'react';
import { fetchBahtTableSwitch, setBahtTableSwitch, type BahtTableSwitch } from '../../../services/silverMailOptionsAPI';
import { fmtThaiDateTime } from './autoJobFormat';
import { SchedulerSwitch } from './SchedulerSwitch';

/**
 * On/Off switch of the THB per kilo table in the silver rate mail. Every silver mail from then on follows it (the scheduled rounds, Run now, test mail, Preview).
 * Saved on the backend machine; the database save is not changed by it.
 */
export function SilverBahtTableSwitch() {
  const [state, setState] = useState<BahtTableSwitch | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchBahtTableSwitch(controller.signal)
      .then(value => { setState(value); setError(null); })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not read the baht table switch');
      });
    return () => controller.abort();
  }, []);

  const change = async (enabled: boolean) => {
    setState(await setBahtTableSwitch(enabled)); // a failure is shown by the switch itself
  };

  return (
    <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]" style={{ minHeight: 24 }}>
      {state && (
        <SchedulerSwitch
          enabled={state.enabled}
          onChange={change}
          option
          label="Baht table"
          askOn="Turn on? Every silver mail from now on, the scheduled ones too, has the THB/KG table."
          askOff="Turn off? Every silver mail from now on, the scheduled ones too, goes without the THB/KG table."
        />
      )}
      {state && (
        <span className="text-[var(--color-text-tertiary)]">
          THB/KG table under the price in the mail
          {state.changedAt ? ` · changed ${fmtThaiDateTime(state.changedAt)}${state.changedBy ? ` by ${state.changedBy}` : ''}` : ''}
        </span>
      )}
      {!state && !error && <span className="text-[var(--color-text-tertiary)]">Reading the baht table switch…</span>}
      {error && <span role="alert" style={{ color: 'var(--color-danger-600)' }}>{error}</span>}
    </p>
  );
}
