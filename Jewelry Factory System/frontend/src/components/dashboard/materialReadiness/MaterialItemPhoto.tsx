import { useState } from 'react';
import { Gem } from 'lucide-react';
import { psPhotoUrl, fittingPhotoUrl, attachPhotoFallback } from '../../../utils/photoUrl';

/** Product photos on the Photo Bridge are all 1024x768 (4:3 landscape) */
const PHOTO_RATIO = 4 / 3;

interface MaterialItemPhotoProps {
  /** Product item number (photo from the Photo Bridge) */
  itemNo?: string;
  /** Part (finding) code: photo from CostDB instead of the product photo */
  partCode?: string;
  /** Height in px; the width follows the photo's 4:3 ratio unless `width` is given */
  size: number;
  width?: number;
}

/**
 * Item photo from the Photo Bridge; lazy-loaded, falls back to an icon when the file is missing.
 * The frame has the photo's own 4:3 shape and shows the whole picture (object-contain, no zoom, no crop), like the
 * Top Item Gallery: a tall piece such as a necklace is never cut, and the white margin merges with the white canvas.
 */
export function MaterialItemPhoto({ itemNo, partCode, size, width }: MaterialItemPhotoProps) {
  const [missing, setMissing] = useState(false);
  const w = width ?? Math.round(size * PHOTO_RATIO);
  return (
    <span
      className="shrink-0 inline-flex items-center justify-center overflow-hidden rounded-md bg-[var(--color-product-canvas)] text-[var(--color-text-tertiary)]"
      style={{ width: w, height: size }}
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
          width={w}
          height={size}
          className="w-full h-full object-contain"
          onError={e => attachPhotoFallback(e, itemNo ?? partCode, () => setMissing(true))}
        />
      )}
    </span>
  );
}
