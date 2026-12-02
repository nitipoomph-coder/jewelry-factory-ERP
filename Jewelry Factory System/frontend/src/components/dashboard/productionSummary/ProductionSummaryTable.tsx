// src/components/dashboard/productionSummary/ProductionSummaryTable.tsx
import { PROD_CUSTOMER_GROUPS } from '../../../config/productionSummaryConfig';
import type { ProdCustomerGroup } from '../../../config/productionSummaryConfig';

export interface ProductionSummaryRow {
  N008?: number;
  N098?: number;
  N051?: number;
  total?: number;
  workDays?: number;
  avg?: number;
  period?: string | number;
  periodLabel?: string;
  [key: string]: unknown;
}

interface TableProps {
  data: ProductionSummaryRow[];
  tab: 'year' | 'week' | 'month' | 'day';
}

export function ProductionSummaryTable({ data, tab }: TableProps) {
  if (!data || data.length === 0) return null;

  const isDaily = tab === 'month' || tab === 'day';
  const totalCols = data.length;

  // TOTAL
  const totals = {
    N008: 0,
    N098: 0,
    N051: 0,
    total: 0,
    workDays: 0,
  };

  data.forEach((d) => {
    totals.N008 += d.N008 || 0;
    totals.N098 += d.N098 || 0;
    totals.N051 += d.N051 || 0;
    totals.total += d.total || 0;
    totals.workDays += d.workDays || 0;
  });

  const avgTotal = totals.workDays > 0 ? totals.total / totals.workDays : 0;

  const renderCell = (val: unknown) => {
    if (val == null) return '-';
    const num = Number(val);
    if (isNaN(num) || num === 0) return '-';
    return num.toLocaleString(undefined, { maximumFractionDigits: 0 });
  };

  // Font size follows the number of columns (more days = smaller font)
  const cellFontSize = totalCols > 25 ? '11px' : totalCols > 15 ? '12px' : '13px';

  return (
    <div
      style={{
        width: '100%',
        background: 'var(--color-ui-surface)',
        borderRadius: '6px',
        border: '1px solid var(--color-border-light)',
        overflow: 'hidden', // no horizontal scrollbar
      }}
    >
      <table
        style={{
          width: '100%',
          tableLayout: 'fixed', // columns share 100% of the width exactly, no overflow
          borderCollapse: 'collapse',
          fontSize: cellFontSize,
          fontVariantNumeric: 'tabular-nums', // equal-width digits, easier to read
          textAlign: 'center',
        }}
      >
        <thead>
          <tr
            style={{
              background: 'var(--color-table-header)',
              borderBottom: '1.5px solid var(--color-border-strong)',
              color: 'var(--color-text-primary)',
              height: isDaily ? '32px' : '26px',
            }}
          >
            {/* First column: group name (fixed width) */}
            <th
              style={{
                width: totalCols > 25 ? '75px' : '95px',
                padding: '4px 6px',
                textAlign: 'center',
                borderRight: '1px solid var(--color-border-light)',
                fontWeight: 700,
              }}
            >

            </th>

            {/* Data columns (equal widths) */}
            {data.map((d) => {
              // In Month / Day mode the headers are dd/MM, e.g. "01/09", "02/09" .. "31/09"
              const headerLabel = isDaily && d.periodLabel?.includes('/')
                ? (() => {
                    const parts = d.periodLabel.split('/');
                    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : parts[0];
                  })()
                : d.periodLabel || d.period;

              return (
                <th
                  key={d.period}
                  title={d.periodLabel}
                  style={{
                    padding: '4px 2px',
                    textAlign: 'center',
                    borderRight: '1px solid var(--color-border-light)',
                    fontWeight: 600,
                    fontSize: totalCols > 25 ? '9px' : undefined,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {headerLabel}
                </th>
              );
            })}

            {/* Last column: TOTAL / Avg (fixed width) */}
            <th
              style={{
                width: isDaily ? '85px' : '75px',
                padding: '4px 6px',
                textAlign: 'center',
                fontWeight: 700,
                color: 'var(--color-danger-600)',
              }}
            >
              {isDaily ? (
                <div style={{ lineHeight: '1.1', fontSize: '9.5px' }}>
                  <span>{totals.workDays} ({data.length}) Days</span>
                  <br />
                  <span style={{ fontSize: '10px', fontWeight: 800 }}>Avg.</span>
                </div>
              ) : (
                'TOTAL'
              )}
            </th>
          </tr>
        </thead>

        <tbody>
          {/* Rows of the 3 customer groups */}
          {PROD_CUSTOMER_GROUPS.map((g: ProdCustomerGroup) => (
            <tr
              key={g.id}
              style={{
                borderBottom: '1px solid var(--color-border-light)',
                height: '30px',
              }}
            >
              <td
                style={{
                  padding: '4px 6px',
                  textAlign: 'center',
                  fontWeight: 700,
                  color: g.color,
                  borderRight: '1px solid var(--color-border-light)',
                }}
              >
                {g.id}
              </td>

              {data.map((d) => (
                <td
                  key={d.period}
                  style={{
                    padding: '4px 4px',
                    borderRight: '1px solid var(--color-border-light)',
                  }}
                >
                  {renderCell(d[g.id])}
                </td>
              ))}

              <td
                style={{
                  padding: '4px 8px',
                  fontWeight: 700,
                  textAlign: 'center',
                  color: 'var(--color-text-primary)',
                }}
              >
                {isDaily
                  ? renderCell(
                    totals.workDays > 0
                      ? totals[g.id as keyof typeof totals] / totals.workDays
                      : 0
                  )
                  : renderCell(totals[g.id as keyof typeof totals])}
              </td>
            </tr>
          ))}

          {/* Total row (light blue background) */}
          <tr
            style={{
              background: 'var(--color-prod-total-row-bg)',
              borderBottom: '1px solid var(--color-border-light)',
              height: '30px',
            }}
          >
            <td
              style={{
                padding: '4px 8px',
                textAlign: 'center',
                fontWeight: 800,
                color: 'var(--color-chart-1)',
                borderRight: '1px solid var(--color-border-light)',
              }}
            >
              Total
            </td>

            {data.map((d) => (
              <td
                key={d.period}
                style={{
                  padding: '4px 4px',
                  fontWeight: 700,
                  borderRight: '1px solid var(--color-border-light)',
                }}
              >
                {renderCell(d.total)}
              </td>
            ))}

            <td
              style={{
                padding: '4px 8px',
                fontWeight: 800,
                textAlign: 'center',
                color: 'var(--color-chart-1)',
              }}
            >
              {isDaily ? renderCell(avgTotal) : renderCell(totals.total)}
            </td>
          </tr>

          {/* Avg. row (Year and Week modes only - light purple background) */}
          {!isDaily && (
            <tr
              style={{
                background: 'var(--color-prod-avg-row-bg)',
                height: '30px',
              }}
            >
              <td
                style={{
                  padding: '4px 6px',
                  textAlign: 'center',
                  fontWeight: 700,
                  color: 'var(--color-chart-2)',
                  borderRight: '1px solid var(--color-border-light)',
                  lineHeight: '1.1',
                }}
              >
                Avg / Day
              </td>

              {data.map((d) => (
                <td
                  key={d.period}
                  style={{
                    padding: '4px 4px',
                    fontWeight: 700,
                    borderRight: '1px solid var(--color-border-light)',
                  }}
                >
                  {renderCell(d.avg)}
                </td>
              ))}

              <td
                style={{
                  padding: '4px 8px',
                  fontWeight: 800,
                  textAlign: 'center',
                  color: 'var(--color-chart-2)',
                }}
              >
                {renderCell(avgTotal)}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
