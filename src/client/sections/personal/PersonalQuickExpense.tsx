import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { ApiError } from '../../apiTransport.ts';
import { uiText, direction } from '../../i18n/language.ts';
import { privateApi } from './personalApi.ts';
import { PersonalExpenseForm } from './PersonalExpenseForm.tsx';
import './personal-vault.css';
import './personal-quick-expense.css';

export default function PersonalQuickExpense({
  onClose,
  onUnlock,
}: {
  onClose: () => void;
  onUnlock: () => void;
}) {
  const root = useRef<HTMLDivElement>(null),
    flight = useRef(false),
    alive = useRef(true);
  const pending = useRef<Record<string, unknown> | null>(null);
  const [ready, setReady] = useState<boolean | null>(null),
    [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false),
    [message, setMessage] = useState('');
  const [formKey, setFormKey] = useState(0);
  const guardedClose = () => {
    if (!flight.current && !pending.current) onClose();
  };
  useEffect(() => {
    alive.current = true;
    const controller = new AbortController(),
      focused = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    privateApi
      .quickStatus(controller.signal)
      .then((value) => {
        if (alive.current) setReady(value.ready);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setMessage(error.message);
      });
    const focus = () => {
      if (!root.current?.contains(document.activeElement))
        root.current?.querySelector<HTMLElement>('button,input')?.focus();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!flight.current && !pending.current) onClose();
      }
    };
    document.addEventListener('focusin', focus);
    window.addEventListener('keydown', escape, true);
    focus();
    return () => {
      alive.current = false;
      controller.abort();
      document.body.style.overflow = overflow;
      document.removeEventListener('focusin', focus);
      window.removeEventListener('keydown', escape, true);
      focused?.focus();
    };
  }, [onClose]);
  async function save(path: string, input: Record<string, unknown>, method = 'POST') {
    if (flight.current || path !== 'entries' || method !== 'POST') return false;
    if (pending.current && JSON.stringify(pending.current) !== JSON.stringify(input)) return false;
    flight.current = true;
    setBusy(true);
    setMessage('');
    try {
      const result = await privateApi.quickEntry(input);
      pending.current = null;
      if (alive.current) {
        setUncertain(false);
        setMessage(
          uiText(
            result.backupReady
              ? 'تم حفظ المصروف في القسم الخاص.'
              : 'تم حفظ المصروف؛ النسخة الخاصة المحلية تحتاج مراجعة.',
          ),
        );
      }
      return true;
    } catch (error) {
      if (alive.current) {
        if (
          !(error instanceof ApiError) ||
          error.status === 0 ||
          error.status >= 500 ||
          error.code === 'PRIVATE_BUSY'
        ) {
          pending.current = input;
          setUncertain(true);
          setMessage(uiText('لم يصل تأكيد الحفظ. اضغط التحقق لإعادة نفس الطلب دون تكرار المصروف.'));
        } else {
          pending.current = null;
          setUncertain(false);
          setMessage(error.message);
          if (error.code === 'PRIVATE_QUICK_LOCKED') setReady(false);
        }
      }
      return false;
    } finally {
      flight.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <div
      className="personal-vault-overlay pv-quick-overlay"
      ref={root}
      role="dialog"
      aria-modal="true"
      dir={direction}
      data-no-magnify=""
      aria-label={uiText('إضافة مصروف خاص')}
    >
      <section className="pv-quick-panel">
        <header>
          <h2>{uiText('إضافة مصروف خاص')}</h2>
          <button
            className="icon-button"
            disabled={busy || uncertain}
            onClick={guardedClose}
            aria-label={uiText('إغلاق نموذج المصروف')}
          >
            <X size={20} />
          </button>
        </header>
        <p>{uiText('إضافة فقط؛ السجل والإجماليات والمستندات تظل مقفلة.')}</p>
        {message && (
          <p role="status" className="pv-quick-message">
            {message}
          </p>
        )}
        {ready === null && !message && <p>{uiText('جارٍ التحقق…')}</p>}
        {ready === false && (
          <div>
            <p>{uiText('افتح القسم الخاص مرة في جلسة الدخول لتفعيل الإضافة السريعة.')}</p>
            <button onClick={onUnlock}>{uiText('فتح القسم للتفعيل')}</button>
          </div>
        )}
        {ready && (
          <fieldset disabled={busy || uncertain}>
            <PersonalExpenseForm
              key={formKey}
              vault={{ data: null, busy, command: save }}
              onDone={() => setFormKey((value) => value + 1)}
            />
          </fieldset>
        )}
        {uncertain && (
          <button
            disabled={busy}
            onClick={() => {
              if (pending.current)
                void save('entries', pending.current).then((ok) => {
                  if (ok && alive.current) setFormKey((value) => value + 1);
                });
            }}
          >
            {uiText('التحقق من الحفظ')}
          </button>
        )}
      </section>
    </div>
  );
}
