import { memo, useEffect, useId, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { startClawd } from './clawdClock';
import { CLAWD_COLS, CLAWD_ROWS, type ClawdPose } from './clawdPoses';
import { CLAWD_RIG, type ClawdPart } from './clawdRig';
import './clawd.css';

function drawPart(part: ClawdPart): ReactElement {
  return (
    <g key={part.name} className={`clawd-${part.name}`}>
      {part.blocks?.map(([x, y, width, height, tone], i) => <rect key={i} x={x} y={y} width={width} height={height} className={`clawd-tone-${tone}`} />)}
      {part.parts?.map(drawPart)}
    </g>
  );
}

// Drawn once for the whole app: the pages that show Clawd re-render every second, and the drawing of a pose never changes
const DRAWN = Object.fromEntries(Object.entries(CLAWD_RIG).map(([pose, parts]) => [pose, parts.map(drawPart)])) as Record<ClawdPose, ReactElement[]>;

/** Seconds (0 to 5.9) that belong to one mascot on the page, so several of them never blink or hop as one */
function startOffset(id: string): number {
  let sum = 0;
  for (const ch of id) sum = (sum * 31 + ch.charCodeAt(0)) % 60;
  return sum / 10;
}

interface ClawdMascotProps {
  pose: ClawdPose;
  /** Pixels per grid cell (the mascot is 16 x 11 cells) */
  size?: number;
  /** Color of the marks (dots, sweat, alert, zzz, seal, sand): the status color */
  accent?: string;
  className?: string;
}

/** Decorative: the status is always written next to the mascot, so the SVG is hidden from screen readers. */
export const ClawdMascot = memo(function ClawdMascot({ pose, size = 6, accent = 'var(--color-text-secondary)', className = '' }: ClawdMascotProps) {
  const ref = useRef<SVGSVGElement>(null);
  const offset = startOffset(useId());
  const [patted, setPatted] = useState(false); // the pointer is over it: a waiting Clawd cheers

  // A new pose (or a pat) has its own moves, so they go on the clock again
  useEffect(() => (ref.current ? startClawd(ref.current) : undefined), [pose, patted]);

  const style = { color: accent, ['--clawd-start' as string]: `-${offset}s` } as CSSProperties;
  return (
    <svg
      ref={ref}
      aria-hidden="true"
      focusable="false"
      viewBox={`0 0 ${CLAWD_COLS} ${CLAWD_ROWS}`}
      width={CLAWD_COLS * size}
      height={CLAWD_ROWS * size}
      shapeRendering="crispEdges"
      className={`clawd clawd--${pose} ${patted ? 'clawd--patted' : ''} shrink-0 ${className}`}
      style={style}
      onPointerEnter={e => { if (e.pointerType === 'mouse') setPatted(true); }}
      onPointerLeave={() => setPatted(false)}
    >
      {/* A new pose is a new group, so its moves start from the first step */}
      <g key={pose}>{DRAWN[pose]}</g>
    </svg>
  );
});
