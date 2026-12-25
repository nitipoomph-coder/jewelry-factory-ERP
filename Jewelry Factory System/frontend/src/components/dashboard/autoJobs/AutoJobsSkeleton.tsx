import './autoJobs.css';
import './jobPanel.css';

const bar = (height: number, width: string | number = '100%') => <div className="app-skeleton" style={{ height, width, borderRadius: 4 }} />;
const MAILS = [0, 1, 2, 3];
const STEPS = [70, 120, 80, 110, 50];

/** First load: the same places as the page: the summary band, the Routines list, and on the right the answer, the tabs and the sheet of today */
export function AutoJobsSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading auto jobs" className="flex flex-col gap-3 flex-1 min-h-0">
      <div className="autojobs-band"><div className="app-skeleton autojobs-band__loading" /><div className="autojobs-band__words"><div className="flex min-w-0 flex-[1_1_320px] flex-col gap-2 py-0.5">{bar(16, 'min(420px, 80%)')}{bar(12, 'min(260px, 60%)')}</div>{bar(24, 'min(340px, 100%)')}</div></div>
      <div className="autojobs-layout">
        <div className="autojobs-routines">
          <div className="autojobs-routines__title">{bar(24, 80)}</div>
          <div className="autojobs-list">
            {MAILS.map(i => (
              <div key={i} className="autojobs-list__item">
                {bar(22, 32)}
                <div className="flex flex-1 flex-col gap-1.5">{bar(13, '55%')}{bar(11, '75%')}</div>
              </div>
            ))}
          </div>
        </div>
        <div className="job-panel">
          <div className="job-head">
            <div className="job-head__clawd app-skeleton" style={{ width: 80, height: 55, borderRadius: 4 }} />
            <div className="flex flex-col gap-2">{bar(24, 'min(340px, 90%)')}{bar(16, 'min(420px, 100%)')}</div>
          </div>
          <div className="job-tabs">{[58, 96, 50, 66].map(width => <div key={width} className="job-tab">{bar(20, width)}</div>)}</div>
          <div className="job-tabpanel">
            <div className="flex max-w-[752px] flex-col gap-4 pt-1">
              {STEPS.map((width, i) => <div key={i} className="grid grid-cols-[172px_1fr_1fr] gap-4 max-[620px]:grid-cols-[78px_1fr_1fr]">{bar(22, Math.min(width + 40, 150))}{bar(22, `${width}px`)}{bar(22, `${width}px`)}</div>)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
