import { useState } from 'react';
import type { MaterialLine, MaterialPart } from '../../../types/materialForecast';
import { MaterialPartsTable } from './MaterialPartsTable';
import { PackagingStockTable } from './PackagingStockTable';
import { CHIP_CLASS } from './materialFormat';

interface MaterialPartsViewProps {
  parts: MaterialPart[];
  lines: MaterialLine[];
  onOpenPart: (part: MaterialPart) => void;
}

type PartsMode = 'inView' | 'packagingStock';

const MODES: { value: PartsMode; label: string }[] = [
  { value: 'inView', label: 'Parts in view' },
  { value: 'packagingStock', label: 'Packaging stock' },
];

/** Parts tab: the parts used by the lines in view, or packaging stock against its minimum (not tied to the filters). */
export function MaterialPartsView({ parts, lines, onOpenPart }: MaterialPartsViewProps) {
  const [mode, setMode] = useState<PartsMode>('inView');
  return (
    <div className="flex flex-col gap-2 min-h-0">
      <div className="flex items-center gap-2" role="group" aria-label="Parts list">
        {MODES.map(m => (
          <button
            key={m.value}
            type="button"
            aria-pressed={mode === m.value}
            onClick={() => setMode(m.value)}
            className={CHIP_CLASS}
            style={mode === m.value ? { background: 'var(--color-ui-selected)', borderColor: 'var(--color-ui-interactive)' } : undefined}
          >
            {m.label}
          </button>
        ))}
      </div>
      {mode === 'inView' ? <MaterialPartsTable parts={parts} lines={lines} onOpenPart={onOpenPart} /> : <PackagingStockTable />}
    </div>
  );
}
