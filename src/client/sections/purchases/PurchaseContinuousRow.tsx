import { Pencil, Trash2 } from 'lucide-react';
import type { PurchaseEntry } from '../../api.ts';
import { uiText } from '../../i18n/language.ts';
import { purchaseNumber } from './purchaseEditorModel.ts';
import { PurchaseDateCell } from './PurchaseDateCell.tsx';
export function PurchaseContinuousRow({
  entry,
  balance,
  editable,
  busy,
  edit,
  remove,
}: {
  entry: PurchaseEntry;
  balance: number | null;
  editable: boolean;
  busy: boolean;
  edit: () => void;
  remove: () => void;
}) {
  return (
    <div
      className="purchase-grid purchase-row purchase-continuous-row"
      onDoubleClick={() => editable && !busy && edit()}
    >
      <span className="purchase-sequence">{entry.sequence}</span>
      <PurchaseDateCell iso={entry.createdAt} />
      <span className="purchase-type-cell">
        <button
          type="button"
          disabled={!editable || busy}
          className="purchase-type-text"
          data-kind={entry.itemCode}
          title={entry.itemCode === 'custom' ? entry.itemLabel : uiText(entry.itemLabel)}
          onClick={edit}
        >
          {entry.itemCode === 'custom' ? entry.itemLabel : uiText(entry.itemLabel)}
        </button>
        {!entry.actorIsOwner && (
          <small className="purchase-actor-text" title={uiText('بواسطة {0}', [entry.actorName])}>
            {uiText('بواسطة {0}', [entry.actorName])}
          </small>
        )}
      </span>
      <span dir="ltr">{purchaseNumber.format(entry.egpValueUnits)}</span>
      <span className="purchase-plain-operation">{entry.calculationMode === 'multiply' ? '×' : '÷'}</span>
      <span dir="ltr">{entry.exchangeRate}</span>
      <span dir="ltr">{purchaseNumber.format(entry.resultUnits)}</span>
      <span dir="ltr">{purchaseNumber.format(entry.paidUnits)}</span>
      <span
        className={`purchase-running-balance${balance !== null && balance > 0 ? ' liability' : balance !== null && balance < 0 ? ' credit' : ''}`}
        dir="ltr"
      >
        {balance === null ? '—' : purchaseNumber.format(balance)}
      </span>
      <span dir="ltr">{purchaseNumber.format(entry.vodafoneConsumedUnits)}</span>
      <span className="purchase-actions">
        {editable && (
          <>
            <button disabled={busy} aria-label={uiText('تعديل')} onClick={edit}>
              <Pencil size={14} />
            </button>
            <button disabled={busy} className="danger" aria-label={uiText('حذف')} onClick={remove}>
              <Trash2 size={14} />
            </button>
          </>
        )}
      </span>
    </div>
  );
}
