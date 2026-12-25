import { useState } from 'react';
import { AlertTriangle, Maximize2 } from 'lucide-react';
import { ErpButton } from '../../ui/ErpButtons';
import { ClawdScene } from './ClawdScene';
import { MailPreviewDialog } from './MailPreviewDialog';
import { MailPreviewFrame } from './MailPreviewFrame';
import type { JobRun, Mood } from './testMailState';
import './testMail.css';

interface Scene extends Mood {
  headline: string;
  detail: string;
}

/** What the empty mail area shows: Clawd sleeps until Preview wakes it, then it reads the mail */
function sceneOf(run: JobRun): Scene {
  if (run.previewing) return { pose: 'reading', color: 'var(--color-info-600)', headline: 'Building the mail from real data…', detail: 'It reads live data now, so give it a few seconds.' };
  switch (run.previewProblem?.kind) {
    case 'failed': return { pose: 'failed', color: 'var(--color-danger-600)', headline: 'No preview', detail: run.previewProblem.text };
    case 'busy': return { pose: 'timing', color: 'var(--color-warning-600)', headline: 'This preview is being built already', detail: 'Press Preview again in a moment.' };
    case 'none': return { pose: 'shrug', color: 'var(--color-text-tertiary)', headline: 'This mail has no preview', detail: 'Send Test still works.' };
    default: return { pose: 'sleeping', color: 'var(--color-text-tertiary)', headline: 'No mail open', detail: 'Press Preview to see this mail as it would be sent now. It only reads, nothing is sent.' };
  }
}

/** The big area of the Test Mail page: the previewed mail in its frame, or Clawd while there is none */
export function TestMailViewer({ run }: { run: JobRun }) {
  const [large, setLarge] = useState(false);
  const { preview, previewing, previewProblem } = run;

  if (!preview) {
    return (
      <div className="testmail-viewer" aria-busy={previewing}>
        <ClawdScene {...sceneOf(run)} failed={!previewing && previewProblem?.kind === 'failed'} />
      </div>
    );
  }

  return (
    <div className="testmail-viewer testmail-viewer--mail" aria-busy={previewing}>
      <div className="flex items-center justify-between gap-3 py-1.5">
        <p className="m-0 min-w-0 truncate text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]" title={preview.mail.subject}>
          Subject: <strong className="text-[var(--color-text-primary)]">{preview.mail.subject}</strong>
        </p>
        <ErpButton variant="ghost" size="sm" icon={<Maximize2 size={14} aria-hidden="true" />} onClick={() => setLarge(true)}>Open Larger</ErpButton>
      </div>
      {previewProblem && (
        <p role="alert" className="m-0 flex items-start gap-2 pb-2 text-[length:var(--erp-text-body)] text-[var(--color-danger-600)]">
          <AlertTriangle size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">This is the earlier preview, a new one did not come: {previewProblem.text}</span>
        </p>
      )}
      {/* A new load is a new frame, so an old mail never stays behind */}
      <div key={preview.loadedAt} className={`flex min-h-0 flex-1 flex-col border-t border-[var(--color-border-light)] ${previewing ? 'opacity-50 pointer-events-none' : ''}`}>
        <MailPreviewFrame preview={preview.mail} />
      </div>
      {large && <MailPreviewDialog preview={preview.mail} onClose={() => setLarge(false)} />}
    </div>
  );
}
