import { useEffect, useState } from 'react';
import type { VodafoneRequest } from '../../shared/vodafone.ts';
import { useSafeWrite } from './useSafeWrite.ts';
import { vfMoney, vfApi, type DepositCollection } from './api.ts';
/** Cash deposit approval remains separate from transfer row actions. */
export function DecisionPanel({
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
  const [reason, setReason] = useState('لم يتم استلام النقدية'),
    [other, setOther] = useState(''),
    [confirmed, setConfirmed] = useState(false);
  const write = useSafeWrite(userId),
    locked = write.busy || !!write.pending;
  const [source, setSource] = useState<'direct' | 'collection'>('direct'),
    [matches, setMatches] = useState<DepositCollection[]>([]),
    [selected, setSelected] = useState(''),
    [loading, setLoading] = useState(true),
    [readError, setReadError] = useState(''),
    [independent, setIndependent] = useState(false);
  useEffect(() => {
    let live = true;
    void vfApi
      .depositCollections(item.id)
      .then((data) => {
        if (!live) return;
        setMatches(data.items);
        if (data.items.length) setSource('collection');
      })
      .catch((e) => {
        if (live) setReadError(String(e));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [item.id]);
  async function decide(action: 'approve' | 'reject') {
    if (
      await write.run({
        path: 'admin/requests/' + item.id,
        body: {
          requestId: crypto.randomUUID(),
          action,
          expectedVersion: item.version,
          reason: reason === 'سبب آخر' ? 'سبب آخر: ' + other.trim() : reason,
          confirmCash: confirmed,
          paymentSource: source,
          confirmIndependent: independent,
          ...(source === 'collection'
            ? {
                collectionId: matches.find((m) => m.kind + ':' + m.id === selected)?.id,
                collectionKind: matches.find((m) => m.kind + ':' + m.id === selected)?.kind,
              }
            : {}),
        },
      })
    ) {
      onClose();
      await onSaved();
    }
  }
  return (
    <div className="vf-modal" role="dialog" aria-modal="true" aria-label="مراجعة طلب فودافون">
      <section className="vf-panel">
        <header>
          <h2>
            {item.customerName} · {vfMoney(item.lydUnits)} د.ل
          </h2>
          <button disabled={locked} onClick={onClose}>
            إغلاق
          </button>
        </header>
        <p>تسليم الإدارة يسجّل تسديدًا جديدًا؛ تسليم الموظف يرتبط باستلامه دون تسجيل مرتين.</p>
        <fieldset disabled={locked}>
          <label>
            طريقة الاستلام
            <select
              aria-label="طريقة الاستلام"
              value={source}
              disabled={loading || !!readError}
              onChange={(e) => {
                setSource(e.target.value as 'direct' | 'collection');
                setConfirmed(false);
                setIndependent(false);
              }}
            >
              <option value="direct">تسليم للإدارة — تسديد جديد</option>
              <option value="collection">تسليم لموظف — ربط الاستلام</option>
            </select>
          </label>
          {loading && <p>جارٍ مراجعة استلامات الموظفين…</p>}
          {readError && <p role="alert">تعذرت مراجعة الاستلامات؛ أغلق الطلب وأعد فتحه. {readError}</p>}
          {source === 'collection' && (
            <label>
              استلام الموظف
              <select
                aria-label="استلام الموظف"
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
              >
                <option value="">اختر الاستلام المطابق</option>
                {matches.map((m) => (
                  <option key={m.kind + ':' + m.id} value={m.kind + ':' + m.id}>
                    {m.collectorName} · {vfMoney(m.amountUnits)} د.ل ·{' '}
                    {new Date(m.submittedAt).toLocaleString('ar-LY', { timeZone: 'Africa/Tripoli' })} ·{' '}
                    {m.status === 'pending' ? 'بانتظار الاعتماد' : 'معتمد'} · {m.id.slice(0, 8)}
                  </option>
                ))}
              </select>
              <small>إذا لم يظهر الاستلام، انتظر تسجيل الموظف له. لن نضيف تسديدًا بديلًا.</small>
            </label>
          )}
          {source === 'direct' && matches.length > 0 && (
            <label className="vf-confirm">
              <input
                type="checkbox"
                checked={independent}
                onChange={(e) => setIndependent(e.target.checked)}
              />
              هذا مبلغ جديد مستقل عن استلامات الموظفين الظاهرة، وليس نفس النقدية.
            </label>
          )}
          <label className="vf-confirm">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            {source === 'collection'
              ? 'أؤكد أن بلاغ العميل يخص استلام الموظف المحدد نفسه بالدينار الليبي'
              : 'أؤكد استلام النقدية بالدينار الليبي فعليًا'}
          </label>
          <button
            className="vf-primary"
            disabled={
              !confirmed ||
              loading ||
              !!readError ||
              (source === 'collection' ? !selected : matches.length > 0 && !independent)
            }
            onClick={() => void decide('approve')}
          >
            اعتماد السداد
          </button>
          <hr />
          <label>
            سبب الإلغاء أو الرفض
            <select value={reason} onChange={(e) => setReason(e.target.value)}>
              {['لم يتم استلام النقدية', 'القيمة غير مطابقة للنقدية المستلمة', 'طلب مكرر', 'سبب آخر'].map(
                (r) => (
                  <option key={r}>{r}</option>
                ),
              )}
            </select>
          </label>
          {reason === 'سبب آخر' && (
            <input
              aria-label="توضيح السبب"
              value={other}
              onChange={(e) => setOther(e.target.value)}
              maxLength={450}
            />
          )}
          <button disabled={reason === 'سبب آخر' && !other.trim()} onClick={() => void decide('reject')}>
            رفض إبلاغ السداد
          </button>
        </fieldset>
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
