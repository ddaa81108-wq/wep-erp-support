import { useState } from 'react';
import type { VodafoneRequest } from '../../shared/vodafone.ts';
import { useSafeWrite } from './useSafeWrite.ts';
export function ExecutorPreparation({
  item,
  userId,
  onClose,
  onSaved,
}: {
  item: VodafoneRequest;
  userId: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [provider, setProvider] = useState(''),
    write = useSafeWrite(userId),
    locked = write.busy || !!write.pending;
  const payload = JSON.stringify(
    {
      externalReference: item.id,
      idempotencyKey: 'vf-exec:' + item.id,
      recipientPhone: item.phone,
      amountEgp: String(item.egpUnits),
      currency: 'EGP',
    },
    null,
    2,
  );
  return (
    <div className="vf-modal" role="dialog" aria-modal="true" aria-label="تجهيز منفّذ API">
      <section className="vf-panel">
        <header>
          <h2>تجهيز توجيه العملية</h2>
          <button disabled={locked} onClick={onClose}>
            إغلاق
          </button>
        </header>
        <p>تجهيز محلي فقط. لن تُرسل العملية أو تُعتمد ماليًا قبل إعداد ربط المنفّذ الفعلي.</p>
        <label>
          رمز المنفّذ
          <input
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
            disabled={locked}
            placeholder="executor-one"
            dir="ltr"
            maxLength={50}
          />
        </label>
        <label>
          بيانات الطلب المعدّة للربط
          <textarea readOnly value={payload} dir="ltr" rows={8} onFocus={(e) => e.target.select()} />
        </label>
        <button
          disabled={locked || !provider}
          onClick={async () => {
            if (
              await write.run({
                path: 'admin/requests/' + item.id + '/prepare-dispatch',
                body: {
                  requestId: crypto.randomUUID(),
                  providerKey: provider,
                  expectedVersion: item.version,
                },
              })
            ) {
              onClose();
              await onSaved();
            }
          }}
        >
          حفظ تجهيز التوجيه
        </button>
        {write.error && <p role="alert">{write.error}</p>}
        {write.pending && (
          <button
            disabled={write.busy}
            onClick={async () => {
              if (await write.run()) {
                onClose();
                await onSaved();
              }
            }}
          >
            التحقق من الحفظ
          </button>
        )}
      </section>
    </div>
  );
}
