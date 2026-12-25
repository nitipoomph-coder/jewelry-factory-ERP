import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchMailPreview } from '../../../services/autoJobsAPI';
import { fetchTestAddress, sendTestMail, type TestAddress } from '../../../services/testMailAPI';
import { getErrorMessage, getErrorStatus } from '../../../utils/errors';
import { answerText } from './jobStory';
import { EMPTY_RUN, MOOD_MS, type JobRun, type TestTone } from './testMailState';

/** The server allows one test per minute per job, counted from the press; one second more covers the way there */
const TEST_WAIT_MS = 61_000;
/** After "it is being sent right now" there is no time to count down, so only a short pause */
const BUSY_WAIT_MS = 5_000;

const NO_ANSWER = 'No answer from the server. The mail may still arrive, so look in the inbox before you send it again.';

/** Seconds in the server's "Please wait N seconds before another test" */
const secondsIn = (text: string): number => Number(/(\d+)\s*second/i.exec(text)?.[1] ?? 0);

/**
 * The test sends and previews of this visit, one record per job: several jobs can work at the same time.
 * `onAddress` gets the test address each time it is read again (right before every question, because the server uses the one saved at that moment).
 */
export function useTestMailRuns(onAddress: (info: TestAddress) => void) {
  const [runs, setRuns] = useState<Record<string, JobRun>>({});
  const [asking, setAsking] = useState<{ jobId: string; to: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const question = useRef(0); // goes up with every question and every cancel, so a late answer of an old one is dropped

  const patch = useCallback((jobId: string, part: Partial<JobRun>) => {
    setNow(Date.now());
    setRuns(prev => ({ ...prev, [jobId]: { ...(prev[jobId] ?? EMPTY_RUN), ...part } }));
  }, []);

  // The clock ticks only while a countdown or a fresh result needs it
  const busyUntil = Math.max(0, ...Object.values(runs).flatMap(run => [run.waitUntil, run.result ? run.result.at + MOOD_MS : 0]));
  const ticking = busyUntil > now;
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ticking]);

  const ask = useCallback(async (jobId: string) => {
    const mine = ++question.current;
    patch(jobId, { phase: 'checking', notice: null });
    try {
      const info = await fetchTestAddress();
      onAddress(info);
      if (mine === question.current && info.effective) setAsking({ jobId, to: info.effective });
    } catch (err) {
      if (mine === question.current) patch(jobId, { notice: { text: `${getErrorMessage(err, 'Could not read the test address').replace(/\.$/, '')}. Nothing was sent.`, failed: true } });
    } finally {
      patch(jobId, { phase: 'idle' });
    }
  }, [onAddress, patch]);

  const cancel = useCallback(() => {
    question.current++;
    setAsking(null);
  }, []);

  const send = useCallback(async (jobId: string, to: string) => {
    const pressedAt = Date.now();
    cancel();
    patch(jobId, { phase: 'sending', notice: null });
    const finish = (tone: TestTone, text: string, waitUntil: number) => patch(jobId, { phase: 'idle', result: { tone, text: answerText(text), at: Date.now(), to }, waitUntil });
    try {
      const answer = await sendTestMail(jobId);
      finish(answer.status === 'ok' ? 'sent' : 'skipped', answer.message, pressedAt + TEST_WAIT_MS);
    } catch (err) {
      const status = getErrorStatus(err);
      const text = getErrorMessage(err, 'The test mail failed');
      if (status === 429) {
        // Not a failure: tested a moment ago in another window, or still working. The last real result stays.
        const seconds = secondsIn(text);
        patch(jobId, seconds > 1
          ? { phase: 'idle', waitUntil: Date.now() + seconds * 1000, notice: { text: 'This mail was already tested less than a minute ago.', failed: false } }
          : { phase: 'idle', waitUntil: Date.now() + BUSY_WAIT_MS, notice: { text: 'This mail is being sent right now. Try again in a moment.', failed: false } });
      } else if (status === 0) {
        finish('failed', NO_ANSWER, 0);
      } else {
        // 400 and 404 are refused before the server starts its minute
        finish('failed', text, status === 400 || status === 404 ? 0 : pressedAt + TEST_WAIT_MS);
      }
    }
  }, [cancel, patch]);

  const loadPreview = useCallback(async (jobId: string) => {
    patch(jobId, { previewing: true, previewProblem: null });
    try {
      const mail = await fetchMailPreview(jobId);
      patch(jobId, { previewing: false, preview: { mail, loadedAt: Date.now() } });
    } catch (err) {
      const status = getErrorStatus(err);
      patch(jobId, {
        previewing: false,
        previewProblem: { kind: status === 404 ? 'none' : status === 429 ? 'busy' : 'failed', text: getErrorMessage(err, 'Preview failed') },
      });
    }
  }, [patch]);

  return { runs, asking, now, ask, cancel, send, loadPreview };
}
