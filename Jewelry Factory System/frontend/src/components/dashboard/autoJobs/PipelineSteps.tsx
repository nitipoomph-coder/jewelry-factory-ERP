import { Check, Clock, Loader2, Minus, X } from 'lucide-react';
import { Fragment, type CSSProperties } from 'react';
import type { AutoJobStep, AutoJobStepState } from '../../../types/autoJobs';
import { fmtThaiTime } from './autoJobFormat';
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
    case 'active': return step.key === 'scheduled' ? <Clock size={14} aria-hidden="true" /> : <Loader2 size={14} className="motion-safe:animate-spin" aria-hidden="true" />;
    default: return <span className="text-[length:var(--erp-text-meta)] font-bold" aria-hidden="true">{index + 1}</span>;
  }
}

const NODE_SIZE = 24;
const ROW_HEIGHT = 36; // fixed, so the row never changes height between states

interface PipelineStepsProps {
  steps: AutoJobStep[];
}

/** One row, left to right: scheduled time, read price, send mail, server accepted. The step that is working pulses. */
export function PipelineSteps({ steps }: PipelineStepsProps) {
  return (
    <ol className="m-0 p-0 list-none flex items-center gap-2 overflow-x-auto" aria-label="Job steps" style={{ minHeight: ROW_HEIGHT }}>
      {steps.map((step, i) => {
        const color = NODE_COLOR[step.state];
        const filled = step.state === 'done' || step.state === 'failed' || step.state === 'active';
        const next = steps[i + 1];
        const lineDone = step.state === 'done';
        const lineFlow = step.state === 'done' && next?.state === 'active';
        const lineStyle: CSSProperties = {
          ['--autojob-accent' as string]: NODE_COLOR.active,
          height: 2,
          backgroundColor: lineDone && !lineFlow ? NODE_COLOR.done : lineFlow ? undefined : 'var(--color-border-light)',
        };
        return (
          <Fragment key={step.key}>
            <li className="flex shrink-0 items-center gap-2" aria-label={`${step.label}: ${STATE_WORD[step.state]}${step.at ? `, ${fmtThaiTime(step.at)}` : ''}`}>
              <span
                aria-hidden="true"
                className={`flex shrink-0 items-center justify-center rounded-full ${step.state === 'active' ? 'autojob-node--active' : ''}`}
                style={{
                  width: NODE_SIZE,
                  height: NODE_SIZE,
                  ['--autojob-accent' as string]: color,
                  background: filled ? color : 'var(--color-ui-canvas)',
                  color: filled ? 'var(--color-text-inverse)' : 'var(--color-text-tertiary)',
                  border: `2px solid ${color}`,
                }}
              >
                <StepIcon step={step} index={i} />
              </span>
              <span className="flex flex-col leading-tight">
                <span className="text-[length:var(--erp-text-control)] font-semibold text-[var(--color-text-primary)]">{step.label}</span>
                <span className="text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]" style={{ minHeight: 14 }}>
                  {step.at ? fmtThaiTime(step.at) : step.state === 'active' ? 'now' : ' '}
                </span>
              </span>
            </li>
            {next && (
              <li aria-hidden="true" role="presentation" className={`flex-1 min-w-4 ${lineFlow ? 'autojob-line--flow' : ''}`} style={lineStyle} />
            )}
          </Fragment>
        );
      })}
    </ol>
  );
}
