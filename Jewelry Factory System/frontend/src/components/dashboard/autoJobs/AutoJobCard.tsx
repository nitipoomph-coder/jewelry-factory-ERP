import { useId, useState } from 'react';
import { ChevronDown, ChevronRight, Mail } from 'lucide-react';
import { ErpButton } from '../../ui/ErpButtons';
import type { AutoJobRunAction, AutoJobView, MailPreview, SilverPeek } from '../../../types/autoJobs';
import { FIELD_LABEL, RESULT_META, TODAY_STATUS_META, fmtCountdown, fmtThaiDateTime } from './autoJobFormat';
import { PipelineSteps } from './PipelineSteps';
import { SilverRateManualRun } from './SilverRateManualRun';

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

/** One job: status, step line, price and attempts, a one-line recipient summary (the full list opens on demand), and the manual run panel. */
export function AutoJobCard({ job, now, manual }: AutoJobCardProps) {
  const [showRecipients, setShowRecipients] = useState(false);
  const listId = useId();
  const meta = TODAY_STATUS_META[job.status];
  const nextMs = job.nextAt ? Date.parse(job.nextAt) - now : null;
  const nextLabel = job.status === 'retrying' ? 'Next attempt' : 'Next run';

  const total = job.recipients.length;
  const count = (result: 'accepted' | 'rejected' | 'not_sent') => job.recipients.filter(r => r.result === result).length;
  const summary = [
    { key: 'accepted', n: count('accepted'), label: 'accepted' },
    { key: 'rejected', n: count('rejected'), label: 'rejected' },
    { key: 'not_sent', n: count('not_sent'), label: 'not sent' },
  ].filter(part => part.n > 0);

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
      </p>

      <p className="m-0 text-[length:var(--erp-text-body)]" style={{ minHeight: 20, color: job.status === 'gave_up' || job.status === 'retrying' ? meta.color : 'var(--color-text-secondary)' }}>
        {job.message}
      </p>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]" style={{ minHeight: 32 }}>
        <span>
          <strong className="text-[var(--color-text-primary)]">{total}</strong> recipient{total === 1 ? '' : 's'}
          {summary.map(part => (
            <span key={part.key}>
              {' · '}
              <span className="font-semibold" style={{ color: RESULT_META[part.key as keyof typeof RESULT_META].color }}>{part.n} {part.label}</span>
            </span>
          ))}
        </span>
        {total > 0 && (
          <ErpButton
            variant="ghost"
            size="sm"
            aria-expanded={showRecipients}
            aria-controls={listId}
            icon={showRecipients ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
            onClick={() => setShowRecipients(v => !v)}
          >
            {showRecipients ? 'Hide list' : 'Show list'}
          </ErpButton>
        )}
      </div>

      {showRecipients && (
        <div id={listId} className="flex flex-col gap-2">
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
          <p className="m-0 text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">
            “Accepted” means the company mail server took the message. It does not show that the person opened it or that it reached the mailbox.
          </p>
        </div>
      )}

      {manual && (
        <div className="border-t border-[var(--color-border-light)] pt-3">
          <SilverRateManualRun
            disabled={job.status === 'running' || job.status === 'disabled'}
            disabledReason={job.status === 'running' ? 'A run is working now.' : job.status === 'disabled' ? 'This job is disabled.' : undefined}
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
