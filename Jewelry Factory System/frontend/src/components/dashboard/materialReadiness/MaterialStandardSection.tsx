import { useEffect, useState } from 'react';
import { fetchPackagingStandard } from '../../../services/materialForecastAPI';
import type { PackagingStandard } from '../../../types/materialForecast';
import { PackagingStandardList } from './PackagingStandardList';

interface MaterialStandardSectionProps {
  itemNo: string;
  shipTo: string;
}

interface Loaded {
  key: string;
  data: PackagingStandard | null;
  error: string | null;
}

/** Standard packaging of one order line (item + ship-to), read when the drawer opens. Reference only. */
export function MaterialStandardSection({ itemNo, shipTo }: MaterialStandardSectionProps) {
  const key = `${itemNo}|${shipTo}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchPackagingStandard(itemNo, shipTo, controller.signal)
      .then(data => setLoaded({ key, data, error: null }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoaded({ key, data: null, error: err instanceof Error ? err.message : 'Could not read the standard packaging list' });
      });
    return () => controller.abort();
  }, [itemNo, shipTo, key]);

  const current = loaded && loaded.key === key ? loaded : null;

  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="m-0 text-[length:var(--erp-text-body)] font-bold text-[var(--color-text-primary)]">Standard packaging</h3>
      <p className="m-0 text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">
        From the Item Cost program for this ship-to. For reference: the list has no quantity per piece, so it does not change the status above.
      </p>
      {!current && <div className="h-24 rounded-sm bg-[var(--color-ui-raised)] opacity-60" aria-busy="true" />}
      {current?.error && <p className="m-0" style={{ color: 'var(--color-danger-600)' }}>{current.error}</p>}
      {current?.data && (current.data.found
        ? <PackagingStandardList slots={current.data.slots} hideLabels />
        : <p className="m-0 text-[var(--color-text-tertiary)]">No standard on file for this item and ship-to.</p>)}
    </section>
  );
}
