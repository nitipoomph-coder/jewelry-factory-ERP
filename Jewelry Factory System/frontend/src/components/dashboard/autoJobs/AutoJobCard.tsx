import { useState } from 'react';
import { Mail } from 'lucide-react';
import { ErpSegmentedControl } from '../../ui/ErpButtons';
import type { AutoJobRunAction, AutoJobView, MailPreview, SilverPeek } from '../../../types/autoJobs';
import { TODAY_STATUS_META, fmtCountdown, fmtThaiDateTime, focusRound } from './autoJobFormat';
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

/** One job: a round picker (08:00 / 09:00), the shown round's status, step line, price and attempts, a one-line recipient summary (the full list opens on demand), the baht table switch and the manual run panel. */
export function AutoJobCard({ job, now, manual }: AutoJobCardProps) {
  // Only one round is drawn; it follows the round that matters now until someone picks a round
  const [picked, setPicked] = useState<string | null>(null);
  const round = job.rounds.find(r => r.time === picked) ?? focusRound(job.rounds) ?? job;
  // Show the mail server answers of the latest round that sent; before any round sent, the shown round
  const sent = [...job.rounds].reverse().find(r => r.recipients.some(rc => rc.result !== 'not_sent'));
  const recipients = (sent ?? round).recipients;

  const meta = TODAY_STATUS_META[round.status];
  const nextMs = round.nextAt ? Date.parse(round.nextAt) - now : null;
  const nextLabel = round.status === 'retrying' ? 'Next attempt' : 'Next run';
  const lock = silverManualLock(job.rounds); // the three run buttons open only when a round has trouble

  return (
    <section aria-label={job.label} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Mail size={16} aria-hidden="true" className="shrink-0 text-[var(--color-text-secondary)]" />
        <h2 className="m-0 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]">{job.label}</h2>
        <span className="text-[length:var(--erp-text-body)] text-[var(--color-text-tertiary)]">Daily {job.times.join(' and ')} (Thailand time)</span>
        {job.rounds.length > 1 && (
          <div className="ml-auto">
            <ErpSegmentedControl
              ariaLabel="Round"
              value={round.time}
              onChange={setPicked}
              options={job.rounds.map(r => ({ value: r.time, label: `${r.time} round` }))}
            />
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-[var(--color-border-light)] pt-2">
        <h3 className="m-0 text-[length:var(--erp-text-body)] font-bold text-[var(--color-text-primary)]">{round.time} round</h3>
        <span role="status" className="inline-flex items-center gap-1.5 text-[length:var(--erp-text-body)] font-bold" style={{ color: meta.color }}>
          <span aria-hidden="true" className="inline-block rounded-full" style={{ width: 8, height: 8, background: meta.color }} />
          {meta.label}
        </span>
      </div>

      <PipelineSteps steps={round.steps} />

      <p className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]" style={{ minHeight: 20 }}>
        <span>Silver price <strong className="text-[var(--color-text-primary)]">{round.price == null ? '—' : `${round.price.toFixed(2)} USD/oz`}</strong></span>
        <span>Attempts today <strong className="text-[var(--color-text-primary)]">{round.attempts}</strong></span>
        {round.nextAt && nextMs != null && (
          <span>
            {nextLabel} <strong className="text-[var(--color-text-primary)]">{fmtThaiDateTime(round.nextAt)}</strong>
            <span className="text-[var(--color-text-tertiary)]"> · in {fmtCountdown(nextMs)}</span>
          </span>
        )}
        {round.message && (
          <span style={{ color: round.status === 'gave_up' || round.status === 'retrying' ? meta.color : undefined }}>{round.message}</span>
        )}
      </p>

      <JobRecipients recipients={recipients} />

      {/* Live page only (the sample preview has no backend to save to) */}
      {manual && <SilverBahtTableSwitch />}

      {manual && (
        <div className="border-t border-[var(--color-border-light)] pt-3">
          <SilverRateManualRun
            disabled={job.status === 'running' || job.status === 'disabled'}
            disabledReason={job.status === 'running' ? 'A run is working now.' : job.status === 'disabled' ? 'This job is disabled.' : undefined}
            locked={lock.locked}
            lockReason={lock.reason}
            recipientCount={recipients.length}
            onRun={action => manual.run(job.id, action)}
            onPeek={() => manual.peek(job.id)}
            onPreview={() => manual.preview(job.id)}
          />
        </div>
      )}
    </section>
  );
}
