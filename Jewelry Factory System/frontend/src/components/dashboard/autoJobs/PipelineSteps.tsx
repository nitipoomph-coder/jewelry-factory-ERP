import { Check, Clock, Loader2, Minus, X } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { AutoJobStep, AutoJobStepState } from '../../../types/autoJobs';
import { fmtThaiTime } from './autoJobFormat';
import { ClawdMascot } from './ClawdMascot';
import type { ClawdPose } from './clawdPoses';
import './autoJobs.css';

const NODE_COLOR: Record<AutoJobStepState, string> = {
  pending: 'var(--color-border-strong)',
  active: 'var(--color-info-600)',
  done: 'var(--color-success-600)',
  failed: 'var(--color-danger-600)',
  skipped: 'var(--color-text-tertiary)',
};

const STATE_WORD: Record<AutoJobStepState, string> = {
  pending: 'not started',
  active: 'in progress',
  done: 'done',
  failed: 'failed',
  skipped: 'skipped',
};

function StepIcon({ step, index }: { step: AutoJobStep; index: number }) {
  switch (step.state) {
    case 'done': return <Check size={14} strokeWidth={2.5} aria-hidden="true" />;
    case 'failed': return <X size={14} strokeWidth={2.5} aria-hidden="true" />;
    case 'skipped': return <Minus size={14} strokeWidth={2.5} aria-hidden="true" />;
    case 'active': return step.key === 'scheduled' ? <Clock size={14} aria-hidden="true" /> : <Loader2 size={14} className="animate-spin" aria-hidden="true" />;
    default: return <span className="text-[length:var(--erp-text-meta)] font-bold" aria-hidden="true">{index + 1}</span>;
  }
}

const MARKER_HEIGHT = 36; // room for the mini mascot above the nodes, kept in every state so nothing jumps
const NODE_TOP = MARKER_HEIGHT + 4; // marker + gap-1

/** The step Clawd stands on: the working one, else the one that failed, else the last finished one, else the first. */
function currentStepIndex(steps: AutoJobStep[]): number {
  const active = steps.findIndex(s => s.state === 'active');
  if (active >= 0) return active;
  const failed = steps.findIndex(s => s.state === 'failed');
  if (failed >= 0) return failed;
  let lastDone = -1;
  steps.forEach((s, i) => { if (s.state === 'done') lastDone = i; });
  return Math.max(lastDone, 0);
}

interface PipelineStepsProps {
  steps: AutoJobStep[];
  /** Pose and color of the mini Clawd standing on the current step */
  pose: ClawdPose;
  accent: string;
}

/** Left to right: scheduled time, read price, send mail, server accepted. The step that is working pulses. */
export function PipelineSteps({ steps, pose, accent }: PipelineStepsProps) {
  const here = currentStepIndex(steps);
  return (
    <ol className="m-0 p-0 list-none flex items-start" aria-label="Job steps">
      {steps.map((step, i) => {
        const color = NODE_COLOR[step.state];
        const filled = step.state === 'done' || step.state === 'failed' || step.state === 'active';
        const next = steps[i + 1];
        const lineDone = step.state === 'done';
        const lineFlow = step.state === 'done' && next?.state === 'active';
        const lineStyle: CSSProperties = {
          ['--autojob-accent' as string]: NODE_COLOR.active,
          backgroundColor: lineDone && !lineFlow ? NODE_COLOR.done : lineFlow ? undefined : 'var(--color-border-light)',
        };
        return (
          <li key={step.key} className="relative flex-1 min-w-0 flex flex-col items-center gap-1 px-1 text-center" aria-label={`${step.label}: ${STATE_WORD[step.state]}`}>
            <span aria-hidden="true" className="flex items-end justify-center" style={{ height: MARKER_HEIGHT }}>
              {i === here && <ClawdMascot pose={pose} size={3} accent={accent} />}
            </span>
            {next && (
              <span
                aria-hidden="true"
                className={`absolute left-1/2 w-full ${lineFlow ? 'autojob-line--flow' : ''}`}
                style={{ top: NODE_TOP + 13, height: 2, ...lineStyle }}
              />
            )}
            <span
              className={`relative z-[1] flex items-center justify-center rounded-full ${step.state === 'active' ? 'autojob-node--active' : ''}`}
              style={{
                width: 28,
                height: 28,
                ['--autojob-accent' as string]: color,
                background: filled ? color : 'var(--color-ui-canvas)',
                color: filled ? 'var(--color-text-inverse)' : 'var(--color-text-tertiary)',
                border: `2px solid ${color}`,
              }}
            >
              <StepIcon step={step} index={i} />
            </span>
            <span className="text-[length:var(--erp-text-control)] font-semibold text-[var(--color-text-primary)] leading-tight">{step.label}</span>
            <span className="text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]" style={{ minHeight: 16 }}>
              {step.at ? fmtThaiTime(step.at) : step.state === 'active' ? 'now' : ' '}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
