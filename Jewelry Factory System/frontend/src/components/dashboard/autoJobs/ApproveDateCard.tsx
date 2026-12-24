import { useState } from 'react';
import { Mail } from 'lucide-react';
import { ErpSegmentedControl } from '../../ui/ErpButtons';
import type { ApprovePeek, AutoJobRoundView, AutoJobRunAction, AutoJobView, MailPreview } from '../../../types/autoJobs';
import { TODAY_STATUS_META, fmtCountdown, fmtMoney, fmtStamp, fmtThaiDateTime, fmtWhole, roundName } from './autoJobFormat';
import { ApproveDateExcelSwitch } from './ApproveDateExcelSwitch';
import { ApproveDateManualRun } from './ApproveDateManualRun';
import { JobRecipients } from './JobRecipients';
import { PipelineSteps } from './PipelineSteps';

interface ApproveDateCardProps {
  job: AutoJobView;
  /** Current time (epoch ms), ticked by the page so countdowns move */
  now: number;
  /** Run now panel (really sends now, preview, order check). Left out in the preview. */
  manual?: {
    run: (jobId: string, action: AutoJobRunAction) => Promise<string>;
    peek: (jobId: string) => Promise<ApprovePeek>;
    preview: (jobId: string) => Promise<MailPreview>;
    /** Downloads the Excel file of the orders waiting now; returns the file name */
    excel: (jobId: string) => Promise<string>;
  };
}

/** What a round sent (or is about to): "29 orders · 9,004 pcs · $134,987.55" and the day it looked from. */
function RoundResult({ round }: { round: AutoJobRoundView }) {
  const s = round.summary;
  if (!s) return null;
  const scope = s.since ? `Since ${fmtStamp(s.since).trim()}` : s.from && s.to ? `Window ${fmtStamp(s.from)} – ${fmtStamp(s.to)}` : ''; // rounds saved before the ledger have a time window
  return (
    <span className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]">
      <span>Orders <strong className="text-[var(--color-text-primary)]">{fmtWhole(s.orders)}</strong></span>
      <span>Pieces <strong className="text-[var(--color-text-primary)]">{fmtWhole(s.qty)}</strong></span>
      <span>Amount <strong className="text-[var(--color-text-primary)]">${fmtMoney(s.usd)}</strong></span>
      {s.eur > 0 && <span>Amount <strong className="text-[var(--color-text-primary)]">€{fmtMoney(s.eur)}</strong></span>}
      {s.silverG != null && <span>Silver <strong className="text-[var(--color-text-primary)]">{fmtMoney(s.silverG)} g</strong></span>}
      {scope && <span className="text-[var(--color-text-tertiary)]">{scope}</span>}
    </span>
  );
}

/** One round: name and time, status, the step line, what it sent, and its message. Rounds are separated by hairlines only. */
function RoundRow({ round, now }: { round: AutoJobRoundView; now: number }) {
  const meta = TODAY_STATUS_META[round.status];
  const nextMs = round.nextAt ? Date.parse(round.nextAt) - now : null;
  return (
    <section aria-label={`${roundName(round.time)} round`} className="flex flex-col gap-2 py-2 border-b border-[var(--color-border-light)]">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h3 className="m-0 flex items-baseline gap-2 text-[length:var(--erp-text-body)] font-bold text-[var(--color-text-primary)]">
          {roundName(round.time)} round
          <span className="font-normal text-[var(--color-text-tertiary)]">Daily {round.time}</span>
        </h3>
        <span role="status" className="inline-flex items-center gap-1.5 text-[length:var(--erp-text-body)] font-bold" style={{ color: meta.color }}>
          <span aria-hidden="true" className="inline-block rounded-full" style={{ width: 8, height: 8, background: meta.color }} />
          {meta.label}
        </span>
      </div>
      <PipelineSteps steps={round.steps} />
      <div style={{ minHeight: 24 }} className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
        <RoundResult round={round} />
        <p className="m-0 text-[length:var(--erp-text-body)]" style={{ minHeight: 20, color: round.status === 'gave_up' || round.status === 'retrying' ? meta.color : 'var(--color-text-secondary)' }}>
          {round.status === 'ok' && round.summary ? 'Sent' : round.message}
          {round.attempts > 1 && <span className="text-[var(--color-text-tertiary)]"> · attempts {round.attempts}</span>}
          {round.nextAt && nextMs != null && (round.status === 'waiting' || round.status === 'retrying') && (
            <span className="text-[var(--color-text-tertiary)]"> · {round.status === 'retrying' ? 'next attempt' : 'next run'} {fmtThaiDateTime(round.nextAt)} · in {fmtCountdown(nextMs)}</span>
          )}
        </p>
      </div>
    </section>
  );
}

/** The round that matters now (same rule as the backend): one that is working, else retrying, else the next waiting one, else the last of the day */
function focusRound(rounds: AutoJobRoundView[]): AutoJobRoundView {
  return rounds.find(r => r.status === 'running')
    ?? rounds.find(r => r.status === 'retrying')
    ?? rounds.find(r => r.status === 'waiting')
    ?? rounds[rounds.length - 1];
}

/** Approve Date job: the status of one round at a time (the one that matters now, the other is one click away), the recipients, the Excel file switch and the Run now panel. */
export function ApproveDateCard({ job, now, manual }: ApproveDateCardProps) {
  // Show the mail server answers of the latest round that sent; before any round sent, the round that matters now
  const sent = [...job.rounds].reverse().find(r => r.recipients.some(rc => rc.result !== 'not_sent'));
  const recipients = (sent ?? job.rounds[0]).recipients;

  // Only one round is drawn so the page stays short; it follows the round that matters now until someone picks a round
  const [picked, setPicked] = useState<string | null>(null);
  const shown = job.rounds.find(r => r.time === picked) ?? focusRound(job.rounds);

  return (
    <section aria-label={job.label} className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Mail size={16} aria-hidden="true" className="shrink-0 text-[var(--color-text-secondary)]" />
        <h2 className="m-0 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]">{job.label}</h2>
        <span className="text-[length:var(--erp-text-body)] text-[var(--color-text-tertiary)]">Daily {job.times.join(' and ')} (Thailand time)</span>
        {job.rounds.length > 1 && (
          <div className="ml-auto">
            <ErpSegmentedControl
              ariaLabel="Round"
              value={shown.time}
              onChange={setPicked}
              options={job.rounds.map(r => ({ value: r.time, label: `${roundName(r.time)} ${r.time}` }))}
            />
          </div>
        )}
      </div>

      <div className="flex flex-col border-t border-[var(--color-border-light)] mt-2">
        <RoundRow key={shown.time} round={shown} now={now} />
      </div>

      <JobRecipients recipients={recipients} />

      {/* Live page only (the sample preview has no backend to save to) */}
      {manual && <ApproveDateExcelSwitch />}

      {manual && (
        <div className="border-t border-[var(--color-border-light)] pt-3 mt-1">
          <ApproveDateManualRun
            disabled={job.rounds.some(r => r.status === 'running') || !job.enabled}
            disabledReason={job.rounds.some(r => r.status === 'running') ? 'A run is working now.' : !job.enabled ? 'This job is disabled.' : undefined}
            recipientCount={recipients.length}
            onRun={() => manual.run(job.id, 'mail')}
            onPeek={() => manual.peek(job.id)}
            onPreview={() => manual.preview(job.id)}
            onDownload={() => manual.excel(job.id)}
          />
        </div>
      )}
    </section>
  );
}
