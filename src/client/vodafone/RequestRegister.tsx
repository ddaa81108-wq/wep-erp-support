import { Copy, Image as ReceiptIcon, Play, Check, X, Pencil, RotateCw } from 'lucide-react';
import { useState, useEffect, memo, Fragment } from 'react';
import type { VodafoneRequest } from '../../shared/vodafone.ts';
import { vfMoney, vfStatus } from './api.ts';
import type { StartTransferControl } from './useStartTransfer.ts';
import { ReceiptView } from './ReceiptView.tsx';
import { TransferOperationEditor, type TransferOperationMode } from './TransferOperationEditor.tsx';
import { TransferProgress } from './TransferProgress.tsx';
function RequestRegisterView({
  items,
  onSelect,
  onDispatch,
  onEdit,
  startControl,
  adminUserId,
  onOperationSaved,
  kind,
  loading = false,
  readOnlyAdmin = false,
}: {
  items: VodafoneRequest[];
  onSelect?: (item: VodafoneRequest) => void;
  startControl?: StartTransferControl;
  adminUserId?: string;
  onOperationSaved?: () => Promise<void>;
  onEdit?: (item: VodafoneRequest) => void;
  onDispatch?: (item: VodafoneRequest) => void;
  kind: 'transfer' | 'payment';
  loading?: boolean;
  readOnlyAdmin?: boolean;
}) {
  const [message, setMessage] = useState(''),
    [manualCopy, setManualCopy] = useState(''),
    [receipt, setReceipt] = useState<VodafoneRequest | null>(null),
    [tracking, setTracking] = useState<string | null>(null);
  const [operation, setOperation] = useState<{ item: VodafoneRequest; mode: TransferOperationMode } | null>(
      null,
    ),
    [operationLocked, setOperationLocked] = useState(false);
  function openOperation(item: VodafoneRequest, mode: TransferOperationMode) {
    if (operationLocked || startControl?.busy || startControl?.pendingId) return;
    setOperation({ item, mode });
  }
  const transfer = kind === 'transfer',
    staff = Boolean(onSelect || readOnlyAdmin);
  const columnWidths: (number | undefined)[] = staff
    ? transfer
      ? [64, 72, 128, 120, 120, 94, 62, 88, 124, 112, 116, 184]
      : [80, 160, 124, 120, 128, 180, 200]
    : transfer
      ? [120, 94, 124, 62, 88, 112, 132, 128, 110, 184]
      : [120, 128, 160, 150, 110, 180];
  useEffect(() => {
    if (!message || manualCopy) return;
    const timer = setTimeout(() => setMessage(''), 4500);
    return () => clearTimeout(timer);
  }, [message, manualCopy]);
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage('تم النسخ.');
      setManualCopy('');
    } catch {
      setManualCopy(value);
      setMessage('النسخ التلقائي غير متاح؛ حدّد النص التالي وانسخه.');
    }
  }
  return (
    <section className="vf-register" data-kind={kind} data-view={staff ? 'admin' : 'customer'}>
      <p className="vf-register-hint">كل صف يمثل عملية واحدة · اسحب أفقيًا على الهاتف لرؤية الأعمدة.</p>
      {message && <p role="status">{message}</p>}
      {manualCopy && (
        <textarea
          aria-label="النص المطلوب نسخه"
          readOnly
          value={manualCopy}
          onFocus={(e) => e.target.select()}
        />
      )}
      <div className="vf-register-scroll" tabIndex={0} aria-label="سجل عمليات فودافون">
        <table>
          <colgroup>
            {columnWidths.map((width, index) => (
              <col key={index} style={width ? { width } : undefined} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {transfer && staff && <th className="vf-copy-cell">نسخ</th>}
              {staff && (
                <>
                  <th>المرجع</th>
                  <th>التاريخ والوقت</th>
                </>
              )}
              {staff && <th className="vf-client-cell">العميل</th>}
              {transfer && (
                <>
                  <th>رقم المستلم</th>
                  <th>القيمة ج.م</th>
                  {!staff && <th className="vf-status-cell">الحالة</th>}
                  <th>السعر</th>
                </>
              )}
              <th>القيمة د.ل</th>
              {(staff || !transfer) && <th className="vf-status-cell">الحالة</th>}
              {transfer && <th>رقم المرسل</th>}
              <th>الملاحظة / السبب</th>
              {!staff && (
                <>
                  <th>التاريخ والوقت</th>
                  <th>المرجع</th>
                </>
              )}
              <th className="vf-actions-cell">الإجراءات</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <Fragment key={item.id}>
                <tr className="vf-request" data-status={item.status}>
                  {transfer && staff && (
                    <td className="vf-copy-cell">
                      <button
                        aria-label={staff ? 'نسخ للمنفّذ' : 'نسخ بيانات الحوالة'}
                        title="نسخ رقم المستلم والقيمة"
                        className="vf-icon-action"
                        onClick={() => void copy(item.phone + '\n' + item.egpUnits)}
                      >
                        <Copy size={16} aria-hidden="true" />
                      </button>
                    </td>
                  )}
                  {staff && (
                    <>
                      <td>
                        <code>{item.id.slice(0, 8)}</code>
                      </td>
                      <td>
                        {new Date(item.createdAt).toLocaleString('ar-LY', { timeZone: 'Africa/Tripoli' })}
                      </td>
                    </>
                  )}
                  {staff && <td className="vf-client-cell">{item.customerName}</td>}
                  {transfer && (
                    <>
                      <td>
                        {staff ? (
                          <button
                            className="vf-copy-number"
                            aria-label="نسخ الرقم"
                            onClick={() => void copy(item.phone)}
                            dir="ltr"
                          >
                            {item.phone}
                          </button>
                        ) : (
                          <bdi className="vf-numeric">{item.phone}</bdi>
                        )}
                      </td>
                      <td>
                        {staff ? (
                          <button
                            className="vf-copy-number"
                            aria-label="نسخ القيمة"
                            onClick={() => void copy(String(item.egpUnits))}
                            dir="ltr"
                          >
                            {vfMoney(item.egpUnits)}
                          </button>
                        ) : (
                          <bdi className="vf-numeric">{vfMoney(item.egpUnits)}</bdi>
                        )}
                      </td>
                      {!staff && (
                        <td className="vf-status-cell">
                          <span className="vf-state">{vfStatus[item.status]}</span>
                        </td>
                      )}
                      <td className="vf-numeric">{item.rateMicros ? item.rateMicros / 1e6 : '—'}</td>
                    </>
                  )}
                  <td className="vf-numeric">{vfMoney(item.lydUnits)}</td>
                  {(staff || !transfer) && (
                    <td className="vf-status-cell">
                      <span className="vf-state">{vfStatus[item.status]}</span>
                    </td>
                  )}
                  {transfer && (
                    <td dir="ltr">{item.status === 'completed' ? item.senderPhone || '—' : '—'}</td>
                  )}
                  <td className="vf-note">{item.reason || item.note || '—'}</td>
                  {!staff && (
                    <>
                      <td>
                        {new Date(item.createdAt).toLocaleString('ar-LY', { timeZone: 'Africa/Tripoli' })}
                      </td>
                      <td>
                        <code>{item.id.slice(0, 8)}</code>
                      </td>
                    </>
                  )}
                  <td className="vf-actions-cell">
                    <div className="vf-row-actions">
                      {staff && item.providerState && (
                        <span title={item.providerMessage || 'متابعة آلية لدى الأهرام'}>
                          {item.providerState === 'review'
                            ? 'مراجعة المزوّد'
                            : item.status === 'executing'
                              ? 'جارٍ التنفيذ لدى الأهرام'
                              : 'الأهرام'}
                        </span>
                      )}
                      {transfer && !staff && item.canEdit && onEdit && (
                        <button
                          className="vf-icon-action"
                          aria-label="تعديل الحوالة"
                          title="تعديل الحوالة"
                          onClick={() => onEdit(item)}
                        >
                          <Pencil size={16} aria-hidden="true" />
                        </button>
                      )}
                      {transfer &&
                        staff &&
                        !item.providerState &&
                        startControl &&
                        (item.status === 'pending' || startControl.pendingId === item.id) && (
                          <button
                            className="vf-start-transfer"
                            aria-label={
                              startControl.pendingId === item.id ? 'التحقق من بدء التنفيذ' : 'بدء التنفيذ'
                            }
                            title={
                              startControl.pendingId === item.id ? 'التحقق من بدء التنفيذ' : 'بدء التنفيذ'
                            }
                            disabled={
                              operationLocked ||
                              startControl.busy ||
                              (!!startControl.pendingId && startControl.pendingId !== item.id)
                            }
                            onClick={() => void startControl.run(item)}
                          >
                            {startControl.pendingId === item.id ? (
                              <>
                                <RotateCw size={14} aria-hidden="true" />
                                تحقق
                              </>
                            ) : startControl.busy && startControl.activeId === item.id ? (
                              '…'
                            ) : (
                              <>
                                <Play size={14} aria-hidden="true" />
                                بدء التنفيذ
                              </>
                            )}
                          </button>
                        )}
                      {transfer &&
                        staff &&
                        !item.providerState &&
                        adminUserId &&
                        ['pending', 'executing'].includes(item.status) && (
                          <>
                            {item.status === 'executing' && (
                              <button
                                className="vf-start-transfer"
                                disabled={
                                  operationLocked || !!startControl?.pendingId || !!startControl?.busy
                                }
                                aria-label="إتمام العملية"
                                title="إتمام العملية"
                                onClick={() => openOperation(item, 'complete')}
                              >
                                <Check size={14} aria-hidden="true" />
                                إتمام
                              </button>
                            )}
                            <button
                              className="vf-cancel-transfer"
                              disabled={operationLocked || !!startControl?.pendingId || !!startControl?.busy}
                              onClick={() => openOperation(item, 'cancel')}
                            >
                              <X size={14} aria-hidden="true" />
                              إلغاء
                            </button>
                          </>
                        )}
                      {!transfer && onSelect && ['pending', 'executing'].includes(item.status) && (
                        <button
                          disabled={!!startControl && (startControl.busy || !!startControl.pendingId)}
                          onClick={() => onSelect(item)}
                        >
                          مراجعة الطلب
                        </button>
                      )}
                      {transfer &&
                        onDispatch &&
                        ((!item.dispatchState && item.status === 'pending') ||
                          (item.providerState === 'review' && item.providerInvoice)) && (
                          <button onClick={() => onDispatch(item)}>
                            {item.providerState ? 'التحقق من المزوّد' : 'توجيه للأهرام'}
                          </button>
                        )}
                      {transfer && ['completed', 'cancelled'].includes(item.status) && (
                        <button
                          className="vf-icon-action"
                          aria-label="الوصل / مشاركة"
                          title="عرض الوصل ومشاركته"
                          onClick={() => setReceipt(item)}
                        >
                          <ReceiptIcon size={16} aria-hidden="true" />
                        </button>
                      )}
                      {!staff && (
                        <button
                          aria-expanded={tracking === item.id}
                          onClick={() => {
                            setTracking(tracking === item.id ? null : item.id);
                          }}
                        >
                          متابعة
                        </button>
                      )}
                    </div>
                    {startControl?.activeId === item.id && startControl.error && (
                      <small role="alert">{startControl.error}</small>
                    )}
                  </td>
                </tr>
                {!staff && tracking === item.id && (
                  <tr className="vf-tracking-row">
                    <td colSpan={columnWidths.length}>
                      <TransferProgress item={item} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
        {items.length === 0 && (
          <p className="vf-empty">{loading ? 'جارٍ تحميل السجل…' : 'لا توجد عمليات في هذه الصفحة.'}</p>
        )}
      </div>
      {operation && adminUserId && onOperationSaved && (
        <div
          className="vf-modal"
          role="dialog"
          aria-modal="true"
          aria-label={operation.mode === 'cancel' ? 'إلغاء الحوالة' : 'إتمام الحوالة'}
        >
          <TransferOperationEditor
            key={operation.item.id}
            item={operation.item}
            currentVersion={items.find((item) => item.id === operation.item.id)?.version ?? -1}
            mode={operation.mode}
            userId={adminUserId}
            onClose={() => setOperation(null)}
            onSaved={onOperationSaved}
            onLocked={setOperationLocked}
          />
        </div>
      )}
      {receipt && <ReceiptView item={receipt} onClose={() => setReceipt(null)} />}
    </section>
  );
}
// Countdown ticks in the form should not redraw an unchanged transaction register.
export const RequestRegister = memo(RequestRegisterView);
