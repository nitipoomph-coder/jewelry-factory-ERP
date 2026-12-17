/**
 * Clawd, the Auto Jobs mascot, drawn as a pixel grid. A pose is one or two frames; the second frame is swapped in by CSS
 * (blink, typing, cheering) and never shown when the user asks for reduced motion.
 *
 * Grid: 16 x 11 cells. Cell codes: B body, S belly shade, E eye, A accent (takes the status color), . empty.
 */
export type ClawdPose = 'waiting' | 'working' | 'happy' | 'worried' | 'failed' | 'sleeping' | 'shrug' | 'confused';

export const CLAWD_COLS = 16;
export const CLAWD_ROWS = 11;

type Eyes = 'open' | 'blink' | 'right' | 'up' | 'happy' | 'x' | 'closed';
type Arm = 'down' | 'mid' | 'up';
type Cell = [col: number, row: number];

interface FrameSpec {
  eyes: Eyes;
  left: Arm;
  right: Arm;
  /** Rows the whole body is lifted (a hop) */
  lift?: number;
  accents?: Cell[];
}

const BODY_COLS: [number, number] = [3, 12];
const BODY_ROWS: [number, number] = [4, 7];
const SHADE_ROW = 8;
const LEG_COLS = [4, 6, 9, 11];
const EYE_COLS = [5, 10];
const ARM_ROWS: Record<Arm, [number, number]> = { down: [6, 7], mid: [5, 6], up: [3, 4] };

function buildFrame(spec: FrameSpec): string[] {
  const grid: string[][] = Array.from({ length: CLAWD_ROWS }, () => Array<string>(CLAWD_COLS).fill('.'));
  const lift = spec.lift ?? 0;
  const put = (col: number, row: number, code: string, lifted = true) => {
    const r = lifted ? row - lift : row;
    if (r < 0 || r >= CLAWD_ROWS || col < 0 || col >= CLAWD_COLS) return;
    grid[r][col] = code;
  };

  for (let r = BODY_ROWS[0]; r <= BODY_ROWS[1]; r++) for (let c = BODY_COLS[0]; c <= BODY_COLS[1]; c++) put(c, r, 'B');
  for (let c = BODY_COLS[0]; c <= BODY_COLS[1]; c++) put(c, SHADE_ROW, 'S');
  for (const c of LEG_COLS) {
    put(c, 9, 'B');
    if (!lift) put(c, 10, 'B');
  }

  const arm = (cols: [number, number], pose: Arm) => {
    for (let r = ARM_ROWS[pose][0]; r <= ARM_ROWS[pose][1]; r++) for (let c = cols[0]; c <= cols[1]; c++) put(c, r, 'B');
  };
  arm([1, 2], spec.left);
  arm([13, 14], spec.right);

  for (const e of EYE_COLS) {
    switch (spec.eyes) {
      case 'open': put(e, 5, 'E'); put(e, 6, 'E'); break;
      case 'blink': put(e, 6, 'E'); break;
      case 'right': put(e + 1, 5, 'E'); put(e + 1, 6, 'E'); break;
      case 'up': put(e, 4, 'E'); put(e, 5, 'E'); break;
      case 'happy': put(e, 5, 'E'); put(e - 1, 6, 'E'); put(e + 1, 6, 'E'); break;
      case 'closed': put(e - 1, 6, 'E'); put(e, 6, 'E'); put(e + 1, 6, 'E'); break;
      case 'x': put(e - 1, 5, 'E'); put(e + 1, 5, 'E'); put(e, 6, 'E'); put(e - 1, 7, 'E'); put(e + 1, 7, 'E'); break;
    }
  }

  for (const [c, r] of spec.accents ?? []) put(c, r, 'A', false);
  return grid.map(row => row.join(''));
}

// Accent marks (status colored), in cells
const DOTS_A: Cell[] = [[5, 2], [7, 2], [9, 2]];
const DOTS_B: Cell[] = [[6, 2], [8, 2], [10, 2]];
const CONFETTI_A: Cell[] = [[1, 1], [14, 2], [4, 0], [11, 0], [7, 1]];
const CONFETTI_B: Cell[] = [[2, 0], [13, 1], [5, 1], [10, 1], [8, 0]];
const SWEAT_A: Cell[] = [[12, 2], [12, 3]];
const SWEAT_B: Cell[] = [[12, 3]];
const ALERT: Cell[] = [[7, 0], [8, 0], [7, 1], [8, 1], [7, 3], [8, 3]];
const ZZZ_A: Cell[] = [[10, 0], [11, 0], [12, 0], [12, 1], [11, 2], [10, 3], [11, 3], [12, 3]];
const ZZZ_B: Cell[] = [[12, 0], [13, 0], [14, 0], [14, 1], [13, 2], [12, 3], [13, 3], [14, 3]];

export const CLAWD_FRAMES: Record<ClawdPose, string[][]> = {
  waiting: [
    buildFrame({ eyes: 'open', left: 'down', right: 'down' }),
    buildFrame({ eyes: 'blink', left: 'down', right: 'down' }),
  ],
  working: [
    buildFrame({ eyes: 'right', left: 'mid', right: 'down', accents: DOTS_A }),
    buildFrame({ eyes: 'right', left: 'down', right: 'mid', accents: DOTS_B }),
  ],
  happy: [
    buildFrame({ eyes: 'happy', left: 'up', right: 'up', accents: CONFETTI_A }),
    buildFrame({ eyes: 'happy', left: 'mid', right: 'mid', lift: 1, accents: CONFETTI_B }),
  ],
  worried: [
    buildFrame({ eyes: 'up', left: 'down', right: 'mid', accents: SWEAT_A }),
    buildFrame({ eyes: 'up', left: 'down', right: 'mid', accents: SWEAT_B }),
  ],
  failed: [
    buildFrame({ eyes: 'x', left: 'down', right: 'down', accents: ALERT }),
    buildFrame({ eyes: 'x', left: 'down', right: 'down' }),
  ],
  sleeping: [
    buildFrame({ eyes: 'closed', left: 'down', right: 'down', accents: ZZZ_A }),
    buildFrame({ eyes: 'closed', left: 'down', right: 'down', accents: ZZZ_B }),
  ],
  shrug: [
    buildFrame({ eyes: 'open', left: 'mid', right: 'mid' }),
    buildFrame({ eyes: 'blink', left: 'mid', right: 'mid' }),
  ],
  confused: [
    buildFrame({ eyes: 'open', left: 'down', right: 'mid', accents: ALERT }),
    buildFrame({ eyes: 'right', left: 'down', right: 'mid' }),
  ],
};

/** How the second frame is used: 'blink' = a short flash now and then, 'beat' = steady swap, with the period in seconds */
export const CLAWD_MOTION: Record<ClawdPose, { mode: 'blink' | 'beat'; period: number }> = {
  waiting: { mode: 'blink', period: 4.2 },
  working: { mode: 'beat', period: 0.7 },
  happy: { mode: 'beat', period: 0.9 },
  worried: { mode: 'beat', period: 1.4 },
  failed: { mode: 'beat', period: 1.4 },
  sleeping: { mode: 'beat', period: 2.2 },
  shrug: { mode: 'blink', period: 5 },
  confused: { mode: 'beat', period: 1.6 },
};
