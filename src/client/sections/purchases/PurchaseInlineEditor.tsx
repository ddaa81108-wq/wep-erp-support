import { uiText } from '../../i18n/language.ts';
import { Check, X } from 'lucide-react';
import type { PurchaseEntry, PurchaseMerchantKey } from '../../api.ts';
import { PURCHASE_TYPES, purchaseNumber, purchaseDraftIsBlank } from './purchaseEditorModel.ts';
import { usePurchaseEditor } from './usePurchaseEditor.ts';
import { purchasePreviewBalance } from './purchaseRunningBalance.ts';

type Props = {
  entry?: PurchaseEntry;
  dayVersion: number;
  balanceBeforeUnits: number | null;
  busy: boolean;
  merchant: PurchaseMerchantKey;
  markDirty: () => void;
  cancel: () => void;
  saved: () => Promise<boolean>;
  setBusy: (value: boolean) => void;
  setMessage: import('../../components/useSuccessFeedback.ts').OperationMessageSetter;
};

export function PurchaseInlineEditor({
  entry,
  dayVersion,
  balanceBeforeUnits,
  busy,
  merchant,
  markDirty,
  cancel,
  saved,
  setBusy,
  setMessage,
}: Props) {
  const { draft, result, remaining, set, choose, commit, keys, confirmLeave } = usePurchaseEditor({
    entry,
    dayVersion,
    merchant,
    markDirty,
    saved,
    setBusy,
    setMessage,
  });

  const runningBalance =
    !entry && purchaseDraftIsBlank(draft) ? null : purchasePreviewBalance(balanceBeforeUnits, remaining);
  return (
    <div className="purchase-grid purchase-inline-editor">
      <span className="purchase-sequence" data-label={uiText('التسلسل')}>
        {entry ? entry.sequence : uiText('جديد')}
      </span>
      <span className="inline-types" data-label={uiText('النوع')}>
        {PURCHASE_TYPES.map(([code, label]) => (
          <button
            type="button"
            key={code}
            data-kind={code}
            aria-pressed={draft.itemCode === code}
            className={draft.itemCode === code ? 'active' : ''}
            onClick={() => choose(code, code === 'vodafone_cash' ? 'فودافون كاش' : label)}
          >
            {uiText(label)}
          </button>
        ))}
        <input
          aria-label={uiText('نوع آخر')}
          value={draft.itemCode === 'custom' ? draft.itemLabel : ''}
          placeholder={uiText('آخر')}
          onChange={(event) => choose('custom', event.target.value)}
        />
      </span>
      <span data-label={uiText('القيمة ج.م')}>
        <input
          aria-label={uiText('القيمة ج.م')}
          data-new-value={!entry || undefined}
          inputMode="numeric"
          value={draft.value}
          onChange={(event) => set('value', event.target.value)}
          onKeyDown={keys}
        />
      </span>
      <span className="operation-buttons" data-label={uiText('العملية')}>
        <button
          type="button"
          className={draft.mode === 'multiply' ? 'active' : ''}
          data-mode="multiply"
          aria-pressed={draft.mode === 'multiply'}
          onClick={() => set('mode', 'multiply')}
        >
          ×
        </button>
        <button
          type="button"
          className={draft.mode === 'divide' ? 'active' : ''}
          data-mode="divide"
          aria-pressed={draft.mode === 'divide'}
          onClick={() => set('mode', 'divide')}
        >
          ÷
        </button>
      </span>
      <span data-label={uiText('السعر')}>
        <input
          aria-label={uiText('سعر الصرف')}
          inputMode="decimal"
          value={draft.rate}
          onChange={(event) => set('rate', event.target.value)}
          onKeyDown={keys}
        />
      </span>
      <span className="calculated" dir="ltr" data-label={uiText('الناتج')}>
        {purchaseNumber.format(result)}
      </span>
      <span data-label={uiText('المسدد')}>
        <input
          aria-label={uiText('المسدد')}
          inputMode="numeric"
          value={draft.paid}
          onChange={(event) => set('paid', event.target.value)}
          onKeyDown={keys}
        />
      </span>
      <span
        className="calculated purchase-running-balance"
        dir="ltr"
        data-label={uiText('الباقي')}
        title={uiText('الرصيد التراكمي بعد المعاملة')}
      >
        {runningBalance === null ? '—' : purchaseNumber.format(runningBalance)}
      </span>
      <span data-label={uiText('مستهلك فودافون')}>
        <input
          aria-label={uiText('مستهلك فودافون')}
          inputMode="numeric"
          value={draft.consumed}
          onChange={(event) => set('consumed', event.target.value)}
          onKeyDown={keys}
        />
      </span>
      <span className="purchase-actions">
        <button aria-label={uiText('اعتماد الصف')} disabled={busy} onClick={() => void commit()}>
          <Check size={14} />
        </button>
        {entry && (
          <button
            aria-label={uiText('إلغاء التعديل')}
            onClick={() => {
              if (confirmLeave()) cancel();
            }}
          >
            <X size={14} />
          </button>
        )}
      </span>
    </div>
  );
}
