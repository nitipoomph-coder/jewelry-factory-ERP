import { Mail } from 'lucide-react';
import type { AutoJobRunAction, AutoJobView, SilverPeek } from '../../../types/autoJobs';
import { FIELD_LABEL, RESULT_META, TODAY_STATUS_META, fmtCountdown, fmtThaiDateTime } from './autoJobFormat';
import { PipelineSteps } from './PipelineSteps';
import { POSE_BY_STATUS } from './mascotSpeech';
import { SilverRateManualRun } from './SilverRateManualRun';

interface AutoJobCardProps {
  job: AutoJobView;
  /** Current time (epoch ms), ticked by the page so countdowns move */
  now: number;
  /** Manual buttons (really send / save now). Left out in the preview and for jobs without them. */
  manual?: {
    run: (jobId: string, action: AutoJobRunAction) => Promise<string>;
    peek: (jobId: string) => Promise<SilverPeek>;
  };
}

/** One job: status, step line, price and attempts, and what the mail server said for every address. */
export function AutoJobCard({ job, now, manual }: AutoJobCardProps) {
  const meta = TODAY_STATUS_META[job.status];
  const nextMs = job.nextAt ? Date.parse(job.nextAt) - now : null;
  const nextLabel = job.status === 'retrying' ? 'Next attempt' : 'Next run';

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

      <PipelineSteps steps={job.steps} pose={POSE_BY_STATUS[job.status]} accent={meta.color} />

      <p className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]" style={{ minHeight: 20 }}>
        <span>Silver price <strong className="text-[var(--color-text-primary)]">{job.price == null ? '—' : `${job.price.toFixed(2)} USD/oz`}</strong></span>
        <span>Attempts today <strong className="text-[var(--color-text-primary)]">{job.attempts}</strong></span>
        {job.nextAt && nextMs != null && (
          <span>
            {nextLabel} <strong className="text-[var(--color-text-primary)]">{fmtThaiDateTime(job.nextAt)}</strong>
            <span className="text-[var(--color-text-tertiary)]"> · in {fmtCountdown(nextMs)}</span>
          </span>
        )}
      </p>

      <p className="m-0 text-[length:var(--erp-text-body)]" style={{ color: job.status === 'gave_up' || job.status === 'retrying' ? meta.color : 'var(--color-text-secondary)' }}>
        {job.message}
      </p>

      <div className="overflow-auto">
        <table className="w-full border-collapse text-[length:var(--erp-text-body)]" style={{ minWidth: 520 }}>
          <caption className="sr-only">Recipients and the mail server answer</caption>
          <thead>
            <tr className="bg-[var(--color-table-header)] text-left text-[length:var(--erp-text-control)] text-[var(--color-text-primary)]">
              <th scope="col" className="px-3 py-2 font-bold">Recipient</th>
              <th scope="col" className="px-3 py-2 font-bold">Sent as</th>
              <th scope="col" className="px-3 py-2 font-bold">Mail server answer</th>
            </tr>
          </thead>
          <tbody>
            {job.recipients.map((r, i) => {
              const result = RESULT_META[r.result];
              return (
                <tr key={`${r.field}:${r.address}`} className={`border-b border-[var(--color-border-light)] ${i % 2 ? 'bg-[var(--color-table-row-alt)]' : ''}`}>
                  <td className="px-3 py-2">{r.address}</td>
                  <td className="px-3 py-2 text-[var(--color-text-secondary)]">{FIELD_LABEL[r.field]}</td>
                  <td className="px-3 py-2 font-semibold" style={{ color: result.color }}>{result.label}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {manual && (
        <SilverRateManualRun
          disabled={job.status === 'running' || job.status === 'disabled'}
          recipientCount={job.recipients.length}
          onRun={action => manual.run(job.id, action)}
          onPeek={() => manual.peek(job.id)}
        />
      )}
      <p className="m-0 text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">
        “Accepted” means the company mail server took the message. It does not show that the person opened it or that it reached the mailbox.
      </p>
    </section>
  );
}
