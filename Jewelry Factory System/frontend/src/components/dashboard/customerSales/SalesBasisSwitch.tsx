import { ErpSegmentedControl } from '../../ui/ErpButtons';
import { SALES_BASIS_HELP, SALES_BASIS_OPTIONS, type SalesBasis } from '../../../config/salesBasis';

interface SalesBasisSwitchProps {
  value: SalesBasis;
  onChange: (value: SalesBasis) => void;
}

// Data basis switch (Orders with PO / All orders (legacy)) with one helper line that follows the choice.
// Shared by Sales Summary, Customer Report Matrix and Order List.
export function SalesBasisSwitch({ value, onChange }: SalesBasisSwitchProps) {
  return (
    <div className="sales-basis-switch no-print" style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: '4px 10px' }}>
      <ErpSegmentedControl ariaLabel="Data basis" value={value} onChange={onChange} options={SALES_BASIS_OPTIONS} />
      <span style={{ fontSize: 'var(--erp-text-dense)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'normal' }}>
        {SALES_BASIS_HELP[value]}
      </span>
    </div>
  );
}
