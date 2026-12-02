import type { PurchasesPage } from '../../api.ts';
import { uiText } from '../../i18n/language.ts';
import { purchaseNumber } from './purchaseEditorModel.ts';
export function PurchaseContinuousFooter({ page }: { page: PurchasesPage }) {
  const summary = page.continuous!,
    totals = page.registerTotals,
    all = summary.periods.all;
  const amount = purchaseNumber.format;
  return (
    <footer
      className="purchase-grid purchase-continuous-footer purchase-register-grand-total"
      aria-label={uiText('إجماليات السجل التراكمية')}
    >
      <div className="purchase-footer-caption">
        <strong>{uiText('إجماليات السجل التراكمية')}</strong>
        <small>{uiText('كل المعاملات من البداية')}</small>
      </div>
      <div>
        <small>{uiText('إجمالي القيمة · ج.م')}</small>
        <b dir="ltr">{amount(all.egpValueUnits)}</b>
      </div>
      <div className="purchase-footer-spacer" aria-hidden="true">
        —
      </div>
      <div>
        <small>{uiText('إجمالي الناتج · د.ل')}</small>
        <b className="purchase-total-result" dir="ltr">
          {amount(totals.resultUnits)}
        </b>
      </div>
      <div>
        <small>{uiText('إجمالي المسدد · د.ل')}</small>
        <b className="purchase-total-paid" dir="ltr">
          {amount(totals.paidUnits)}
        </b>
      </div>
      <div className={totals.remainingUnits > 0 ? 'liability' : totals.remainingUnits < 0 ? 'credit' : ''}>
        <small>{uiText('الباقي الحالي · د.ل')}</small>
        <b className="purchase-total-remaining" dir="ltr">
          {amount(totals.remainingUnits)}
        </b>
      </div>
      <div
        className={`purchase-footer-fx${totals.vodafoneRemainingUnits > 0 ? ' credit' : totals.vodafoneRemainingUnits < 0 ? ' liability' : ''}`}
      >
        <small title={uiText('باقي فودافون التراكمي بالجنيه المصري')}>{uiText('باقي فودافون · ج.م')}</small>
        <b dir="ltr">{amount(totals.vodafoneRemainingUnits)}</b>
      </div>
      <div>
        <small>{uiText('المعاملات')}</small>
        <b className="purchase-total-count" dir="ltr">
          {amount(all.count)}
        </b>
      </div>
    </footer>
  );
}
