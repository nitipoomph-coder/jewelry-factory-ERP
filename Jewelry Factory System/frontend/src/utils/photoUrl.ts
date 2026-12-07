// ============================================================================
// photoUrl — single source of truth for product photo URLs (served from the network file share through the Photo Bridge)
// ----------------------------------------------------------------------------
// Every photo in the system comes from the network path (\\<PHOTO_SERVER>\Cost) through the backend
// endpoint /api/photos/ps/:itemNo (server.js — unauthenticated, res.sendFile)
//
// Relative path, so the Vite proxy (/api -> :3001) works from every host on the LAN
// <img> needs no token: the Photo Bridge is not behind the auth middleware
// ============================================================================

export const psPhotoUrl = (itemNo?: string | null): string =>
  itemNo ? `/api/photos/ps/${encodeURIComponent(itemNo)}` : '';

/** Photo of a part (finding) by its FD code, e.g. FS-EA009-003. Served from CostDB by routes/fittingPhotos.js. */
export const fittingPhotoUrl = (code?: string | null): string =>
  code ? `/api/photos/fitting/${encodeURIComponent(code)}` : '';

/**
 * onError handler for <img>: if the photo cannot load, hide it and call onMissing (if given)
 * to show a placeholder
 */
export function attachPhotoFallback(
  e: React.SyntheticEvent<HTMLImageElement, Event>,
  _itemNo?: string | null,
  onMissing?: () => void,
): void {
  const img = e.currentTarget;
  img.style.display = 'none';
  onMissing?.();
}
