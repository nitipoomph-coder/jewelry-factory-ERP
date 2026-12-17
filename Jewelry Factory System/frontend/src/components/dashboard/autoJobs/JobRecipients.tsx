import { useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { ErpButton } from '../../ui/ErpButtons';
import type { AutoJobRecipient } from '../../../types/autoJobs';
import { FIELD_LABEL, RESULT_META } from './autoJobFormat';

/** One-line recipient summary (counts per mail server answer); the full list opens on demand. Shared by every job card. */
export function JobRecipients({ recipients }: { recipients: AutoJobRecipient[] }) {
  const [showRecipients, setShowRecipients] = useState(false);
  const listId = useId();

  const total = recipients.length;
  const count = (result: 'accepted' | 'rejected' | 'not_sent') => recipients.filter(r => r.result === result).length;
  const summary = [
    { key: 'accepted', n: count('accepted'), label: 'accepted' },
    { key: 'rejected', n: count('rejected'), label: 'rejected' },
    { key: 'not_sent', n: count('not_sent'), label: 'not sent' },
  ].filter(part => part.n > 0);

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]" style={{ minHeight: 32 }}>
        <span>
          <strong className="text-[var(--color-text-primary)]">{total}</strong> recipient{total === 1 ? '' : 's'}
          {summary.map(part => (
            <span key={part.key}>
              {' · '}
              <span className="font-semibold" style={{ color: RESULT_META[part.key as keyof typeof RESULT_META].color }}>{part.n} {part.label}</span>
            </span>
          ))}
        </span>
        {total > 0 && (
          <ErpButton
            variant="ghost"
            size="sm"
            aria-expanded={showRecipients}
            aria-controls={listId}
            icon={showRecipients ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
            onClick={() => setShowRecipients(v => !v)}
          >
            {showRecipients ? 'Hide list' : 'Show list'}
          </ErpButton>
        )}
      </div>

      {showRecipients && (
        <div id={listId} className="flex flex-col gap-2">
          <div className="overflow-auto">
            <table className="w-full border-collapse text-[length:var(--erp-text-body)]" style={{ minWidth: 520 }}>
              <caption className="sr-only">Recipients and the mail server answer</caption>
              <thead>
                <tr className="bg-[var(--color-table-header)] text-left text-[length:var(--erp-text-control)] text-[var(--color-text-primary)]">
                  <th scope="col" className="px-3 py-2 font-bold">Recipient</th>
                  <th scope="col" className="px-3 py-2 font-bold">Sent as</th>
                  <th scope="col" className="px-3 py-2 font-bold">Mail server answer</th>
                </tr>
              </thead>
              <tbody>
                {recipients.map((r, i) => {
                  const result = RESULT_META[r.result];
                  return (
                    <tr key={`${r.field}:${r.address}`} className={`border-b border-[var(--color-border-light)] ${i % 2 ? 'bg-[var(--color-table-row-alt)]' : ''}`}>
                      <td className="px-3 py-2">{r.address}</td>
                      <td className="px-3 py-2 text-[var(--color-text-secondary)]">{FIELD_LABEL[r.field]}</td>
                      <td className="px-3 py-2 font-semibold" style={{ color: result.color }}>{result.label}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="m-0 text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">
            “Accepted” means the company mail server took the message. It does not show that the person opened it or that it reached the mailbox.
          </p>
        </div>
      )}
    </>
  );
}
