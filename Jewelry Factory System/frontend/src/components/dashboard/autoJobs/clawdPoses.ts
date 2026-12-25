/**
 * Clawd, the Auto Jobs mascot: the names of the poses and the size of the drawing.
 * clawdRig.ts draws each pose, clawd.css moves it. Every pose stays inside the grid, so a list that scrolls never cuts it.
 */
export type ClawdPose =
  // What a scheduled job is doing
  | 'waiting' | 'working' | 'happy' | 'worried' | 'failed' | 'sleeping' | 'shrug' | 'confused'
  // Mail work on the Test Mail page: asks before a send, carries the mail, reads a mail, waits for the next test
  | 'offering' | 'delivering' | 'reading' | 'timing';

/** The drawing is a grid of 16 x 11 cells; blocks may use half cells */
export const CLAWD_COLS = 16;
export const CLAWD_ROWS = 11;
