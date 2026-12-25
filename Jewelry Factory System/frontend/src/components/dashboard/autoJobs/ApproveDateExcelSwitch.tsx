import { useEffect, useState } from 'react';
import { fetchExcelSwitch, setExcelSwitch, type ExcelSwitch } from '../../../services/approveMailOptionsAPI';
import { fmtThaiDateTime } from './autoJobFormat';
import { SchedulerSwitch } from './SchedulerSwitch';

/**
 * On/Off switch of the Excel file on the Approve Date mail (the BBC orders: Order, Cust, QTY). Every Approve Date mail from then on follows it
 * (the scheduled rounds, Run now, test mail). The Download Excel button does not depend on it. Saved on the backend machine; off until someone turns it on.
 */
export function ApproveDateExcelSwitch() {
  const [state, setState] = useState<ExcelSwitch | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchExcelSwitch(controller.signal)
      .then(value => { setState(value); setError(null); })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not read the Excel switch');
      });
    return () => controller.abort();
  }, []);

  const change = async (enabled: boolean) => {
    setState(await setExcelSwitch(enabled)); // a failure is shown by the switch itself
  };

  return (
    <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]" style={{ minHeight: 24 }}>
      {state && (
        <SchedulerSwitch
          enabled={state.enabled}
          onChange={change}
          option
          label="Excel file"
          askOn="Turn on? Every Approve Date mail from now on, the scheduled ones too, carries the Excel file of the BBC orders."
          askOff="Turn off? Every Approve Date mail from now on, the scheduled ones too, goes without the Excel file."
        />
      )}
      {state && (
        <span className="text-[var(--color-text-tertiary)]">
          Excel file of the BBC orders on the mail
          {state.changedAt ? ` · changed ${fmtThaiDateTime(state.changedAt)}${state.changedBy ? ` by ${state.changedBy}` : ''}` : ''}
        </span>
      )}
      {!state && !error && <span className="text-[var(--color-text-tertiary)]">Reading the Excel switch…</span>}
      {error && <span role="alert" style={{ color: 'var(--color-danger-600)' }}>{error}</span>}
    </p>
  );
}
