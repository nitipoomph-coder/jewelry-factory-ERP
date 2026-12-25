import { useState, type ReactNode } from 'react';
import { Database, LockKeyhole, LockKeyholeOpen, Mail } from 'lucide-react';
import { fetchSilverPeek } from '../../../services/autoJobsAPI';
import type { AutoJobRunAction, SilverPeek } from '../../../types/autoJobs';
import { ErpButton } from '../../ui/ErpButtons';
import { HandNow, RunNow, type HandAction } from './HandRunParts';
import { dayText, pressEffect, restsToday, sentence } from './jobStory';
import { silverOpenReason } from './silverManualLock';
import { NO_READERS, peopleText, useHandRun, whyClosed, type HandTabProps } from './useHandRun';
import './jobPanel.css';

const two = (n: number) => n.toFixed(2);
const signed = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(2)}`;
/** SilverRate arrives as text from the database; show it with two decimals like the other columns */
const rate = (v: string) => (Number.isFinite(Number(v)) && v.trim() !== '' ? Number(v).toFixed(2) : v);

/** The price now, how it moved, and the bar of this hour */
function PriceNow({ kitco }: { kitco: NonNullable<SilverPeek['kitco']> }) {
  return (
    <>
      <p className="job-price">
        {two(kitco.price)} USD/oz
        {kitco.change != null && kitco.changePercent != null && kitco.previousDateThai && (
          <span>{signed(kitco.change)} ({signed(kitco.changePercent)} %) against {dayText(`${kitco.previousDateThai}T08:00:00+07:00`)} 08:00</span>
        )}
      </p>
      <p className="job-note">This hour: open {two(kitco.open)}, high {two(kitco.high)}, low {two(kitco.low)}, close {two(kitco.close)}{kitco.partial ? '. It can still move.' : '.'}</p>
    </>
  );
}

/**
 * Silver Rate by hand: the price now, the three things a person can do with it, and the rates saved today.
 * The three buttons are locked while the scheduled rounds work (silverManualLock.ts). Only Unlock opens them by hand; Lock Again, or a reload,
 * locks them. A press that repaired the round locks them too, and its answer stays in its row.
 */
export function SilverHandRun({ job, day, shown, onRun, onMood }: HandTabProps) {
  const [unlocked, setUnlocked] = useState(false);
  const [askUnlock, setAskUnlock] = useState(false);
  const { rootRef, ...hand } = useHandRun<SilverPeek>({
    shown,
    read: () => fetchSilverPeek(job.id),
    run: action => onRun(action as AutoJobRunAction),
    onMood,
  });

  const { data, readError } = hand;
  const kitco = data?.kitco ?? null;
  const rows = data?.rows ?? [];
  const openReason = silverOpenReason(job.rounds);
  const locked = !openReason && !unlocked && !hand.busy; // never under a press that still works
  const answered = locked && !!hand.answer; // the rows stay, because one of them holds the answer
  const closed = whyClosed(job) ?? (restsToday(job, day.now) ? 'Kitco is closed on Saturday and Sunday, so nothing can be sent or saved.' : null);
  const later = day.schedulerEnabled ? job.rounds.slice(1).filter(r => ['waiting', 'retrying'].includes(r.status)).map(r => r.time).join(' or ') : ''; // on a market holiday a later round sends the last price
  const people = peopleText(job.recipients.length);
  const noReaders = job.recipients.length ? null : NO_READERS;

  const askLock = (open: boolean) => {
    hand.focusOn(open ? '[data-answer]' : '[data-unlock]');
    setAskUnlock(open);
  };
  const setLock = (open: boolean) => {
    hand.cancel(); // a question left open from before the lock closed
    hand.focusOn(open ? '[data-action]' : '[data-unlock]');
    setUnlocked(open);
    setAskUnlock(false);
  };

  const withPrice = kitco ? `${two(kitco.price)} USD/oz` : 'the latest Kitco price';
  const addsRow = <strong className="text-[var(--color-danger-600)]">Adds a row to Info_UpMatCurr{rows.length > 0 && ` (today has ${rows.length})`}</strong>;
  const ask = (label: string, action: AutoJobRunAction, what: ReactNode) => <><strong>{label} with {withPrice}?</strong> {what} {pressEffect(job, action, day)}</>;
  const actions: HandAction[] = [
    {
      id: 'mail', label: 'Send Mail', risk: 'erp-btn--risk-low', icon: <Mail size={14} aria-hidden="true" />, off: noReaders,
      does: `Sends the real mail to ${people}. Nothing is saved.`,
      question: ask('Send Mail', 'mail', `Sends the real mail to ${people}, saves nothing.`),
    },
    {
      id: 'save', label: 'Save to Database', risk: 'erp-btn--risk-mid', icon: <Database size={14} aria-hidden="true" />,
      does: 'Adds one row to Info_UpMatCurr. No mail is sent.',
      question: ask('Save to Database', 'save', <>{addsRow} and moves the Mat_CllRange mark. No mail is sent.</>),
    },
    {
      id: 'both', label: 'Save and Send Mail', risk: 'erp-btn--risk-high', icon: <Database size={14} aria-hidden="true" />, off: noReaders,
      does: `Adds one row to Info_UpMatCurr, then sends the real mail to ${people}.`,
      question: ask('Save and Send Mail', 'both', <>{addsRow}, moves the Mat_CllRange mark, then sends the real mail to {people}.</>),
    },
  ];

  const unlockQuestion = <><strong className="text-[var(--color-text-primary)]">Unlock the three buttons?</strong> Each of them asks again before it does anything.</>;
  const unlockButtons = (size: 'sm' | 'md') => (askUnlock ? (
    <span className="flex gap-2">
      <ErpButton data-answer variant="primary" size={size} onClick={() => setLock(true)}>Unlock</ErpButton>
      <ErpButton variant="ghost" size={size} onClick={() => askLock(false)}>Cancel</ErpButton>
    </span>
  ) : <ErpButton data-unlock size={size} icon={<LockKeyholeOpen size={size === 'sm' ? 13 : 14} aria-hidden="true" />} onClick={() => askLock(true)}>Unlock</ErpButton>);

  const lockLine = (
    <div className="job-lock">
      <LockKeyhole size={18} aria-hidden="true" className="text-[var(--color-text-tertiary)]" />
      <p className="m-0">
        {closed ?? (askUnlock ? unlockQuestion : day.schedulerEnabled
          ? 'Locked. The rounds send and save by themselves, so there is nothing to do here. The buttons open when a round fails.'
          : 'Locked. The scheduler is off, so no round runs by itself. The buttons open when a round is missed.')}
      </p>
      {!closed && unlockButtons('md')}
    </div>
  );
  // Next to the title: why the buttons are open or off, and the way to change it
  const besideTitle = answered ? unlockButtons('sm')
    : openReason ? <span className="job-block__count">{openReason}</span>
      : unlocked && !hand.asking && <ErpButton variant="ghost" size="sm" icon={<LockKeyhole size={13} aria-hidden="true" />} disabled={!!hand.busy} onClick={() => setLock(false)}>Lock Again</ErpButton>;

  // Why the rows are off. Without the rows the lock line says it.
  const rowsOff = locked && !answered ? null : closed ?? (answered ? (askUnlock ? unlockQuestion : 'Locked again. No round has trouble now.') : null);

  return (
    <div ref={rootRef} className="job-blocks" onKeyDown={e => { if (e.key === 'Escape' && askUnlock) askLock(false); hand.onKeyDown(e); }}>
      <HandNow title="Kitco price now" at={data?.nowThai} hand={hand} problem={readError}>
        {kitco && <PriceNow kitco={kitco} />}
        {data?.kitcoError && (
          <>
            <p className="job-price">No price now</p>
            <p className="job-note">{sentence(data.kitcoError.replace(/^Kitco has no current price \((.+)\)$/, '$1'))}. A press would fail now{later && `. The ${later} round may still send the last price`}.</p>
          </>
        )}
      </HandNow>

      <RunNow
        hand={hand}
        actions={actions}
        blocked={rowsOff}
        side={!closed && besideTitle}
      >
        {locked && !answered && lockLine}
      </RunNow>

      <section aria-label="Rates saved today" aria-busy={hand.reading}>
        <h3 className="job-block__title">Rates saved today</h3>
        {data?.rowsError && <p role="alert" className="m-0 text-[var(--color-danger-600)]">{data.rowsError}</p>}
        {!data?.rowsError && !rows.length && <p className="m-0 text-[var(--color-text-secondary)]">{data ? 'No row for today yet.' : readError ? 'Not known.' : 'Reading the rows…'}</p>}
        {rows.length > 0 && (
          <div className="job-rows content-scrollbar">
            <table>
              <caption className="sr-only">Rows of today in Info_UpMatCurr, newest first</caption>
              <thead><tr><th scope="col">Time</th><th scope="col">Londonfix</th><th scope="col">SilverRate</th><th scope="col">Mat_SilverPrc</th><th scope="col">Curr_Usd</th><th scope="col">User</th></tr></thead>
              <tbody>
                {rows.slice().reverse().map((row, i) => (
                  <tr key={`${row.time}:${i}`}><td>{row.time}</td><td>{two(row.londonFix)}</td><td>{rate(row.silverRate)}</td><td>{two(row.matSilverPrc)}</td><td>{two(row.currUsd)}</td><td>{row.user}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
