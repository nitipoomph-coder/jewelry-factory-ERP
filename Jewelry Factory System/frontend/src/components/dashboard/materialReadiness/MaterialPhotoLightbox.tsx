import { createPortal } from 'react-dom';

export interface LightboxPhoto {
  src: string;
  /** Tried once when `src` fails (product photo: the CAD picture) */
  fallback?: string;
  title: string;
  desc?: string;
}

interface MaterialPhotoLightboxProps {
  photo: LightboxPhoto;
  onClose: () => void;
}

/** Enlarged photo over the page (above the drawers). The owner handles Escape, so the drawer can close the photo first. */
export function MaterialPhotoLightbox({ photo, onClose }: MaterialPhotoLightboxProps) {
  return createPortal(
    <div
      className="fixed inset-0 z-[1001] flex items-center justify-center p-4 bg-[var(--color-overlay-scrim)]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Photo of ${photo.title}`}
    >
      <figure className="m-0 flex flex-col items-center gap-2 max-w-full" onClick={e => e.stopPropagation()}>
        <img
          src={photo.src}
          alt={photo.desc || photo.title}
          onError={e => {
            const img = e.currentTarget;
            if (photo.fallback && !img.dataset.triedFallback) {
              img.dataset.triedFallback = 'true';
              img.src = photo.fallback;
            }
          }}
          className="block bg-[var(--color-ui-surface)] rounded-md object-contain"
          style={{ width: 'auto', height: 'auto', minWidth: 'min(480px, 90vw)', maxWidth: 'min(760px, 92vw)', maxHeight: '72vh' }}
        />
        <figcaption className="text-center text-[length:var(--erp-text-body)] text-[var(--color-text-primary)]">
          <strong>{photo.title}</strong>
          {photo.desc && <div className="max-w-[640px] text-[length:var(--erp-text-dense)] text-[var(--color-text-secondary)]">{photo.desc}</div>}
        </figcaption>
      </figure>
    </div>,
    document.body,
  );
}
