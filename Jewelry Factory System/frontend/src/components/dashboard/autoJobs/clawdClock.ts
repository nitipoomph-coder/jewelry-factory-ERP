/**
 * One slow clock for every Clawd on the page. The moves are written in clawd.css; the clock pauses them and moves their time forward itself.
 * Clawd is pixel style (it jumps, it never slides), so 10 steps a second look the same as 60 frames a second and cost the browser about a third.
 * Without the Web Animations API the CSS simply runs by itself.
 */
const STEP_MS = 100;

interface Crab {
  startedAt: number;
  moves: Animation[];
}

const crabs = new Set<Crab>();
let timer: ReturnType<typeof setInterval> | null = null;

function step(): void {
  if (document.hidden) return;
  const now = performance.now();
  // All reads before the first write: a read in between would make the browser work out the styles again for every part
  for (const crab of crabs) {
    if (crab.moves[0]?.playState === 'idle') crab.moves = []; // motion was just turned off in the system settings
  }
  for (const crab of crabs) {
    for (const move of crab.moves) move.currentTime = now - crab.startedAt;
  }
}

/** Puts the moves of one drawing on the clock, from their first step. Call it again when the pose changes. Returns the function that takes it off. */
export function startClawd(svg: SVGSVGElement): () => void {
  if (typeof svg.getAnimations !== 'function') return () => {};
  // Only the moves of clawd.css. With reduced motion a change of colour is a (very short) transition too, and that one must run by itself.
  const crab: Crab = { startedAt: performance.now(), moves: svg.getAnimations({ subtree: true }).filter(move => move instanceof CSSAnimation) };
  for (const move of crab.moves) move.pause();
  crabs.add(crab);
  timer ??= setInterval(step, STEP_MS);
  return () => {
    crabs.delete(crab);
    if (crabs.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
}
