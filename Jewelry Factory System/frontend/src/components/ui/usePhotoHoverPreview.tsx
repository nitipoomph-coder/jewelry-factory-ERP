// src/components/ui/usePhotoHoverPreview.tsx
// Shared hover preview for item photos (PO Tracker list and Order Detail lines).
// After a short pause on a thumbnail, a larger copy appears beside it, so moving the mouse down a
// table does not load every big photo. Hidden on mouse leave and on any scroll (its position would
// be stale). Photo: the PS file, then the CAD file if PS is missing.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const PREVIEW_SIZE = 260;
const PREVIEW_DELAY_MS = 200;

export function usePhotoHoverPreview(itemNo?: string | null): {
  onMouseEnter: (e: React.MouseEvent<HTMLElement>) => void;
  onMouseLeave: () => void;
  close: () => void;
  preview: ReactNode;
} {
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const cleanItem = itemNo?.trim();

  const close = () => {
    window.clearTimeout(timer.current);
    setPos(null);
  };

  const onMouseEnter = (e: React.MouseEvent<HTMLElement>) => {
    if (!cleanItem) return;
    const target = e.currentTarget;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const r = target.getBoundingClientRect();
      const gap = 10;
      // Right of the thumbnail, or left when there is no room; kept inside the window vertically
      const left = r.right + gap + PREVIEW_SIZE <= window.innerWidth ? r.right + gap : Math.max(8, r.left - gap - PREVIEW_SIZE);
      const top = Math.min(Math.max(8, r.top + r.height / 2 - PREVIEW_SIZE / 2), window.innerHeight - PREVIEW_SIZE - 8);
      setPos({ left, top });
    }, PREVIEW_DELAY_MS);
  };

  useEffect(() => {
    if (!pos) return;
    const onScroll = () => setPos(null);
    window.addEventListener('scroll', onScroll, true);
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [pos]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const preview = pos && cleanItem
    ? createPortal(
      <div
        aria-hidden="true"
        style={{
          position: 'fixed',
          left: pos.left,
          top: pos.top,
          zIndex: 9000,
          width: PREVIEW_SIZE,
          height: PREVIEW_SIZE,
          padding: 8,
          borderRadius: 8,
          background: 'var(--color-ui-surface)',
          boxShadow: 'var(--shadow-dropdown)',
          pointerEvents: 'none',
        }}
      >
        <img
          src={`/api/photos/ps/${encodeURIComponent(cleanItem)}`}
          alt=""
          style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
          onError={(e) => {
            const img = e.currentTarget;
            if (!img.dataset.triedCad) {
              img.dataset.triedCad = 'true';
              img.src = `/api/photos/cad/${encodeURIComponent(cleanItem)}`;
            }
          }}
        />
      </div>,
      document.body,
    )
    : null;

  return { onMouseEnter, onMouseLeave: close, close, preview };
}
