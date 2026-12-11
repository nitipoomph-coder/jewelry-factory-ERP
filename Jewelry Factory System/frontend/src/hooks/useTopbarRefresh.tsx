import { useEffect, useRef } from 'react';
import { RefreshCw } from 'lucide-react';
import { useSetTopbarActions } from '../contexts/TopbarActionContext';

/**
 * Puts the standard Refresh button in the Global Topbar while the page is mounted.
 * `onRefresh` may change on every render (the button always calls the latest one).
 * `busy` spins the icon and disables the button; `disabled` is for "nothing to refresh yet" (no spin).
 * Pages that already register their own Topbar button keep it; new pages use this hook.
 */
export function useTopbarRefresh(onRefresh: () => void, busy: boolean, disabled = false) {
  const setTopbarActions = useSetTopbarActions(); // dispatch only: the page does not re-render when the topbar changes
  const refreshRef = useRef(onRefresh);
  useEffect(() => {
    refreshRef.current = onRefresh;
  });

  useEffect(() => {
    setTopbarActions(
      <button
        type="button"
        onClick={() => refreshRef.current()}
        disabled={busy || disabled}
        className={`h-8 w-8 sm:h-9 sm:w-9 rounded-lg border-0 bg-transparent flex items-center justify-center text-[var(--color-text-secondary)] enabled:cursor-pointer enabled:hover:bg-[var(--color-surface-2)] enabled:hover:text-[var(--color-brand-600)] ${busy ? 'cursor-wait opacity-80' : 'disabled:cursor-not-allowed disabled:opacity-50'}`}
        title="Refresh Data"
        aria-label="Refresh Data"
      >
        <RefreshCw size={18} strokeWidth={1.75} aria-hidden="true" className={busy ? 'animate-spin text-[var(--color-brand-600)]' : ''} />
      </button>
    );
    return () => setTopbarActions(null);
  }, [setTopbarActions, busy, disabled]);
}
