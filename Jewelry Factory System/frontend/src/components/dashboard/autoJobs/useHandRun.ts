import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { AutoJobRunResult } from '../../../services/autoJobsAPI';
import type { AutoJobRunAction, AutoJobView } from '../../../types/autoJobs';
import { getErrorMessage } from '../../../utils/errors';
import { fmtWhole } from './autoJobFormat';
import { answerText, hhmm, type JobDay } from './jobStory';

/** What Clawd does during and after a press */
export type HandMood = 'working' | 'ok' | 'fail' | null;

/** What every Run by Hand tab gets from the page (the tabs are listed in AutoJobsDashboard.tsx, HAND_TABS) */
export interface HandTabProps {
  job: AutoJobView;
  day: JobDay;
  /** The tab is on the screen */
  shown: boolean;
  /** Really sends and/or saves now */
  onRun: (action: AutoJobRunAction) => Promise<AutoJobRunResult>;
  /** Tells the page what Clawd should do */
  onMood: (mood: HandMood) => void;
}

export interface HandAnswer {
  action: string;
  /** ok = done; none = it worked, but there was nothing to send or save; fail = it did not work */
  kind: 'ok' | 'none' | 'fail';
  time: string;
  text: string;
}

interface HandRunOptions<P> {
  shown: boolean;
  /** Reads what a press would send now; nothing is sent */
  read: () => Promise<P>;
  run: (action: string) => Promise<AutoJobRunResult>;
  onMood: (mood: HandMood) => void;
}

export interface HandRun<P> {
  onKeyDown: (e: KeyboardEvent) => void;
  /** What a press would send now; null until it was read once */
  data: P | null;
  readError: string | null;
  reading: boolean;
  refresh: () => void;
  /** The action whose question is open */
  asking: string | null;
  /** The action that is working */
  busy: string | null;
  answer: HandAnswer | null;
  ask: (action: string) => void;
  cancel: () => void;
  /** real = it sends or saves: Clawd works, and the data is read again after it. A download is not real. */
  start: (action: string, real?: boolean) => Promise<void>;
  /** The first of these buttons that is on gets the keyboard focus next */
  focusOn: (...selectors: string[]) => void;
}

const MOOD_MS = 6000; // how long Clawd keeps the pose of a result
const FRESH_MS = 60_000; // older data is read again when the tab opens and when a question is asked

export const peopleText = (n: number): string => `${fmtWhole(n)} ${n === 1 ? 'person' : 'people'}`;
export const ordersText = (n: number): string => `${fmtWhole(n)} ${n === 1 ? 'order' : 'orders'}`;

export const NO_READERS = 'No reader is set, or an address in config/autoJobs.json is wrong.';

/** Why nothing can be run by hand now, whatever the data says */
export function whyClosed(job: AutoJobView): string | null {
  if (!job.enabled) return 'This mail is turned off in config/autoJobs.json.';
  return job.rounds.some(r => r.status === 'running') ? 'A round is working now. Try again when it is done.' : null;
}

/** The same steps for every mail: read what it would hold, ask, run, say what happened, read again. Nothing is sent or saved without its question. */
export function useHandRun<P>({ shown, read, run, onMood }: HandRunOptions<P>): HandRun<P> & { rootRef: RefObject<HTMLDivElement | null> } {
  const [data, setData] = useState<P | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [reading, setReading] = useState(true);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [answer, setAnswer] = useState<HandAnswer | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const readAt = useRef(0);
  const focusNext = useRef<string[]>([]);
  const moodTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // The page clock ticks every second and hands over new functions each time, so the latest ones are kept in a ref
  const calls = useRef({ read, run, onMood });
  useEffect(() => { calls.current = { read, run, onMood }; });
  useEffect(() => () => clearTimeout(moodTimer.current), []);

  const load = useCallback(async () => {
    readAt.current = Date.now();
    setReading(true);
    try {
      setData(await calls.current.read());
      setReadError(null);
    } catch (err) {
      readAt.current = 0; // the next opening tries again
      setAsking(null); // no answer to a question about data that cannot be read
      setReadError(getErrorMessage(err, 'Could not read the data'));
    } finally {
      setReading(false);
    }
  }, []);

  useEffect(() => {
    if (!shown || Date.now() - readAt.current <= FRESH_MS) return;
    readAt.current = Date.now();
    void Promise.resolve().then(load); // after the effect body, so state is set outside it
  }, [shown, load]);

  // A pressed button is replaced by its question and comes back later, so the keyboard focus is moved by hand. It waits while the button
  // is still off (the data is read again after a run) and never takes the focus away from something else.
  useEffect(() => {
    const buttons = focusNext.current.map(selector => rootRef.current?.querySelector<HTMLButtonElement>(selector));
    const target = buttons.find(button => button && !button.disabled);
    if (!target) return;
    focusNext.current = [];
    const at = document.activeElement as HTMLButtonElement | null;
    if (!at || at === document.body || at.disabled) target.focus();
  });
  const focusOn = (...selectors: string[]) => { focusNext.current = selectors; };

  const refresh = () => {
    focusOn('[data-refresh]');
    setAsking(null);
    void load();
  };
  const ask = (action: string) => {
    focusOn('[data-answer]');
    setAnswer(null);
    setAsking(action);
    if (Date.now() - readAt.current > FRESH_MS) void load();
  };
  const cancel = () => {
    focusOn(`[data-action="${asking}"]`);
    setAsking(null);
  };

  const start = async (action: string, real = true) => {
    clearTimeout(moodTimer.current);
    setBusy(action);
    setAnswer(null);
    if (real) calls.current.onMood('working');
    let kind: HandAnswer['kind'];
    let text: string;
    try {
      const { status, message } = await calls.current.run(action);
      kind = status === 'ok' ? 'ok' : 'none';
      text = message;
    } catch (err) {
      kind = 'fail';
      text = getErrorMessage(err, 'It did not work');
    }
    setAnswer({ action, kind, time: hhmm(Date.now()), text: answerText(text) });
    setBusy(null);
    setAsking(null);
    focusOn(`[data-action="${action}"]`, '[data-refresh]');
    if (!real) return;
    calls.current.onMood(kind === 'none' ? null : kind);
    moodTimer.current = setTimeout(() => calls.current.onMood(null), MOOD_MS);
    void load();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && asking && !busy) cancel();
    if (e.key === 'Enter' && e.repeat) e.preventDefault(); // Enter still held must not answer the question
  };

  return { rootRef, onKeyDown, data, readError, reading, refresh, asking, busy, answer, ask, cancel, start, focusOn };
}
