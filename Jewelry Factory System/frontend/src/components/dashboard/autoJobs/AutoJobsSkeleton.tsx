/** First-load skeleton: same footprint as the mascot band, the job header, the four steps (with the marker row), and the first rows. */
export function AutoJobsSkeleton() {
  return (
    <div role="status" className="flex flex-col gap-3 min-h-0" aria-busy="true" aria-label="Loading auto jobs">
      <div className="flex flex-col min-[561px]:flex-row items-start min-[561px]:items-center gap-x-6 gap-y-4">
        <div className="app-skeleton shrink-0" style={{ height: 88, width: 128, borderRadius: 4 }} />
        <div className="app-skeleton w-full flex-1" style={{ height: 98, borderRadius: 6 }} />
      </div>
      <div className="app-skeleton" style={{ height: 22, width: 'min(320px, 80%)', borderRadius: 4 }} />
      <div className="flex items-start">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="flex-1 flex flex-col items-center gap-1.5 px-1" style={{ paddingTop: 40 }}>
            <div className="app-skeleton" style={{ height: 28, width: 28, borderRadius: 14 }} />
            <div className="app-skeleton" style={{ height: 12, width: '60%', borderRadius: 3 }} />
            <div className="app-skeleton" style={{ height: 10, width: '40%', borderRadius: 3 }} />
          </div>
        ))}
      </div>
      <div className="app-skeleton" style={{ height: 18, width: 'min(520px, 90%)', borderRadius: 4 }} />
      <div className="flex flex-col">
        <div className="bg-[var(--color-table-header)]" style={{ height: 36 }} />
        {Array.from({ length: 3 }).map((_, r) => (
          <div key={r} className="flex gap-4 py-2.5 border-b border-[var(--color-border-light)]">
            <div className="app-skeleton" style={{ height: 14, width: '34%', borderRadius: 3 }} />
            <div className="app-skeleton" style={{ height: 14, width: '10%', borderRadius: 3 }} />
            <div className="app-skeleton" style={{ height: 14, width: '24%', borderRadius: 3 }} />
          </div>
        ))}
      </div>
    </div>
  );
}
