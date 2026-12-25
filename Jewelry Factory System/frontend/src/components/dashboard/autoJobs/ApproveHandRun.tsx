import { FileSpreadsheet, Mail } from 'lucide-react';
import { downloadApproveExcel, fetchApprovePeek } from '../../../services/autoJobsAPI';
import type { ApprovePeek, AutoJobRunAction } from '../../../types/autoJobs';
import { fmtMoney, fmtThaiDay, fmtWhole } from './autoJobFormat';
import { FactList, HandNow, RunNow } from './HandRunParts';
import { pressEffect } from './jobStory';
import { NO_READERS, ordersText, peopleText, useHandRun, whyClosed, type HandTabProps } from './useHandRun';
import './jobPanel.css';

const EXCEL_PREFIX = 'BBC'; // the Excel file holds these orders only (backend/jobs/approveExcel.js)

interface CustomerGroup {
  code: string;
  count: number; // every order of the customer (BBT included, like the mail)
  counted: number; // orders left after the excluded prefixes (BBT)
  qty: number;
  qtyN: number;
  usd: number;
  usdN: number;
  eur: number;
  eurN: number;
  silverG: number;
}

const startsWithAny = (orderNo: string, prefixes: string[]): boolean => {
  const no = orderNo.toUpperCase();
  return prefixes.some(p => no.startsWith(p));
};

/**
 * Same rule as the mail (jobs/approveDateJob.js): largest Amount $ first, then customers with only EUR orders (largest EUR first), then
 * customers with nothing counted (all BBT); ties by customer code. Orders counts every order; the other columns leave out the excluded prefixes.
 */
function groupByCustomer(orders: ApprovePeek['orders'], excluded: string[], qtyExcluded: string[]): CustomerGroup[] {
  const groups = new Map<string, CustomerGroup>();
  for (const o of orders) {
    let g = groups.get(o.customer);
    if (!g) { g = { code: o.customer, count: 0, counted: 0, qty: 0, qtyN: 0, usd: 0, usdN: 0, eur: 0, eurN: 0, silverG: 0 }; groups.set(o.customer, g); }
    g.count += 1;
    if (startsWithAny(o.orderNo, excluded)) continue;
    g.counted += 1;
    if (!startsWithAny(o.orderNo, qtyExcluded)) { g.qty += o.qty || 0; g.qtyN += 1; }
    if (o.currency === 'EUR') { g.eur += o.amountOrder || 0; g.eurN += 1; } else { g.usd += o.amountUsd || 0; g.usdN += 1; }
    g.silverG += o.silverG || 0;
  }
  const cents = (x: number) => Math.round(x * 100);
  const tier = (g: CustomerGroup) => (g.usdN ? 0 : g.eurN ? 1 : 2);
  return [...groups.values()].sort((a, b) => (
    tier(a) - tier(b)
    || (tier(a) === 0 ? cents(b.usd) - cents(a.usd) : tier(a) === 1 ? cents(b.eur) - cents(a.eur) : 0)
    || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)
  ));
}

const COLUMNS = ['Customer', 'Orders', 'Quantity', 'Amount $', 'Amount €', 'Silver (g)'];

/** A blank cell = nothing to show, no dash. Dollars and euros are never mixed or converted. */
const cellsOf = (g: CustomerGroup): string[] => [
  g.code, fmtWhole(g.count), g.qtyN ? fmtWhole(g.qty) : '', g.usdN ? fmtMoney(g.usd) : '', g.eurN ? fmtMoney(g.eur) : '', g.counted ? fmtMoney(g.silverG) : '',
];

/** Which orders are not in the numbers, and why */
function notesOf(peek: ApprovePeek): string[] {
  const { alreadyMailed, skippedApprovers, summary: s } = peek;
  const are = (n: number) => (n === 1 ? 'is' : 'are');
  return [
    alreadyMailed > 0 && `${ordersText(alreadyMailed)} approved since ${fmtThaiDay(peek.since)} ${are(alreadyMailed)} not listed: an earlier mail already had ${alreadyMailed === 1 ? 'it' : 'them'}.`,
    skippedApprovers > 0 && `${ordersText(skippedApprovers)} approved in one click by Sales Assistant or ADMINISTRATOR ${are(skippedApprovers)} left out, like the legacy mail.`,
    !!s?.leftOutOfTotals && `${s.excludedPrefixes.join(', ')}: ${ordersText(s.leftOutOfTotals)} counted under Orders only, not in quantity, amounts and silver.`,
    !!s?.leftOutOfQty && `${(s.qtyExcludedPrefixes ?? []).join(', ')}: ${ordersText(s.leftOutOfQty)} not in quantity.`,
  ].filter(line => line !== false);
}

/**
 * Approve Date by hand, at any time of any day: the orders Sales approved that no mail has carried yet, the same ones the next round would take.
 * A send marks them as mailed in a file on the backend machine, so no later mail repeats them; nothing is written to the database.
 * Download Excel saves the file that mail would carry on this computer.
 */
export function ApproveHandRun({ job, day, shown, onRun, onMood }: HandTabProps) {
  const { rootRef, ...hand } = useHandRun<ApprovePeek>({
    shown,
    read: () => fetchApprovePeek(job.id),
    run: async action => (action === 'excel' ? { status: 'ok', message: `${await downloadApproveExcel(job.id)} is downloaded` } : onRun(action as AutoJobRunAction)),
    onMood,
  });

  const { data } = hand;
  const problem = hand.readError ?? data?.error ?? null;
  const peek = problem ? null : data;
  const s = peek?.summary;
  const number = (value: number | undefined, format: (n: number) => string) => (peek ? format(value ?? 0) : undefined);
  const orders = peek?.orders ?? [];
  const excelOrders = orders.filter(o => o.orderNo.toUpperCase().startsWith(EXCEL_PREFIX)).length;
  const people = peopleText(job.recipients.length);
  const nothing = problem ? 'The orders could not be read.' : peek && !orders.length ? 'No new orders, so there is nothing to send.' : null;
  const customers = groupByCustomer(orders, s?.excludedPrefixes ?? [], s?.qtyExcludedPrefixes ?? []);

  return (
    <div ref={rootRef} className="job-blocks" onKeyDown={hand.onKeyDown}>
      <HandNow title="Orders for the next mail" about={peek ? `approved since ${fmtThaiDay(peek.since)}` : undefined} at={peek?.nowThai} hand={hand} problem={problem}>
        <FactList
          facts={[
            { label: 'Orders', value: number(s?.orders, fmtWhole) },
            { label: 'Quantity', value: number(s?.qty, fmtWhole) },
            { label: 'Amount $', value: number(s?.usd, fmtMoney) },
            { label: 'Amount €', value: number(s?.eur, fmtMoney) },
            { label: 'Silver (g)', value: number(s?.silverG, fmtMoney) },
          ]}
        />
      </HandNow>

      <RunNow
        hand={hand}
        blocked={whyClosed(job)}
        actions={[
          {
            id: 'mail', label: 'Send Mail', risk: 'erp-btn--risk-low', icon: <Mail size={14} aria-hidden="true" />,
            does: `Sends these orders to ${people} now.`,
            off: nothing ?? (job.recipients.length ? null : NO_READERS),
            question: <><strong>Send {ordersText(orders.length)} to {people}?</strong> They are marked as mailed, so no later mail repeats them. {pressEffect(job, 'mail', day)}</>,
          },
          {
            id: 'excel', label: 'Download Excel', icon: <FileSpreadsheet size={14} aria-hidden="true" />,
            does: `Saves the file of the next mail on this computer${peek ? `: ${fmtWhole(excelOrders)} ${EXCEL_PREFIX} ${excelOrders === 1 ? 'order' : 'orders'}` : ''}. Nothing is sent.`,
            off: problem ? 'The orders could not be read.' : peek && !excelOrders ? `No ${EXCEL_PREFIX} order is waiting, so there is no file.` : null,
          },
        ]}
      />

      <section aria-label="By customer" aria-busy={hand.reading} className="job-fill">
        <h3 className="job-block__title">By customer</h3>
        {!customers.length && <p className="m-0 text-[var(--color-text-secondary)]">{peek ? 'No order is waiting.' : problem ? 'Not known.' : 'Reading the orders…'}</p>}
        {customers.length > 0 && (
          <div className="job-rows content-scrollbar" tabIndex={0} role="region" aria-label="Orders by customer">
            <table>
              <caption className="sr-only">Orders for the next mail by customer, largest amount first</caption>
              <thead><tr>{COLUMNS.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
              <tbody>
                {customers.map(g => <tr key={g.code}>{cellsOf(g).map((cell, i) => (i ? <td key={COLUMNS[i]}>{cell}</td> : <th key="code" scope="row">{cell}</th>))}</tr>)}
              </tbody>
            </table>
          </div>
        )}
        {peek && notesOf(peek).map(line => <p key={line} className="job-note">{line}</p>)}
      </section>
    </div>
  );
}
