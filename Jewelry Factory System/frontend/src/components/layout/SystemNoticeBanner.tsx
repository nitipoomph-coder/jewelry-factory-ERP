import { useEffect, useState } from 'react';
import { FlaskConical } from 'lucide-react';
import { fetchSystemNotice, type SystemNotice } from '../../services/systemNoticeAPI';

const REFRESH_MS = 5 * 60 * 1000;

/** Strip under the topbar: tells every non-admin user that data testing is in progress. Admin never gets it. */
export default function SystemNoticeBanner() {
  const [notice, setNotice] = useState<SystemNotice | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const next = await fetchSystemNotice(controller.signal);
        if (!controller.signal.aborted) setNotice(next);
      } catch {
        // The banner is optional: a failed read leaves the page as it is
      }
    };
    void load();
    const id = setInterval(() => void load(), REFRESH_MS);
    return () => {
      controller.abort();
      clearInterval(id);
    };
  }, []);

  if (!notice || !notice.active) return null;

  return (
    <div
      role="status"
      className="no-print flex shrink-0 items-center gap-2 px-3 py-1.5 bg-[var(--color-ui-surface)] text-[var(--color-text-primary)] text-[length:var(--erp-text-body)] border-b-2"
      style={{ borderBottomColor: 'var(--color-warning-600)' }}
    >
      <FlaskConical size={16} aria-hidden="true" className="shrink-0" style={{ color: 'var(--color-warning-600)' }} />
      <span><strong style={{ color: 'var(--color-warning-600)' }}>Testing in progress:</strong> {notice.message}</span>
    </div>
  );
}
