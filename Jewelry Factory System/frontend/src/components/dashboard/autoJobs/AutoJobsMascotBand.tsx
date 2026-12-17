import type { AutoJobsStatus } from '../../../types/autoJobs';
import { TODAY_STATUS_META, fmtThaiTime } from './autoJobFormat';
import { ClawdMascot } from './ClawdMascot';
import { SchedulerSwitch } from './SchedulerSwitch';
import { leadJob, mascotLine } from './mascotSpeech';
import './autoJobs.css';

interface AutoJobsMascotBandProps {
  status: AutoJobsStatus;
  /** Current time (epoch ms), ticked by the page so the Thai clock moves */
  now: number;
  /** Saves the Scheduler On/Off switch. Left out in the preview, where the state is shown as text only. */
  onSchedulerChange?: (enabled: boolean) => Promise<void>;
}

/** Top of the page, one flat row: Clawd shows the state of the lead job in a pose and says it in one sentence; the facts sit at the right. */
export function AutoJobsMascotBand({ status, now, onSchedulerChange }: AutoJobsMascotBandProps) {
  const line = mascotLine(status.jobs, status.schedulerEnabled);
  const lead = leadJob(status.jobs);
  const accent = !status.schedulerEnabled || !lead ? 'var(--color-text-tertiary)' : TODAY_STATUS_META[lead.status].color;

  return (
    <section aria-label="Auto Jobs summary" className="autojobs-band flex flex-wrap items-center gap-x-4 gap-y-2 pb-2 border-b border-[var(--color-border-light)]">
      <ClawdMascot pose={line.pose} size={5} accent={accent} />
      <div className="flex-1 min-w-0 flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <p role="status" className="m-0 min-w-0 flex-[1_1_320px] text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)] leading-snug">
          {line.text}
        </p>
        <p className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]">
          {onSchedulerChange
            ? <SchedulerSwitch enabled={status.schedulerEnabled} onChange={onSchedulerChange} />
            : <span>Scheduler <strong style={{ color: status.schedulerEnabled ? 'var(--color-success-600)' : 'var(--color-danger-600)' }}>{status.schedulerEnabled ? 'On' : 'Off'}</strong></span>}
          <span>Thailand time <strong className="text-[var(--color-text-primary)]">{fmtThaiTime(now)}</strong></span>
          <span>Jobs <strong className="text-[var(--color-text-primary)]">{status.jobs.length}</strong></span>
        </p>
      </div>
    </section>
  );
}
