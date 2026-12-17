import type { CSSProperties, ReactElement } from 'react';
import { CLAWD_COLS, CLAWD_FRAMES, CLAWD_MOTION, CLAWD_ROWS, type ClawdPose } from './clawdPoses';
import './autoJobs.css';

const FILL: Record<string, string> = {
  B: 'var(--color-mascot-body)',
  S: 'var(--color-mascot-shade)',
  E: 'var(--color-mascot-eye)',
  A: 'currentColor',
};

/** Horizontal runs of one color become one rect, so the SVG stays small */
function FrameRects({ rows }: { rows: string[] }) {
  const rects: ReactElement[] = [];
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const code = row[x];
      if (code === '.') { x++; continue; }
      let end = x + 1;
      while (end < row.length && row[end] === code) end++;
      rects.push(<rect key={`${y}:${x}`} x={x} y={y} width={end - x} height={1} fill={FILL[code]} />);
      x = end;
    }
  });
  return <>{rects}</>;
}

interface ClawdMascotProps {
  pose: ClawdPose;
  /** Pixels per grid cell (the mascot is 16 x 11 cells) */
  size?: number;
  /** Color of the accent marks (dots, sweat, alert, zzz): the status color */
  accent?: string;
  className?: string;
}

/** Decorative: the status is always written next to the mascot, so the SVG is hidden from screen readers. */
export function ClawdMascot({ pose, size = 6, accent = 'var(--color-text-secondary)', className = '' }: ClawdMascotProps) {
  const frames = CLAWD_FRAMES[pose];
  const motion = CLAWD_MOTION[pose];
  const style = { color: accent, ['--clawd-period' as string]: `${motion.period}s` } as CSSProperties;
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox={`0 0 ${CLAWD_COLS} ${CLAWD_ROWS}`}
      width={CLAWD_COLS * size}
      height={CLAWD_ROWS * size}
      shapeRendering="crispEdges"
      className={`clawd clawd--${motion.mode} shrink-0 ${className}`}
      style={style}
    >
      <g className="clawd-f0"><FrameRects rows={frames[0]} /></g>
      <g className="clawd-f1"><FrameRects rows={frames[1]} /></g>
    </svg>
  );
}
