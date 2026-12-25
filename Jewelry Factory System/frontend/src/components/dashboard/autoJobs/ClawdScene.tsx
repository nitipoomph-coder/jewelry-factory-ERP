import type { ReactNode } from 'react';
import { ClawdMascot } from './ClawdMascot';
import type { ClawdPose } from './clawdPoses';

interface ClawdSceneProps {
  pose: ClawdPose;
  /** Color of the pose's marks (zzz, alert, sand) */
  color: string;
  headline: string;
  detail: string;
  /** Something went wrong: the headline takes the color, and a screen reader says it at once */
  failed?: boolean;
  /** A button under the text */
  children?: ReactNode;
}

/** An area of the Test Mail page with nothing in it yet: a big Clawd and the sentence that says why. Fills a flex column. */
export function ClawdScene({ pose, color, headline, detail, failed = false, children }: ClawdSceneProps) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-4 py-6 text-center">
      <ClawdMascot pose={pose} size={9} accent={color} />
      <div role={failed ? 'alert' : 'status'} className="flex max-w-full flex-col items-center gap-1">
        <p className="m-0 text-[length:var(--erp-text-section)] font-bold" style={{ color: failed ? color : 'var(--color-text-primary)' }}>{headline}</p>
        <p className="m-0 max-w-[72ch] text-balance break-words text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]">{detail}</p>
      </div>
      {children}
    </div>
  );
}
