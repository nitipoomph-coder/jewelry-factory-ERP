import { useId, type ReactNode } from 'react';
import { CircleCheck, CircleMinus, CircleX, RefreshCw } from 'lucide-react';
import { ErpButton } from '../../ui/ErpButtons';
import type { HandAnswer, HandRun } from './useHandRun';
import './jobPanel.css';

interface HandNowProps {
  title: string;
  /** What the numbers count, for example the days */
  about?: string;
  /** HH:MM the data was read, Thailand time */
  at?: string | null;
  hand: HandRun<unknown>;
  /** Shown in place of the numbers when there are none */
  problem?: string | null;
  children: ReactNode;
}

/** What a press would send now: the first part of every Run by Hand tab. It keeps its height while the data is read. */
export function HandNow({ title, about, at, hand, problem, children }: HandNowProps) {
  return (
    <section aria-label={title} aria-busy={hand.reading}>
      <h3 className="job-block__title">
        {title}
        <ErpButton data-refresh variant="ghost" size="sm" icon={<RefreshCw size={13} aria-hidden="true" />} disabled={hand.reading || !!hand.busy} onClick={hand.refresh}>Check Again</ErpButton>
        <span className="job-block__count">{[about, at && `read at ${at}`].filter(Boolean).join(', ')}</span>
      </h3>
      <div className="job-now">
        {problem ? <p role="alert" className="m-0 text-[var(--color-danger-600)]">{problem}</p> : children}
      </div>
    </section>
  );
}

/** Numbers with their names, side by side. A dash until they are read, so the row keeps its place. */
export function FactList({ facts }: { facts: { label: string; value?: string }[] }) {
  return (
    <dl className="job-facts">
      {facts.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}
    </dl>
  );
}

export interface HandAction {
  id: string;
  label: string;
  icon: ReactNode;
  /** Colour of the button (owner, 2026-12-18): erp-btn--risk-low = only a mail, -mid = writes a database row, -high = writes a row and sends a mail */
  risk?: string;
  /** What it does, one sentence next to the button */
  does: ReactNode;
  /** Asked before it runs. Left out only for a press that sends and saves nothing, such as a download. */
  question?: ReactNode;
  /** Why this button is off; written in place of `does` */
  off?: string | null;
}

const ANSWER: Record<HandAnswer['kind'], { Icon: typeof CircleCheck; color: string; before: string }> = {
  ok: { Icon: CircleCheck, color: 'var(--color-success-600)', before: '' },
  none: { Icon: CircleMinus, color: 'var(--color-warning-600)', before: 'Nothing was sent or saved. ' },
  fail: { Icon: CircleX, color: 'var(--color-danger-600)', before: '' },
};

/** What the last press did, with its time */
function Answer({ answer }: { answer: HandAnswer }) {
  const { Icon, color, before } = ANSWER[answer.kind];
  return (
    <p className="job-actions__text job-actions__answer" style={{ color }}>
      <Icon size={15} strokeWidth={2.25} aria-hidden="true" />
      <span>{answer.time} {before}{answer.text}</span>
    </p>
  );
}

interface RunNowProps {
  hand: HandRun<unknown>;
  actions: HandAction[];
  /** Why nothing can be sent or saved now, written next to the title. A press without a question (a download) only reads, so it still works. */
  blocked?: ReactNode;
  /** Next to the title, after that */
  side?: ReactNode;
  /** Shown in place of the buttons (the lock of the silver mail) */
  children?: ReactNode;
}

/** The buttons, each with one sentence. Its question and then its answer stand in the place of that sentence, so nothing on the page moves. */
export function RunNow({ hand, actions, blocked, side, children }: RunNowProps) {
  const base = useId();
  const { asking, answer, busy, reading } = hand;
  const open = blocked ? undefined : actions.find(a => a.id === asking && !a.off);

  return (
    <section aria-label="Run now">
      <h3 className="job-block__title">
        Run now
        {blocked && <span className="job-block__count">{blocked}</span>}
        {side}
      </h3>
      {children || (
        <div className="job-actions">
          {actions.map(({ id, label, icon, risk = '', does, question, off }) => (open?.id === id ? (
            <div key={id} role="group" aria-label={label} aria-describedby={`${base}-${id}`} className="contents">
              <span className="flex gap-2">
                <ErpButton data-answer className={`${risk} flex-1`} loading={busy === id} disabled={reading} onClick={() => void hand.start(id)}>{busy === id ? 'Working…' : 'Yes'}</ErpButton>
                <ErpButton variant="ghost" disabled={!!busy} onClick={hand.cancel}>Cancel</ErpButton>
              </span>
              <p id={`${base}-${id}`} className="job-actions__text">{question}</p>
            </div>
          ) : (
            <div key={id} className="contents">
              <ErpButton data-action={id} className={risk} icon={icon} loading={busy === id} disabled={(!!blocked && !!question) || !!off || reading || !!busy || !!open} onClick={() => (question ? hand.ask(id) : void hand.start(id, false))}>{label}</ErpButton>
              {answer?.action === id ? <Answer answer={answer} /> : <p className="job-actions__text">{off || does}</p>}
            </div>
          )))}
        </div>
      )}
      <span role="status" className="sr-only">{answer && `${ANSWER[answer.kind].before}${answer.text}`}</span>
    </section>
  );
}
