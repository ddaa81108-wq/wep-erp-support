import type { VodafoneRequest } from '../../shared/vodafone.ts';
import { useSafeWrite } from './useSafeWrite.ts';
import { vfMoney } from './api.ts';
export function AhramPayDispatch({
  item,
  canApproveAmount,
  userId,
  onClose,
  onSaved,
}: {
  item: VodafoneRequest;
  canApproveAmount: boolean;
  userId: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const checking = !!item.providerState;
  const mismatch = canApproveAmount ? item.providerAmountMismatch : null;
  const write = useSafeWrite(userId);
  return (
    <div className="vf-modal">
      <section className="vf-panel" role="dialog" aria-modal="true" aria-label="توجيه للأهرام" dir="rtl">
        <h3>{checking ? 'التحقق من نتيجة المزوّد' : 'توجيه للأهرام'}</h3>
        <p>
          رقم المستلم: <b dir="ltr">{item.phone}</b>
        </p>
        <p>
          المبلغ: <b>{vfMoney(item.egpUnits ?? 0)}</b> ج.م
        </p>
        {mismatch ? (
          <p>نفّذ الأهرام <b>{vfMoney(mismatch.executedEgp)} ج.م</b> على الفاتورة <b dir="ltr">{item.providerInvoice}</b>. اعتماد المبلغ يسجّل <b>{vfMoney(mismatch.executedLyd)} د.ل</b> على العميل مرة واحدة، من غير إعادة التحويل.</p>
        ) : <p>تُتابع النتيجة آليًا، ويُسجَّل الدين عند نجاح التحويل فقط.</p>}
        {write.error && <p role="alert">{write.error}</p>}
        <button
          disabled={write.busy}
          onClick={async () => {
            if (
              await write.run({
                path: 'admin/requests/' + item.id + (mismatch ? '/ahrampay-approve-amount' : checking ? '/ahrampay-check' : '/ahrampay'),
                body: { requestId: crypto.randomUUID(), expectedVersion: item.version,
                  ...(mismatch ? { invoice: item.providerInvoice, originalEgp: item.egpUnits, ...mismatch } : {}) },
              })
            ) {
              await onSaved();
              onClose();
            }
          }}
        >
          {write.busy
            ? 'جارٍ التأكيد…'
            : write.pending
              ? 'التحقق من نفس الطلب'
              : mismatch ? 'اعتماد المبلغ المنفّذ' : checking
                ? 'تحقق من الفاتورة دون إعادة التحويل'
                : 'تأكيد التوجيه'}
        </button>
        <button disabled={write.busy || !!write.pending} onClick={onClose}>
          رجوع
        </button>
      </section>
    </div>
  );
}
