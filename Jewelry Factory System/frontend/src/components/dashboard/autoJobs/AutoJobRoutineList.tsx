import type { AutoJobView } from '../../../types/autoJobs';
import { TODAY_STATUS_META } from './autoJobFormat';
import { ClawdMascot } from './ClawdMascot';
import { POSE_BY_STATUS } from './mascotSpeech';
import './autoJobs.css';

interface AutoJobRoutineListProps {
  jobs: AutoJobView[];
  selectedId: string;
  onSelect: (jobId: string) => void;
}

/** Left side of the page: every routine (auto job) with its status. A new job in config/autoJobs.json shows up here by itself. */
export function AutoJobRoutineList({ jobs, selectedId, onSelect }: AutoJobRoutineListProps) {
  return (
    <nav aria-label="Routines" className="flex flex-col gap-1 min-w-0">
      <h2 className="m-0 px-2 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]">Routines</h2>
      <ul className="autojobs-list m-0 p-0 list-none flex flex-col">
        {jobs.map(job => {
          const meta = TODAY_STATUS_META[job.status];
          const selected = job.id === selectedId;
          return (
            <li key={job.id} className="min-w-0">
              <button
                type="button"
                aria-current={selected ? 'true' : undefined}
                onClick={() => onSelect(job.id)}
                className={`autojobs-list__item flex w-full items-center gap-3 px-2 py-2 text-left border-0 border-b border-solid border-[var(--color-border-light)] cursor-pointer text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-ui-interactive)] ${selected ? 'bg-[var(--color-ui-raised)]' : 'bg-transparent hover:bg-[var(--color-table-row-alt)]'}`}
              >
                <ClawdMascot pose={POSE_BY_STATUS[job.status]} size={2} accent={meta.color} />
                <span className="min-w-0 flex-1 flex flex-col leading-tight">
                  <span className={`truncate text-[length:var(--erp-text-body)] ${selected ? 'font-bold' : 'font-semibold'}`}>{job.label}</span>
                  <span className="truncate text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">Daily {job.times.join(' · ')}</span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1.5 text-[length:var(--erp-text-control)] font-bold" style={{ color: meta.color }}>
                  <span aria-hidden="true" className="inline-block rounded-full" style={{ width: 8, height: 8, background: meta.color }} />
                  {meta.label}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
