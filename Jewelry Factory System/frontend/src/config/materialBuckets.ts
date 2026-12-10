// Material Readiness buckets — single source of truth for ids, labels, colours and icons.
// Bucket rules live in backend/services/materialForecastService.js (docs/modules/material-forecast.md §7).

import { AlertTriangle, CheckCircle2, Clock, HelpCircle, PackageX, PlayCircle } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { MaterialBucketId } from '../types/materialForecast';

export interface MaterialBucketDef {
  id: MaterialBucketId;
  label: string;
  /** One line of "what to do", shown under the column title and as a tooltip */
  action: string;
  /** CSS custom property that carries the bucket colour (theme token) */
  color: string;
  icon: LucideIcon;
  /** Shown as a column on the Board (the other two stay as counts only) */
  onBoard: boolean;
}

export const MATERIAL_BUCKETS: MaterialBucketDef[] = [
  { id: 'shortDueSoon', label: 'Short · Due Soon', action: 'Chase the purchase now', color: 'var(--color-danger-500)', icon: AlertTriangle, onBoard: true },
  { id: 'shortWaiting', label: 'Short · Waiting', action: 'Parts are coming or there is time left', color: 'var(--color-warning-500)', icon: Clock, onBoard: true },
  { id: 'readyDueSoon', label: 'Ready · Due Soon', action: 'All parts in stock: release first', color: 'var(--color-success-500)', icon: PlayCircle, onBoard: true },
  { id: 'readyLater', label: 'Ready · Time Left', action: 'All parts in stock: can wait', color: 'var(--color-info-500)', icon: CheckCircle2, onBoard: true },
  { id: 'noRecipe', label: 'No Recipe', action: 'No findings recipe in FD: check by hand', color: 'var(--color-text-tertiary)', icon: HelpCircle, onBoard: false },
  { id: 'done', label: 'Done', action: 'Findings issued or order finished', color: 'var(--color-text-tertiary)', icon: PackageX, onBoard: false },
];

export const MATERIAL_BUCKET_BY_ID: Record<MaterialBucketId, MaterialBucketDef> = Object.fromEntries(
  MATERIAL_BUCKETS.map(b => [b.id, b]),
) as Record<MaterialBucketId, MaterialBucketDef>;

/** Board column cap: photos hit the Photo Bridge, so only the worst N per column are drawn */
export const BOARD_CARDS_PER_COLUMN = 12;
/** Timeline row cap, for the same reason */
export const TIMELINE_MAX_ROWS = 40;
/** Table rows drawn before "Show more" */
export const TABLE_PAGE_SIZE = 100;
/** Parts view rows drawn before "Show more": each row has a part photo, so keep it near the 50-photo cap */
export const PARTS_PAGE_SIZE = 50;

/**
 * Order types (first 3 letters of OrdNo) that PK holds packaging need rows for. Measured 2026-12-10 on open lines:
 * BBC 424 of 4,239 have rows; BBQ, BBX, BBT, LBS, BBS, BBK, BBA, BBR, LBC, LBT have none at all (0 of ~1,000).
 * A BBC line with no rows is a data gap to chase; any other type with no rows is expected.
 */
export const PK_ORDER_PREFIXES: readonly string[] = ['BBC'];

export const NEAR_DUE_DEFAULT_DAYS = 30;

/**
 * Warning bar about FD issue history, shown at the top of the page (observed 2026-12-07: 37 issue rows left in
 * FDOutStockDT, down from 7,673; issue document FDO26110005 was taken out on 2026-12-02 and no issue was keyed after 2026-12-01).
 * Shown only while few lines with a findings recipe are marked as started, so it disappears by itself once FD issues
 * are recorded again. Remove this block and its use in MaterialReadinessDashboard when the FD data is confirmed healthy.
 */
export const FD_ISSUE_NOTE_MIN_LINES = 20;
export const FD_ISSUE_NOTE_MAX_STARTED_SHARE = 0.1;

/** Text colour per message tone (theme tokens; every one passes contrast on the surface colours) */
export const MATERIAL_TONE_COLOR = {
  bad: 'var(--color-danger-600)',
  warn: 'var(--color-warning-600)',
  ok: 'var(--color-success-500)',
  muted: 'var(--color-text-tertiary)',
} as const;
