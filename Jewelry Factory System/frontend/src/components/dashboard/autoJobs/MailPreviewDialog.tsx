import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { ErpButton } from '../../ui/ErpButtons';
import type { MailPreview } from '../../../types/autoJobs';
import './autoJobs.css';

interface MailPreviewDialogProps {
  preview: MailPreview;
  onClose: () => void;
}

/**
 * The mail as it would be sent now, in a modal dialog. The mail page sits in a sandboxed frame (no scripts), so nothing in it can touch the app.
 * It is a browser view: Outlook draws a few things differently (for example square corners).
 */
export function MailPreviewDialog({ preview, onClose }: MailPreviewDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      className="autojobs-preview"
      aria-label="Mail preview"
      onClose={onClose}
      onClick={e => { if (e.target === ref.current) ref.current?.close(); }}
    >
      <div className="flex items-start justify-between gap-3 px-4 pt-3 pb-2 border-b border-[var(--color-border-light)]">
        <div className="min-w-0">
          <h2 className="m-0 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]">Mail preview</h2>
          <p className="m-0 mt-1 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)] break-words">
            Subject: <strong className="text-[var(--color-text-primary)]">{preview.subject}</strong>
          </p>
        </div>
        <ErpButton variant="ghost" size="sm" icon={<X size={14} aria-hidden="true" />} onClick={() => ref.current?.close()}>Close</ErpButton>
      </div>
      <iframe title="Mail preview" sandbox="" srcDoc={preview.html} className="flex-1 min-h-0 w-full border-0" />
      <p className="m-0 px-4 py-2 border-t border-[var(--color-border-light)] text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">
        Nothing was sent or saved. Price read at {preview.nowThai} Thai time; the charts show the database as it is now. This is a browser view, so Outlook may draw small details differently.
      </p>
    </dialog>
  );
}
