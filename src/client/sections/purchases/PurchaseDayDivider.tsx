import { uiText } from '../../i18n/language.ts';
import type { PurchaseEntry } from '../../api.ts';
import { purchaseNumber } from './purchaseEditorModel.ts';
import '../../styles/purchase-day-divider.css';

/** One boundary per displayed day; the balance belongs to the balance column. */
export function PurchaseDayDivider({ dayNumber, businessDate, status, correctionOpen = false,
  balance, partial = false, busy = false, onToggleCorrection,
}: {
  dayNumber: number;
  businessDate: string;
  status: PurchaseEntry['dayStatus'];
  correctionOpen?: boolean;
  balance: number | null;
  partial?: boolean;
  busy?: boolean;
  onToggleCorrection?: (open: boolean) => void;
}) {
  const label = partial ? uiText('الرصيد السابق للمعاملات المعروضة') : uiText('الباقي المرحّل');
  return (
    <div className="purchase-grid purchase-day-separator purchase-day-divider">
      <div className="purchase-divider-info">
        <b>{businessDate}</b>
        <em>{status === 'finalized' ? correctionOpen ? uiText('مفتوح للتعديل') : uiText('مُرحّل') : uiText('اليوم الحالي')}</em>
        <span>{uiText('يوم #')}{dayNumber}</span>
      </div>
      <span className="purchase-divider-label">{label}</span>
      <strong className="purchase-divider-value" dir="ltr" aria-label={label}>
        {balance === null ? '—' : purchaseNumber.format(balance)}
      </strong>
      <div className="purchase-divider-actions">
        {status === 'finalized' && onToggleCorrection && (
          <button type="button" disabled={busy} onClick={() => onToggleCorrection(!correctionOpen)}>
            {correctionOpen ? uiText('إنهاء تعديل اليوم') : uiText('تعديل اليوم')}
          </button>
        )}
      </div>
    </div>
  );
}
