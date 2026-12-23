import { Mail } from 'lucide-react';
import type { AutoJobRunAction, AutoJobView, MailPreview, SilverPeek } from '../../../types/autoJobs';
import { TODAY_STATUS_META, fmtCountdown, fmtThaiDateTime } from './autoJobFormat';
import { JobRecipients } from './JobRecipients';
import { PipelineSteps } from './PipelineSteps';
import { SilverBahtTableSwitch } from './SilverBahtTableSwitch';
import { SilverRateManualRun } from './SilverRateManualRun';
import { silverManualLock } from './silverManualLock';

interface AutoJobCardProps {
  job: AutoJobView;
  /** Current time (epoch ms), ticked by the page so countdowns move */
  now: number;
  /** Manual buttons (really send / save now). Left out in the preview and for jobs without them. */
  manual?: {
    run: (jobId: string, action: AutoJobRunAction) => Promise<string>;
    peek: (jobId: string) => Promise<SilverPeek>;
    preview: (jobId: string) => Promise<MailPreview>;
  };
}

/** One job: status, step line, price and attempts, a one-line recipient summary (the full list opens on demand), the baht table switch and the manual run panel. */
export function AutoJobCard({ job, now, manual }: AutoJobCardProps) {
  const meta = TODAY_STATUS_META[job.status];
  const nextMs = job.nextAt ? Date.parse(job.nextAt) - now : null;
  const nextLabel = job.status === 'retrying' ? 'Next attempt' : 'Next run';
  const lock = silverManualLock(job.rounds); // the three run buttons open only when a round has trouble

  return (
    <section aria-label={job.label} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex items-center gap-2 min-w-0">
          <Mail size={16} aria-hidden="true" className="shrink-0 text-[var(--color-text-secondary)]" />
          <h2 className="m-0 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]">{job.label}</h2>
          <span className="text-[length:var(--erp-text-body)] text-[var(--color-text-tertiary)]">Daily {job.time} (Thailand time)</span>
        </div>
        <span role="status" className="inline-flex items-center gap-1.5 text-[length:var(--erp-text-body)] font-bold" style={{ color: meta.color }}>
          <span aria-hidden="true" className="inline-block rounded-full" style={{ width: 8, height: 8, background: meta.color }} />
          {meta.label}
        </span>
      </div>

      <PipelineSteps steps={job.steps} />

      <p className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]" style={{ minHeight: 20 }}>
        <span>Silver price <strong className="text-[var(--color-text-primary)]">{job.price == null ? '—' : `${job.price.toFixed(2)} USD/oz`}</strong></span>
        <span>Attempts today <strong className="text-[var(--color-text-primary)]">{job.attempts}</strong></span>
        {job.nextAt && nextMs != null && (
          <span>
            {nextLabel} <strong className="text-[var(--color-text-primary)]">{fmtThaiDateTime(job.nextAt)}</strong>
            <span className="text-[var(--color-text-tertiary)]"> · in {fmtCountdown(nextMs)}</span>
          </span>
        )}
        {job.message && (
          <span style={{ color: job.status === 'gave_up' || job.status === 'retrying' ? meta.color : undefined }}>{job.message}</span>
        )}
      </p>

      <JobRecipients recipients={job.recipients} />

      {/* Live page only (the sample preview has no backend to save to) */}
      {manual && <SilverBahtTableSwitch />}

      {manual && (
        <div className="border-t border-[var(--color-border-light)] pt-3">
          <SilverRateManualRun
            disabled={job.status === 'running' || job.status === 'disabled'}
            disabledReason={job.status === 'running' ? 'A run is working now.' : job.status === 'disabled' ? 'This job is disabled.' : undefined}
            locked={lock.locked}
            lockReason={lock.reason}
            recipientCount={job.recipients.length}
            onRun={action => manual.run(job.id, action)}
            onPeek={() => manual.peek(job.id)}
            onPreview={() => manual.preview(job.id)}
          />
        </div>
      )}
    </section>
  );
}
