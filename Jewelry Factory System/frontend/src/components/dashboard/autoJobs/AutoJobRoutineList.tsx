import { autoJobFacts } from '../../../config/autoJobFacts';
import type { AutoJobView } from '../../../types/autoJobs';
import { ClawdMascot } from './ClawdMascot';
import { jobStory, type JobDay } from './jobStory';
import './autoJobs.css';

interface AutoJobRoutineListProps {
  jobs: AutoJobView[];
  /** What the page knows about the day for this mail (time, scheduler, sent by hand) */
  dayOf: (jobId: string) => JobDay;
  selectedId: string;
  /** The status is being read again: the list dims */
  busy: boolean;
  onSelect: (jobId: string) => void;
}

/** "Mon to Fri, 08:00 and 09:00"; only the times for a mail whose days are not in config/autoJobFacts.ts */
const scheduleText = (job: AutoJobView): string => [autoJobFacts(job.id).days, job.times.join(' and ')].filter(Boolean).join(', ');

/** Left side of the page: every routine (auto job) with its state, in the same words as the panel on the right. A new job in config/autoJobs.json shows up here by itself. */
export function AutoJobRoutineList({ jobs, dayOf, selectedId, busy, onSelect }: AutoJobRoutineListProps) {
  return (
    <nav aria-label="Routines" aria-busy={busy} className="autojobs-routines content-scrollbar">
      <h2 className="autojobs-routines__title">Routines</h2>
      <ul className="autojobs-list">
        {jobs.map(job => {
          const story = jobStory(job, dayOf(job.id));
          return (
            <li key={job.id} className="min-w-0">
              <button type="button" aria-current={job.id === selectedId ? 'true' : undefined} onClick={() => onSelect(job.id)} className="autojobs-list__item">
                <ClawdMascot pose={story.pose} size={2} accent={story.color} />
                <span className="min-w-0 flex-1">
                  <span title={job.label} className="autojobs-list__name">{job.label.replace(/ Mail$/, '')}</span>
                  <span className="autojobs-list__when">{scheduleText(job)}</span>
                </span>
                <span className="autojobs-list__state" style={{ color: story.color }}>{story.short}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
