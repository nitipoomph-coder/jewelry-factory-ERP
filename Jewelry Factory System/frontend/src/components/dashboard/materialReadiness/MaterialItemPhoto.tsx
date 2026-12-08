import { useState } from 'react';
import { Gem } from 'lucide-react';
import { psPhotoUrl, fittingPhotoUrl, attachPhotoFallback } from '../../../utils/photoUrl';

interface MaterialItemPhotoProps {
  /** Product item number (photo from the Photo Bridge) */
  itemNo?: string;
  /** Part (finding) code: photo from CostDB instead of the product photo */
  partCode?: string;
  /** Height in px (also the width unless `width` is given) */
  size: number;
  width?: number;
  /** `contain` shows the whole picture (part photos are 4:3 landscape); `cover` fills a square thumbnail */
  fit?: 'cover' | 'contain';
}

/**
 * Product photos follow one 1024x768 template: the piece in the middle, a small side view on the left and a size
 * label at the bottom, all on white. In a small square the white reads as a frame and the piece looks tiny, so the
 * thumbnail zooms in on the piece. 1.3 was checked on 12 real photos (2026-12-08): 1.45 cut earrings and bracelets.
 * Part photos are not zoomed: their size labels must stay readable. The enlarged view always shows the full photo.
 */
const PRODUCT_ZOOM = 1.3;
const PRODUCT_ZOOM_ORIGIN = '50% 36%';

/** Item photo from the Photo Bridge; lazy-loaded, falls back to an icon when the file is missing */
export function MaterialItemPhoto({ itemNo, partCode, size, width, fit = 'cover' }: MaterialItemPhotoProps) {
  const [missing, setMissing] = useState(false);
  const zoom = !partCode && fit === 'cover';
  return (
    <span
      className="shrink-0 inline-flex items-center justify-center overflow-hidden rounded-md bg-[var(--color-ui-raised)] text-[var(--color-text-tertiary)]"
      style={{ width: width ?? size, height: size }}
      aria-hidden="true"
    >
      {missing ? (
        <Gem size={Math.round(size / 3)} />
      ) : (
        <img
          src={partCode ? fittingPhotoUrl(partCode) : psPhotoUrl(itemNo)}
          alt=""
          loading="lazy"
          decoding="async"
          width={width ?? size}
          height={size}
          className={`w-full h-full ${fit === 'contain' ? 'object-contain' : 'object-cover'}`}
          style={zoom ? { transform: `scale(${PRODUCT_ZOOM})`, transformOrigin: PRODUCT_ZOOM_ORIGIN } : undefined}
          onError={e => attachPhotoFallback(e, itemNo ?? partCode, () => setMissing(true))}
        />
      )}
    </span>
  );
}
