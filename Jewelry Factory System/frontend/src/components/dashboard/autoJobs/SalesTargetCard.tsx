import { Mail } from 'lucide-react';
import type { AutoJobRunAction, AutoJobView, MailPreview, SalesTargetPeek } from '../../../types/autoJobs';
import { TODAY_STATUS_META, fmtCountdown, fmtMoney, fmtThaiDateTime, fmtThaiDay, fmtWhole } from './autoJobFormat';
import { JobRecipients } from './JobRecipients';
import { PipelineSteps } from './PipelineSteps';
import { SalesTargetManualRun } from './SalesTargetManualRun';

interface SalesTargetCardProps {
  job: AutoJobView;
  /** Current time (epoch ms), ticked by the page so countdowns move */
  now: number;
  /** Run now panel (really sends now, preview, sales check). Left out in the preview. */
  manual?: {
    run: (jobId: string, action: AutoJobRunAction) => Promise<string>;
    peek: (jobId: string) => Promise<SalesTargetPeek>;
    preview: (jobId: string) => Promise<MailPreview>;
  };
}

/** Sales Target job: status, step line, the figures of the latest run, a one-line recipient summary, and the Run now panel. One run a day (Friday), so one round. */
export function SalesTargetCard({ job, now, manual }: SalesTargetCardProps) {
  const meta = TODAY_STATUS_META[job.status];
  const nextMs = job.nextAt ? Date.parse(job.nextAt) - now : null;
  const sales = job.rounds[0]?.sales ?? null;
  const running = job.status === 'running';
  const idle = job.status === 'idle'; // not a Friday: no attempts to count and no countdown to a run days away

  return (
    <section aria-label={job.label} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex items-center gap-2 min-w-0">
          <Mail size={16} aria-hidden="true" className="shrink-0 text-[var(--color-text-secondary)]" />
          <h2 className="m-0 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]">{job.label}</h2>
          <span className="text-[length:var(--erp-text-body)] text-[var(--color-text-tertiary)]">Every Friday {job.time} (Thailand time)</span>
        </div>
        <span role="status" className="inline-flex items-center gap-1.5 text-[length:var(--erp-text-body)] font-bold" style={{ color: meta.color }}>
          <span aria-hidden="true" className="inline-block rounded-full" style={{ width: 8, height: 8, background: meta.color }} />
          {meta.label}
        </span>
      </div>

      <PipelineSteps steps={job.steps} />

      <p className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]" style={{ minHeight: 20 }}>
        {sales && (
          <>
            <span>Target <strong className="text-[var(--color-text-primary)]">{fmtMoney(sales.target)} $</strong></span>
            <span>Achieved <strong className="text-[var(--color-text-primary)]">{fmtMoney(sales.achieved)} $</strong></span>
            <span>Amount to achieve Target <strong className="text-[var(--color-text-primary)]">{fmtMoney(sales.remaining)} $</strong></span>
            <span>% to Target <strong className="text-[var(--color-text-primary)]">{fmtWhole(sales.percent)} %</strong></span>
            <span className="text-[var(--color-text-tertiary)]">{fmtThaiDay(sales.from)} – {fmtThaiDay(sales.to)}</span>
          </>
        )}
        {!idle && <span>Attempts today <strong className="text-[var(--color-text-primary)]">{job.attempts}</strong></span>}
        {job.nextAt && nextMs != null && (
          <span>
            {job.status === 'retrying' ? 'Next attempt' : 'Next run'} <strong className="text-[var(--color-text-primary)]">{fmtThaiDateTime(job.nextAt)}</strong>
            {!idle && <span className="text-[var(--color-text-tertiary)]"> · in {fmtCountdown(nextMs)}</span>}
          </span>
        )}
        {job.message && (
          <span style={{ color: job.status === 'gave_up' || job.status === 'retrying' ? meta.color : undefined }}>{job.message}</span>
        )}
      </p>

      <JobRecipients recipients={job.recipients} />

      {manual && (
        <div className="border-t border-[var(--color-border-light)] pt-3">
          <SalesTargetManualRun
            disabled={running || !job.enabled}
            disabledReason={running ? 'A run is working now.' : !job.enabled ? 'This job is disabled.' : undefined}
            recipientCount={job.recipients.length}
            onRun={() => manual.run(job.id, 'mail')}
            onPeek={() => manual.peek(job.id)}
            onPreview={() => manual.preview(job.id)}
          />
        </div>
      )}
    </section>
  );
}
