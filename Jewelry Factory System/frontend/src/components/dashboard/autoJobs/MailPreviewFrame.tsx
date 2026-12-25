import type { MailPreview } from '../../../types/autoJobs';

/**
 * The mail itself and the line under it, the same in the preview dialog and on the Test Mail page. Fills a flex column.
 * The mail page sits in a sandboxed frame (no scripts, no links that open), so nothing in it can touch the app.
 */
export function MailPreviewFrame({ preview }: { preview: MailPreview }) {
  return (
    <>
      <iframe title="Mail preview" sandbox="" srcDoc={preview.html} className="flex-1 min-h-0 w-full border-0 bg-[var(--color-product-canvas)]" />
      <p className="m-0 px-4 py-2 border-t border-[var(--color-border-light)] text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">
        Built from real data at {preview.nowThai} Thai time. Nothing was sent or saved. Attached files are not shown, and Outlook may draw small details differently.
      </p>
    </>
  );
}
