import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Eye, MailCheck, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ErpButton } from '../../ui/ErpButtons';
import { autoJobFacts } from '../../../config/autoJobFacts';
import type { AutoJobRecipient, AutoJobView, MailPreview, RecipientField } from '../../../types/autoJobs';
import { getErrorMessage } from '../../../utils/errors';
import { FIELD_LABEL } from './autoJobFormat';
import { MailPreviewDialog } from './MailPreviewDialog';
import { peopleText } from './useHandRun';
import './jobPanel.css';

interface JobMailTabProps {
  job: AutoJobView;
  /** Builds the mail as it would be sent now; nothing is sent */
  onPreview?: () => Promise<MailPreview>;
  /** The Test Mail page opened on this mail; null for a user who cannot open it */
  testMailPath: string | null;
  /** The switch of this mail, if it has one */
  options?: ReactNode;
}

function Person({ person, asked }: { person: AutoJobRecipient; asked: boolean }) {
  return (
    <li className="job-people__one">
      {person.result === 'accepted' && <Check size={14} strokeWidth={2.75} aria-label="Accepted" className="shrink-0 text-[var(--color-success-600)]" />}
      {person.result === 'rejected' && <X size={14} strokeWidth={2.75} aria-label="Refused" className="shrink-0 text-[var(--color-danger-600)]" />}
      {person.result === 'not_sent' && asked && <span className="w-3.5 shrink-0" />}
      <span className="min-w-0 truncate" title={person.address}>{person.address}</span>
      {person.result === 'rejected' && <strong className="text-[var(--color-danger-600)]">refused</strong>}
      {person.result === 'not_sent' && asked && <span className="whitespace-nowrap text-[var(--color-text-tertiary)]">from the next mail</span>}
    </li>
  );
}

/** How this mail is made and who gets it: look at it, test it, its switch, and the readers with the answer of the mail server for the latest round */
export function JobMailTab({ job, onPreview, testMailPath, options }: JobMailTabProps) {
  const [preview, setPreview] = useState<MailPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const facts = autoJobFacts(job.id);
  const latest = [...job.rounds].reverse().find(r => r.recipients.some(p => p.result !== 'not_sent'));
  const people = (latest ?? job).recipients;
  const fields = (['to', 'cc', 'bcc'] as RecipientField[]).map(field => ({ field, list: people.filter(p => p.field === field) })).filter(g => g.list.length);

  const open = async () => {
    if (!onPreview) return;
    setPreviewing(true);
    setProblem(null);
    try {
      setPreview(await onPreview());
    } catch (err) {
      setProblem(getErrorMessage(err, 'Preview failed'));
    } finally {
      setPreviewing(false);
    }
  };

  // The button is off while the mail is built, so the browser forgets that it had the focus: it gets it back when the dialog is gone
  const shown = useRef(false);
  useEffect(() => {
    if (shown.current && !preview) rootRef.current?.querySelector<HTMLButtonElement>('[data-preview]')?.focus();
    shown.current = !!preview;
  }, [preview]);

  return (
    <div ref={rootRef} className="job-blocks">
      {(onPreview || testMailPath || options) && (
        <div className="job-actions">
          {onPreview && (
            <>
              <ErpButton data-preview icon={<Eye size={14} aria-hidden="true" />} loading={previewing} onClick={() => void open()}>Preview Mail</ErpButton>
              <p role="status" className="job-actions__text">{problem ? <span className="text-[var(--color-danger-600)]">{problem}</span> : `${facts.preview ?? 'Shows it as it would be sent now.'} Nothing is sent.`}</p>
            </>
          )}
          {testMailPath && (
            <>
              <Link to={testMailPath} className="erp-btn erp-btn--secondary erp-btn--md">
                <MailCheck size={14} aria-hidden="true" />
                <span className="erp-btn__label">Open Test Mail</span>
              </Link>
              <p className="job-actions__text">Opens the page that sends this mail to the test address only.</p>
            </>
          )}
          {options && <div className="job-option">{options}</div>}
        </div>
      )}

      <section aria-label="Who gets it">
        <h3 className="job-block__title">Who gets it{people.length > 0 && <span className="job-block__count">{peopleText(people.length)}</span>}</h3>
        {!fields.length && (
          <p className="m-0 text-[var(--color-text-secondary)]">{facts.readersPerGroup ? 'Each sales group has its own readers. They are listed under Run by Hand.' : 'No reader is set, or an address is wrong. Check config/autoJobs.json.'}</p>
        )}
        <div className="job-people">
          {fields.map(({ field, list }) => (
            <div key={field} className="job-people__group">
              <span className="job-people__field">{FIELD_LABEL[field]}</span>
              <ul className="job-people__list">{list.map(p => <Person key={p.address} person={p} asked={!!latest} />)}</ul>
            </div>
          ))}
        </div>
        {latest && (
          <p className="job-note job-people__legend">
            <Check size={12} strokeWidth={2.75} aria-hidden="true" className="inline align-[-1px] text-[var(--color-success-600)]" /> The company mail server took the {latest.time} mail for this address. It does not show that somebody read it.
          </p>
        )}
      </section>
      {preview && <MailPreviewDialog preview={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
