import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { VodafoneRequest } from '../../shared/vodafone.ts';
import { VF_REASONS } from '../../shared/vodafone.ts';
import { normalizeVodafoneSender } from '../../shared/vodafoneSender.ts';
import { useSafeWrite } from './useSafeWrite.ts';
import { vfMoney } from './api.ts';
export type TransferOperationMode = 'complete' | 'cancel';
export function TransferOperationEditor({
  item,
  currentVersion,
  mode,
  userId,
  onClose,
  onSaved,
  onLocked,
}: {
  item: VodafoneRequest;
  currentVersion: number;
  mode: TransferOperationMode;
  userId: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onLocked: (locked: boolean) => void;
}) {
  const [sender, setSender] = useState(item.senderPhone),
    [confirmed, setConfirmed] = useState(false),
    [reason, setReason] = useState<string>(VF_REASONS[0]),
    [other, setOther] = useState('');
  const write = useSafeWrite(userId),
    locked = write.busy || !!write.pending,
    stale = currentVersion !== item.version;
  useEffect(() => {
    onLocked(locked);
    return () => onLocked(false);
  }, [locked, onLocked]);
  useEffect(() => {
    setConfirmed(false);
  }, [mode]);
  useEffect(() => {
    const opener = document.activeElement;
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  async function save() {
    if (stale && !write.pending) return;
    if (
      await write.run(
        write.pending
          ? undefined
          : {
              path: 'admin/requests/' + item.id,
              body: {
                requestId: crypto.randomUUID(),
                action: mode === 'cancel' ? 'cancel' : 'complete',
                expectedVersion: item.version,
                ...(mode === 'cancel'
                  ? { reason: reason === 'سبب آخر' ? 'سبب آخر: ' + other.trim() : reason }
                  : { senderPhone: sender, confirmExecution: confirmed }),
              },
            },
      )
    ) {
      onClose();
      await onSaved();
    }
  }
  return (
    <section
      className="vf-inline-operation vf-operation-dialog"
      aria-label={mode === 'cancel' ? 'إلغاء الحوالة' : 'إتمام الحوالة'}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !locked) {
          event.stopPropagation();
          onClose();
        }
        if (event.key === 'Tab') {
          const controls = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              'button:not(:disabled), input:not(:disabled), select:not(:disabled)',
            ),
          ).filter((element) => !element.closest('fieldset:disabled') && element.getClientRects().length);
          const first = controls[0],
            last = controls.at(-1);
          if (event.shiftKey && document.activeElement === first && last) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last && first) {
            event.preventDefault();
            first.focus();
          }
        }
      }}
    >
      <header>
        <div>
          <b>{mode === 'cancel' ? 'إلغاء الحوالة مع السبب' : 'تأكيد نجاح الحوالة'}</b>
          <small className="vf-operation-summary">
            <span>
              الرقم: <bdi dir="ltr">{item.phone}</bdi>
            </span>
            <span>
              القيمة: <bdi>{vfMoney(item.egpUnits)}</bdi> ج.م
            </span>
            <span>
              المقابل: <bdi>{vfMoney(item.lydUnits)}</bdi> د.ل
            </span>
          </small>
        </div>
        <button
          className="vf-icon-action"
          aria-label="إغلاق"
          title="إغلاق"
          disabled={locked}
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      {stale && !write.pending && (
        <p role="alert">تغيرت الحوالة أثناء فتحها؛ أغلق هذا الصف وراجع بياناتها الجديدة قبل المتابعة.</p>
      )}
      <fieldset disabled={locked || stale}>
        {mode === 'cancel' ? (
          <div className="vf-inline-operation-fields">
            <label>
              سبب الإلغاء
              <select autoFocus value={reason} onChange={(e) => setReason(e.target.value)}>
                {VF_REASONS.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
            {reason === 'سبب آخر' && (
              <label>
                توضيح السبب
                <input value={other} onChange={(e) => setOther(e.target.value)} maxLength={450} />
              </label>
            )}
            <button
              className="vf-cancel-transfer"
              disabled={reason === 'سبب آخر' && !other.trim()}
              onClick={() => void save()}
            >
              تأكيد الإلغاء
            </button>
          </div>
        ) : (
          <div className="vf-inline-operation-fields">
            <label>
              رقم المرسل أو آخر أربعة أرقام
              <input
                name="senderPhone"
                value={sender}
                onChange={(e) => setSender(e.target.value)}
                inputMode="tel"
                dir="ltr"
                maxLength={20}
                autoFocus
                autoComplete="off"
              />
              <small>يُحفظ عند تأكيد نجاح العملية.</small>
            </label>
            <>
              <label className="vf-confirm">
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                أؤكد تنفيذ التحويل إلى الرقم والقيمة الظاهرين؛ يُسجّل الدين ويُولد الوصل عند التأكيد.
              </label>
              <button
                className="vf-primary"
                disabled={!confirmed || !normalizeVodafoneSender(sender)}
                onClick={() => void save()}
              >
                تأكيد نجاح الحوالة
              </button>
            </>
          </div>
        )}
      </fieldset>
      {write.error && <p role="alert">{write.error}</p>}
      {write.pending && (
        <button disabled={write.busy} onClick={() => void save()}>
          التحقق من حفظ القرار
        </button>
      )}
    </section>
  );
}
