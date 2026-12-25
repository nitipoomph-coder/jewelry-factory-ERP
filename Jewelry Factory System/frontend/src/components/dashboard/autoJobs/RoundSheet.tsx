import type { CSSProperties } from 'react';
import { Check, Circle, Loader2, Minus, X } from 'lucide-react';
import type { AutoJobRoundView, AutoJobStep, AutoJobView } from '../../../types/autoJobs';
import { fmtMoney, fmtThaiDay, fmtThaiTime, fmtWhole } from './autoJobFormat';
import { messageParts, roundMeta, sentence, splitPress, type Press } from './jobStory';
import './jobPanel.css';

const DANGER = 'var(--color-danger-600)';

interface Cell {
  main: string;
  /** Smaller lines under it */
  sub?: string[];
  /** Color of the text when the step needs attention */
  color?: string;
}

/** One round with its message taken apart, so every fact is said once: in the cell of its step, or else in the Note row */
interface Column {
  round: AutoJobRoundView;
  /** Who ended the round by hand */
  press: Press | null;
  /** The parts of the message that belong to no cell yet */
  parts: string[];
  /** Why the round failed */
  reason: string;
  /** The step that shows the reason; the ones after it only say that they failed */
  failed?: AutoJobStep;
  /** Old Pending Orders: its mails and the orders in each. It writes them in the message only. */
  mails?: { count: string; groups: { name: string; orders: number }[] };
}

function columnOf(round: AutoJobRoundView): Column {
  const { press, rest } = splitPress(round.message);
  const parts = round.status === 'ok' ? messageParts(rest) : [];
  const [, count, groups] = /^(\d+ mails?): (.+)$/.exec(parts[0] ?? '') ?? [];
  return {
    round, press, parts,
    reason: sentence(messageParts(rest.replace(/^(Gave up after \d+ attempt\(s\)|Missed): /, '')).join('. ')),
    failed: round.steps.find(s => s.state === 'failed'),
    mails: groups ? { count, groups: groups.split(', ').map(g => ({ name: g.replace(/ \d+$/, ''), orders: Number(/\d+$/.exec(g)?.[0] ?? 0) })) } : undefined,
  };
}

/** "database saved 261225 (SilverRate 43.00, TT 33.75 Bangkok Bank ...)" as the two saved rates and, below, where the TT rate comes from; any other text stays as it is */
function saveCell(part: string): Cell {
  const inside = /^database saved \S+ \((.+)\)$/.exec(part)?.[1];
  if (!inside) return { main: sentence(part.replace(/^database /, '')) };
  const [, rates, source] = /^(SilverRate \S+, TT \S+) (.+)$/.exec(inside) ?? [];
  return rates ? { main: rates, sub: [source] } : { main: inside };
}

/** Who the mail server took the mail for. Only answers of this round count: an address added to the config later has none. */
function peopleCell({ round, parts }: Column, time: string): Cell {
  const accepted = round.recipients.filter(r => r.result === 'accepted').length;
  const rejected = round.recipients.filter(r => r.result === 'rejected').map(r => r.address);
  if (rejected.length) return { main: `${accepted} of ${accepted + rejected.length} people`, sub: [`Refused: ${rejected.join(', ')}`], color: DANGER };
  if (accepted) return { main: `${accepted} ${accepted === 1 ? 'person' : 'people'}` };
  // A mail with readers per sales group has no list here, only the refused addresses in its message
  const refused = parts.find(p => p.startsWith('rejected: '));
  return refused ? { main: 'Not for everyone', sub: [`Refused: ${refused.replace('rejected: ', '')}`], color: DANGER } : { main: time || 'Done' };
}

/** What the mail holds, from the step that read it */
function readCell({ round, mails }: Column, time: string): Cell {
  const { price, summary, sales } = round;
  if (price != null) return { main: `${price.toFixed(2)} USD/oz` };
  if (summary) {
    if (!summary.orders) return { main: 'No new orders', sub: ['The mail says so.'] };
    const amounts = [`$${fmtMoney(summary.usd)}`, ...(summary.eur > 0 ? [`€${fmtMoney(summary.eur)}`] : [])].join(' and ');
    const lines = [`${fmtWhole(summary.qty)} pcs${summary.silverG != null ? `, ${fmtMoney(summary.silverG)} g silver` : ''}`, amounts];
    if (summary.since) lines.push(`Approved since ${fmtThaiDay(summary.since)}`);
    return { main: `${fmtWhole(summary.orders)} ${summary.orders === 1 ? 'order' : 'orders'}`, sub: lines };
  }
  if (sales) return { main: `$${fmtMoney(sales.achieved)}`, sub: [`${fmtThaiDay(sales.from)} to ${fmtThaiDay(sales.to)}`, `${fmtWhole(sales.percent)} % of $${fmtMoney(sales.target)}, $${fmtMoney(sales.remaining)} to go`] };
  if (mails) return { main: `${fmtWhole(mails.groups.reduce((n, g) => n + g.orders, 0))} orders` };
  return { main: time || 'Done' };
}

/** The result of one step in one round. Steps are known by their key; a step nobody knows shows its time. */
function cellOf(step: AutoJobStep, column: Column): Cell {
  const { round, parts, press, failed, mails } = column;
  const time = step.at ? fmtThaiTime(step.at) : '';
  const saved = step.key === 'save' ? parts.find(p => p.startsWith('database ')) : undefined;
  switch (step.state) {
    case 'pending': return { main: '' };
    // Still "active" in a round that is over: the backend stopped in the middle, so nobody knows
    case 'active': return round.status === 'running' ? { main: 'Working…', color: 'var(--color-info-600)' } : { main: 'Not known', color: 'var(--color-text-tertiary)' };
    case 'skipped':
      if (saved) return { ...saveCell(saved), color: 'var(--color-text-secondary)' };
      return { main: press ? (step.key === 'save' ? 'Not saved' : step.key === 'send' ? 'No mail sent' : '') : round.status === 'ok' ? 'Skipped' : '', color: 'var(--color-text-secondary)' };
    // The red cross already says that it failed, so the text is the reason; the number of tries has its own row
    case 'failed':
      if (saved) return { main: sentence(saved.replace(/^database save failed: /, '')), color: DANGER };
      return { main: step === failed ? column.reason : 'Failed', color: DANGER };
    default:
      if (saved) return saveCell(saved);
      if (step.key === 'price' || step.key === 'read') return readCell(column, time);
      if (step.key === 'send' && mails) return { main: mails.count, sub: [mails.groups.map(g => `${g.name} ${g.orders}`).join(', ')] };
      if (step.key === 'accepted') return peopleCell(column, time);
      return { main: time || 'Done' };
  }
}

function StepMark({ state }: { state: AutoJobStep['state'] }) {
  switch (state) {
    case 'done': return <Check size={15} strokeWidth={2.75} aria-label="Done" className="text-[var(--color-success-600)]" />;
    case 'failed': return <X size={15} strokeWidth={2.75} aria-label="Failed" className="text-[var(--color-danger-600)]" />;
    case 'active': return <Loader2 size={15} strokeWidth={2.5} aria-label="Working" className="motion-safe:animate-spin text-[var(--color-info-600)]" />;
    case 'skipped': return <Minus size={15} strokeWidth={2.5} aria-label="Skipped" className="text-[var(--color-text-tertiary)]" />;
    default: return <Circle size={9} strokeWidth={2.5} aria-label="Not started" className="mx-[3px] text-[var(--color-border-strong)]" />;
  }
}

/** How often a round tried, and the last time; a press by hand is one of them */
function triesOf({ round, press }: Column): string {
  if (!round.attempts) return '';
  const more = round.attempts > 1;
  if (press) return `${round.attempts}, ${more ? 'the last ' : ''}by hand at ${press.time} (${press.user})`;
  const at = round.steps.find(s => s.key === 'scheduled')?.at;
  return at ? `${round.attempts}, ${more ? 'last ' : ''}at ${fmtThaiTime(at)}` : String(round.attempts);
}

/** What the message says and no cell shows */
function notesOf({ round, parts, reason, failed, mails }: Column): { lines: string[]; color?: string } {
  switch (round.status) {
    case 'ok': {
      const shown = round.price != null || !!round.summary || !!round.sales || !!mails;
      return { lines: parts.slice(shown ? 1 : 0).filter(p => !/^(database|rejected)/.test(p)).map(sentence) };
    }
    case 'skipped': return { lines: [reason] };
    case 'gave_up': case 'retrying': return failed ? { lines: [] } : { lines: [reason], color: round.attempts ? DANGER : undefined };
    default: return { lines: [] };
  }
}

/** Text of a row without a mark, in line with the cells above it */
const Plain = ({ lines, color }: { lines: string[]; color?: string }) => (
  <span className="round-cell"><span className="round-cell__mark" /><span className="min-w-0" style={{ color }}>{lines.map(line => <span key={line} className="block">{line}</span>)}</span></span>
);

/**
 * Today at a glance: the steps down the side, the rounds of today side by side, each cell the result of that step. The rounds compare by eye, so the page
 * needs no round picker and says every fact once. The steps come from the job, so a new job has its sheet by itself.
 */
export function RoundSheet({ job, schedulerEnabled }: { job: AutoJobView; schedulerEnabled: boolean }) {
  const columns = job.rounds.map(columnOf);
  const steps = job.rounds[0].steps.filter(s => s.key !== 'scheduled');
  const tries = columns.map(triesOf);
  const notes = columns.map(notesOf);

  return (
    <div className="round-sheet__scroll content-scrollbar">
      <table className="round-sheet" data-rounds={columns.length} style={{ '--rounds': columns.length } as CSSProperties}>
        <caption className="sr-only">Runs of {job.label} today, step by step</caption>
        <thead>
          <tr>
            <td />
            {columns.map(({ round }) => {
              const meta = roundMeta(round, schedulerEnabled);
              return (
                <th key={round.time} scope="col">
                  <span className="round-sheet__time">{round.time}</span>
                  <span className="round-sheet__state" style={{ color: meta.color }}>{meta.label}</span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {steps.map(({ key, label }) => (
            <tr key={key}>
              <th scope="row">{label}</th>
              {columns.map(column => {
                const step = column.round.steps.find(s => s.key === key);
                const cell = step ? cellOf(step, column) : { main: '' };
                return (
                  <td key={column.round.time}>
                    <span className="round-cell">
                      <span className="round-cell__mark">{step && <StepMark state={step.state === 'active' && column.round.status !== 'running' ? 'pending' : step.state} />}</span>
                      <span className="min-w-0">
                        <span className="round-cell__main" style={{ color: cell.color }}>{cell.main}</span>
                        {cell.sub?.map(line => <span key={line} className="round-cell__sub">{line}</span>)}
                      </span>
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
          {tries.some(Boolean) && (
            <tr className="round-sheet__meta">
              <th scope="row">Tries</th>
              {columns.map(({ round }, i) => <td key={round.time}><Plain lines={[tries[i]]} /></td>)}
            </tr>
          )}
          {notes.some(n => n.lines.length) && (
            <tr className="round-sheet__meta">
              <th scope="row">Note</th>
              {columns.map(({ round }, i) => <td key={round.time}><Plain {...notes[i]} /></td>)}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
