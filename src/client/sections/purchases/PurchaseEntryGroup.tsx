import { uiText } from '../../i18n/language.ts';
import { Check, Pencil, Trash2 } from 'lucide-react';
import type { PurchaseEntry, PurchaseMerchantKey } from '../../api.ts';
import { PurchaseInlineEditor } from './PurchaseInlineEditor.tsx';
import { purchaseNumber } from './purchaseEditorModel.ts';
import { PurchaseDayDivider } from './PurchaseDayDivider.tsx';
import { PurchaseContinuousRow } from './PurchaseContinuousRow.tsx';
import type { PurchaseTypeOption } from './purchaseTypeOptions.ts';

export function PurchaseEntryGroup({
  entry,
  showSeparator,
  balanceBeforeUnits,
  runningBalanceUnits,
  partialOpening,
  editing,
  busy,
  canWrite,
  canFinalize,
  merchant,
  onEdit,
  onRemove,
  onToggleCorrection,
  onMarkDirty,
  onCancelEditing,
  onSaved,
  onBusyChange,
  onMessage,
  continuous = false,
  typeOptions,
}: {
  entry: PurchaseEntry;
  showSeparator: boolean;
  balanceBeforeUnits: number | null;
  runningBalanceUnits: number | null;
  partialOpening: boolean;
  editing: boolean;
  busy: boolean;
  canWrite: boolean;
  canFinalize: boolean;
  merchant: PurchaseMerchantKey;
  onEdit: () => void;
  onRemove: () => void;
  onToggleCorrection: (open: boolean) => void;
  onMarkDirty: () => void;
  onCancelEditing: () => void;
  onSaved: () => Promise<boolean>;
  onBusyChange: (busy: boolean) => void;
  onMessage: (message: string) => void;
  continuous?: boolean;
  typeOptions?: readonly PurchaseTypeOption[];
}) {
  const historicalEditing = !continuous && entry.dayStatus === 'finalized' && entry.correctionOpen;
  const editable = canWrite && (entry.dayStatus === 'draft' || (continuous && canFinalize));
  if (continuous)
    return (
      <div className="purchase-day-entry purchase-continuous-entry">
        {editing ? (
          <PurchaseInlineEditor
            continuous
            typeOptions={typeOptions}
            entry={entry}
            dayVersion={entry.dayVersion}
            balanceBeforeUnits={balanceBeforeUnits}
            busy={busy}
            markDirty={onMarkDirty}
            cancel={onCancelEditing}
            saved={onSaved}
            merchant={merchant}
            setBusy={onBusyChange}
            setMessage={onMessage}
          />
        ) : (
          <PurchaseContinuousRow
            entry={entry}
            balance={runningBalanceUnits}
            editable={editable}
            busy={busy}
            edit={onEdit}
            remove={onRemove}
          />
        )}
      </div>
    );
  return (
    <div className={`purchase-day-entry purchase-day-tone-${entry.dayNumber % 5}`}>
      {showSeparator && !continuous && (
        <PurchaseDayDivider
          dayNumber={entry.dayNumber}
          businessDate={entry.businessDate}
          status={entry.dayStatus}
          correctionOpen={entry.correctionOpen}
          balance={balanceBeforeUnits}
          partial={partialOpening}
          busy={busy}
          onToggleCorrection={canFinalize ? onToggleCorrection : undefined}
        />
      )}
      {historicalEditing || editing ? (
        <PurchaseInlineEditor
          entry={entry}
          dayVersion={entry.dayVersion}
          balanceBeforeUnits={balanceBeforeUnits}
          busy={busy}
          markDirty={onMarkDirty}
          cancel={onCancelEditing}
          saved={onSaved}
          merchant={merchant}
          setBusy={onBusyChange}
          setMessage={onMessage}
        />
      ) : (
        <div
          className="purchase-grid purchase-row"
          onDoubleClick={() => editable && onEdit()}
          title={
            continuous
              ? new Date(entry.createdAt).toLocaleString('ar-LY', { timeZone: 'Africa/Tripoli' })
              : undefined
          }
        >
          <span data-label={uiText('التسلسل')}>{entry.sequence}</span>
          <span data-label={uiText('النوع')}>
            <b
              className="purchase-type-badge"
              data-kind={entry.itemCode}
              title={entry.itemCode === 'custom' ? entry.itemLabel : uiText(entry.itemLabel)}
            >
              {entry.itemCode === 'custom' ? entry.itemLabel : uiText(entry.itemLabel)}
            </b>
            {!entry.actorIsOwner && (
              <small className="operation-actor" title={uiText('بواسطة {0}', [entry.actorName])}>
                {uiText('بواسطة ')}
                {entry.actorName}
              </small>
            )}
          </span>
          <span data-label={uiText('القيمة ج.م')} dir="ltr">
            {purchaseNumber.format(entry.egpValueUnits)}
          </span>
          <span data-label={uiText('العملية')}>
            <b className="purchase-operation-badge" data-mode={entry.calculationMode}>
              {entry.calculationMode === 'multiply' ? '×' : '÷'}
            </b>
          </span>
          <span data-label={uiText('السعر')} dir="ltr">
            {entry.exchangeRate}
          </span>
          <span data-label={uiText('الناتج')} dir="ltr">
            {purchaseNumber.format(entry.resultUnits)}
          </span>
          <span data-label={uiText('المسدد')} dir="ltr">
            {purchaseNumber.format(entry.paidUnits)}
          </span>
          <span
            className="purchase-running-balance"
            data-label={uiText('الباقي')}
            title={uiText('الرصيد التراكمي بعد المعاملة')}
            dir="ltr"
          >
            {runningBalanceUnits === null ? '—' : purchaseNumber.format(runningBalanceUnits)}
          </span>
          <span data-label={uiText('مستهلك فودافون')} dir="ltr">
            {purchaseNumber.format(entry.vodafoneConsumedUnits)}
          </span>
          <span className="purchase-actions">
            {!continuous && entry.dayStatus === 'finalized' && !entry.correctionOpen && (
              <span
                className="purchase-saved-mark"
                role="img"
                aria-label={uiText('تم حفظ المعاملة وترحيل اليوم')}
                title={uiText('تم حفظ المعاملة وترحيل اليوم')}
              >
                <Check size={16} />
              </span>
            )}
            {editable && (
              <>
                <button aria-label={uiText('تعديل')} onClick={onEdit}>
                  <Pencil size={13} />
                </button>
                <button className="danger" aria-label={uiText('حذف')} onClick={onRemove}>
                  <Trash2 size={13} />
                </button>
              </>
            )}
          </span>
        </div>
      )}
    </div>
  );
}
