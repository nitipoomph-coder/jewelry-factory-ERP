import type { ClawdPose } from './clawdPoses';

/**
 * How Clawd is drawn: a pose is a small tree of parts (legs, shell, eyes, claws, the thing it holds, marks over its head) and a part is a few
 * blocks. A part gets the class `clawd-<name>` and clawd.css moves it, so each part has its own rhythm.
 * The tree alone is already the whole pose: with motion off, every state can still be told apart.
 */

/** Color role of a block; clawd.css fills it from the theme tokens. `accent` is the status color given to the mascot. */
export type ClawdTone = 'body' | 'shade' | 'eye' | 'glint' | 'blush' | 'accent' | 'paper' | 'fold' | 'device';

/** In cells; half cells are allowed */
export type ClawdBlock = readonly [x: number, y: number, width: number, height: number, tone: ClawdTone];

export interface ClawdPart {
  name: string;
  blocks?: ClawdBlock[];
  parts?: ClawdPart[];
}

// ---- The crab ----

const LEG_COLS = [4, 6, 9, 11];

const SHELL: ClawdBlock[] = [
  [3.5, 4, 9, 0.5, 'body'],
  [3, 4.5, 10, 3.5, 'body'],
  [3, 8, 10, 0.5, 'shade'],
  [3.5, 8.5, 9, 0.5, 'shade'],
];

const EYE_COLS = [5, 10] as const;
/** The same eye drawn in both eye columns */
const eyes = (draw: (col: number) => ClawdBlock[]): ClawdBlock[] => EYE_COLS.flatMap(draw);

const EYES = {
  open: eyes(c => [[c, 5, 1, 2, 'eye'], [c + 0.5, 5, 0.5, 0.5, 'glint']]),
  /** Big and hopeful */
  big: eyes(c => [[c - 0.5, 4.5, 2, 2.5, 'eye'], [c + 0.5, 5, 0.5, 1, 'glint'], [c, 6, 0.5, 0.5, 'glint']]),
  /** Looking up, a little afraid */
  up: eyes(c => [[c, 4.5, 1, 1.5, 'eye'], [c + 0.5, 4.5, 0.5, 0.5, 'glint']]),
  /** Looking down at something held in front */
  low: eyes(c => [[c, 4.5, 1, 1.5, 'eye']]),
  /** Bored: the lid hangs over the eye */
  half: eyes(c => [[c - 0.5, 5.5, 2, 0.5, 'shade'], [c, 6, 1, 1, 'eye']]),
  /** Set on the road ahead */
  ahead: eyes(c => [[c + 0.5, 4.5, 1.5, 0.5, 'shade'], [c + 1, 5, 1, 2, 'eye'], [c + 1.5, 5, 0.5, 0.5, 'glint']]),
  happy: eyes(c => [[c, 5, 1, 1, 'eye'], [c - 1, 6, 1, 1, 'eye'], [c + 1, 6, 1, 1, 'eye']]),
  closed: eyes(c => [[c - 1, 6, 0.5, 0.5, 'eye'], [c - 0.5, 6.5, 2, 0.5, 'eye'], [c + 1.5, 6, 0.5, 0.5, 'eye']]),
  cross: eyes(c => [[c - 1, 5, 1, 1, 'eye'], [c + 1, 5, 1, 1, 'eye'], [c, 6, 1, 1, 'eye'], [c - 1, 7, 1, 1, 'eye'], [c + 1, 7, 1, 1, 'eye']]),
  /** One eye up, one eye small: "what?" */
  puzzled: [[5, 5, 1, 2, 'eye'], [5.5, 5, 0.5, 0.5, 'glint'], [10, 5.5, 1, 1, 'eye'], [9.5, 4.5, 2, 0.5, 'shade']] as ClawdBlock[],
};

/** Closed lids: they cover any eye for the moment of a blink */
const LIDS: ClawdBlock[] = eyes(c => [[c - 0.5, 4.5, 2.5, 2.5, 'body'], [c - 0.5, 6, 2, 0.5, 'eye']]);

const CHEEKS: ClawdBlock[] = [[3.5, 7, 1, 0.5, 'blush'], [11.5, 7, 1, 0.5, 'blush']];
const MOUTHS = {
  smile: [[7.5, 6.5, 1, 1, 'eye']],
  /** "Oh well" */
  flat: [[7, 6.5, 2, 0.5, 'eye']],
  wavy: [[6.5, 7, 0.5, 0.5, 'eye'], [7, 6.5, 0.5, 0.5, 'eye'], [7.5, 7, 0.5, 0.5, 'eye'], [8, 6.5, 0.5, 0.5, 'eye'], [8.5, 7, 0.5, 0.5, 'eye']],
} satisfies Record<string, ClawdBlock[]>;

/** A claw is 2 x 2 cells with a notch: at the outer side, or at the top when it is raised */
function claw(side: 'left' | 'right', x: number, y: number, raised: boolean): ClawdBlock[] {
  if (raised) return [[x, y, 0.5, 1, 'body'], [x + 1.5, y, 0.5, 1, 'body'], [x, y + 1, 2, 1, 'body']];
  return [[x, y, 2, 1, 'body'], [side === 'left' ? x + 1 : x, y + 1, 1, 0.5, 'body'], [x, y + 1.5, 2, 0.5, 'body']];
}

/** Where the claws are: [distance of the claw from the middle of the body, row, raised] */
const CLAWS = {
  /** Resting at the sides */
  down: [5, 6, false],
  /** Palms up */
  open: [5, 5, true],
  /** Over the head */
  up: [5, 3, true],
  /** At both ends of something carried on the head */
  carry: [3, 2, true],
  /** Beside something held in front */
  front: [3, 8, false],
  /** Under something held up */
  lift: [5, 4.5, true],
} as const;
type ClawPlace = keyof typeof CLAWS;

interface CrabSpec {
  eyes: keyof typeof EYES;
  left: ClawPlace;
  right: ClawPlace;
  cheeks?: boolean;
  mouth?: keyof typeof MOUTHS;
  /** Something Clawd holds: in front of the shell, behind the claws */
  hold?: ClawdPart;
}

function crab(spec: CrabSpec): ClawdPart {
  const [leftFar, leftRow, leftRaised] = CLAWS[spec.left];
  const [rightFar, rightRow, rightRaised] = CLAWS[spec.right];
  return {
    name: 'crab',
    parts: [
      { name: 'legs', parts: LEG_COLS.map((x, i) => ({ name: `leg clawd-leg-${i + 1}`, blocks: [[x, 9, 1, 2, 'body']] })) },
      {
        name: 'torso',
        parts: [
          { name: 'shell', blocks: SHELL },
          { name: 'gaze', parts: [{ name: 'eyes', blocks: EYES[spec.eyes] }, { name: 'lids', blocks: LIDS }] },
          ...(spec.cheeks ? [{ name: 'cheeks', blocks: CHEEKS }] : []),
          ...(spec.mouth ? [{ name: 'mouth', blocks: MOUTHS[spec.mouth] }] : []),
          ...(spec.hold ? [spec.hold] : []),
          { name: 'claw-l', blocks: claw('left', 8 - leftFar - 2, leftRow, leftRaised) },
          { name: 'claw-r', blocks: claw('right', 8 + rightFar, rightRow, rightRaised) },
        ],
      },
    ],
  };
}

// ---- Things to hold ----

const ENVELOPE: ClawdPart = {
  name: 'envelope',
  blocks: [
    [5, 0.5, 6, 3.5, 'paper'],
    [5, 0.5, 1, 0.5, 'fold'], [6, 1, 1, 0.5, 'fold'], [7, 1.5, 2, 0.5, 'fold'], [9, 1, 1, 0.5, 'fold'], [10, 0.5, 1, 0.5, 'fold'],
    [5, 3.5, 6, 0.5, 'fold'],
  ],
  parts: [{ name: 'seal', blocks: [[7.5, 2, 1, 1, 'accent']] }],
};

const PAGE: ClawdPart = {
  name: 'page',
  blocks: [[5, 7, 6, 3.5, 'paper'], [5, 10, 6, 0.5, 'fold']],
  parts: [
    { name: 'line clawd-line-1', blocks: [[6, 7.5, 2, 0.5, 'accent']] },
    { name: 'line clawd-line-2', blocks: [[6, 8.5, 4, 0.5, 'fold']] },
    { name: 'line clawd-line-3', blocks: [[6, 9.25, 3, 0.5, 'fold']] },
  ],
};

const LAPTOP: ClawdPart = {
  name: 'laptop',
  blocks: [[5, 7, 6, 3, 'device'], [4, 10, 8, 0.5, 'device']],
  parts: [{ name: 'logo', blocks: [[7.5, 8, 1, 1, 'accent']] }],
};

const HOURGLASS: ClawdPart = {
  name: 'glass',
  blocks: [
    [12.5, 0, 3, 0.5, 'shade'], [12.5, 4, 3, 0.5, 'shade'],
    [12.5, 0.5, 3, 1.5, 'paper'], [13.5, 2, 1, 0.5, 'paper'], [12.5, 2.5, 3, 1.5, 'paper'],
  ],
  parts: [
    { name: 'sand-top', blocks: [[13, 1, 2, 1, 'accent']] },
    { name: 'sand-fall', blocks: [[13.5, 2, 0.5, 1, 'accent']] },
    { name: 'sand-low', blocks: [[13, 3, 2, 1, 'accent']] },
  ],
};

// ---- Marks around the head, in the accent color ----

/** A letter Z of 2 x 2 cells, and a smaller one */
const zed = (x: number, y: number): ClawdBlock[] => [[x, y, 2, 0.5, 'accent'], [x + 1, y + 0.5, 0.5, 0.5, 'accent'], [x + 0.5, y + 1, 0.5, 0.5, 'accent'], [x, y + 1.5, 2, 0.5, 'accent']];
const smallZed = (x: number, y: number): ClawdBlock[] => [[x, y, 1.5, 0.5, 'accent'], [x + 0.5, y + 0.5, 0.5, 0.5, 'accent'], [x, y + 1, 1.5, 0.5, 'accent']];
const bit = (x: number, y: number, tone: ClawdTone): ClawdBlock => [x, y, 1, 1, tone];

const DOTS: ClawdPart[] = [5, 7.5, 10].map((x, i) => ({ name: `dot clawd-dot-${i + 1}`, blocks: [bit(x, 2, 'accent')] }));
const CONFETTI: ClawdPart[] = [
  { name: 'bits clawd-bits-1', blocks: [bit(4, 0, 'accent'), bit(11, 0.5, 'blush'), bit(7.5, 1, 'accent')] },
  { name: 'bits clawd-bits-2', blocks: [bit(1.5, 0.5, 'blush'), bit(13.5, 0, 'accent'), bit(9, 0, 'blush'), bit(5.5, 1.5, 'blush')] },
];
const SWEAT: ClawdPart = { name: 'sweat', blocks: [[13, 0.5, 0.5, 0.5, 'accent'], [12.5, 1, 1.5, 1.5, 'accent'], [12.5, 1.5, 0.5, 0.5, 'glint']] };
const ALERT: ClawdPart = { name: 'alert', blocks: [[7, 0, 2, 2, 'accent'], [7, 2.5, 2, 1, 'accent']] };
const QUESTION: ClawdPart = {
  name: 'question',
  blocks: [[7, 0, 2, 0.5, 'accent'], [6.5, 0.5, 0.5, 0.5, 'accent'], [8.5, 0.5, 1, 1, 'accent'], [7.5, 1.5, 1, 1, 'accent'], [7.5, 3, 1, 0.5, 'accent']],
};
const ZZZ: ClawdPart[] = [
  { name: 'zed clawd-zed-1', blocks: smallZed(11, 2) },
  { name: 'zed clawd-zed-2', blocks: zed(13, 0) },
];
const SPEED: ClawdPart[] = [
  { name: 'speed clawd-speed-1', blocks: [[0, 4.5, 2, 0.5, 'accent']] },
  { name: 'speed clawd-speed-2', blocks: [[0.5, 6.5, 1.5, 0.5, 'accent']] },
  { name: 'speed clawd-speed-3', blocks: [[0, 8.5, 2, 0.5, 'accent']] },
];

/** One drawing per pose, back to front */
export const CLAWD_RIG: Record<ClawdPose, ClawdPart[]> = {
  waiting: [crab({ eyes: 'open', left: 'down', right: 'down' })],
  working: [crab({ eyes: 'low', left: 'front', right: 'front', hold: LAPTOP }), ...DOTS],
  happy: [crab({ eyes: 'happy', left: 'up', right: 'up', cheeks: true, mouth: 'smile' }), ...CONFETTI],
  worried: [crab({ eyes: 'up', left: 'open', right: 'open', mouth: 'wavy' }), SWEAT],
  failed: [crab({ eyes: 'cross', left: 'down', right: 'down' }), ALERT],
  sleeping: [crab({ eyes: 'closed', left: 'down', right: 'down', cheeks: true }), ...ZZZ],
  shrug: [crab({ eyes: 'open', left: 'open', right: 'open', mouth: 'flat' })],
  confused: [crab({ eyes: 'puzzled', left: 'down', right: 'up' }), QUESTION],
  offering: [crab({ eyes: 'big', left: 'carry', right: 'carry', cheeks: true, hold: ENVELOPE })],
  delivering: [...SPEED, crab({ eyes: 'ahead', left: 'carry', right: 'carry', hold: ENVELOPE })],
  reading: [crab({ eyes: 'low', left: 'front', right: 'front', hold: PAGE })],
  timing: [crab({ eyes: 'half', left: 'down', right: 'lift', hold: HOURGLASS })],
};
