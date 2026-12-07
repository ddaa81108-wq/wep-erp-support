import { useState } from 'react';
import type { VodafoneRequest } from '../../shared/vodafone.ts';
import { TransferFields, transferQuote, type AmountSource } from './TransferFields.tsx';
import { isVodafoneRecipient } from '../../shared/vodafoneRecipient.ts';
import type { useSafeWrite } from './useSafeWrite.ts';
export function EditTransfer({
  item,
  write,
  onClose,
  onSaved,
}: {
  item: VodafoneRequest;
  write: ReturnType<typeof useSafeWrite>;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [phone, setPhone] = useState(item.phone),
    [value, setValue] = useState(String(item.egpUnits)),
    [source, setSource] = useState<AmountSource>('EGP'),
    [note, setNote] = useState(item.note),
    [amountChanged, setAmountChanged] = useState(false);
  const recompute = amountChanged && Number(value) !== (source === 'EGP' ? item.egpUnits : item.lydUnits);
  const locked = write.busy || !!write.pending,
    q = recompute
      ? transferQuote(value, source, item.rateMicros)
      : { egp: item.egpUnits, lyd: item.lydUnits };
  async function finish() {
    onClose();
    await onSaved();
  }
  return (
    <div className="vf-modal" role="dialog" aria-modal="true" aria-label="تعديل الحوالة قبل التنفيذ">
      <section className="vf-panel vf-customer-entry">
        <header>
          <h2>تعديل الحوالة</h2>
          <button disabled={locked} onClick={onClose}>
            إغلاق
          </button>
        </header>
        <p>متاح قبل بدء التنفيذ فقط. تحتفظ الحوالة بسعرها الأصلي، ولا يتغير الرصيد بهذا التعديل.</p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              await write.run({
                path: 'requests/' + item.id + '/edit',
                body: {
                  requestId: crypto.randomUUID(),
                  expectedVersion: item.version,
                  phone,
                  ...(!recompute
                    ? { preserveAmount: true }
                    : source === 'EGP'
                      ? { amountEgp: Number(value) }
                      : { amountLyd: Number(value) }),
                  note,
                },
              })
            )
              await finish();
          }}
        >
          <fieldset disabled={locked}>
            <TransferFields
              phone={phone}
              onPhone={setPhone}
              value={value}
              source={source}
              onAmount={(v, s) => {
                setAmountChanged(true);
                setValue(v);
                setSource(s);
              }}
              rate={item.rateMicros}
              preservedQuote={!recompute ? { egp: item.egpUnits, lyd: item.lydUnits } : undefined}
            />
            <label>
              ملاحظة اختيارية
              <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} />
            </label>
            <button className="vf-primary vf-send" disabled={!q.egp || !q.lyd || !isVodafoneRecipient(phone)}>
              حفظ تعديل الحوالة
            </button>
          </fieldset>
        </form>
        {write.error && <p role="alert">{write.error}</p>}
        {write.pending && (
          <button
            disabled={write.busy}
            onClick={async () => {
              if (await write.run()) await finish();
            }}
          >
            التحقق من حفظ التعديل
          </button>
        )}
      </section>
    </div>
  );
}
