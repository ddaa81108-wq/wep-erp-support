import { useEffect, useRef, useState } from 'react';
import { vfApi, type Account } from './api.ts';
export function InitialPassword({ account }: { account: Account }) {
  const [secret, setSecret] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const generation = useRef(0),
    available = !!account.hasInitialPassword && !!account.mustChangePassword;
  useEffect(() => {
    generation.current++;
    setSecret('');
    setError('');
  }, [available]);
  useEffect(() => {
    const hide = () => {
      generation.current++;
      setSecret('');
    };
    const visibility = () => {
      if (document.hidden) hide();
    };
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', visibility);
    const timer = secret ? setTimeout(hide, 30000) : undefined;
    return () => {
      clearTimeout(timer);
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [secret]);
  if (!available)
    return (
      <small>
        {account.mustChangePassword
          ? 'الكلمة المؤقتة غير محفوظة لهذا الحساب القديم.'
          : 'غيّر العميل كلمة المرور؛ لا يمكن عرضها.'}
      </small>
    );
  return (
    <div className="vf-initial-password">
      <button
        disabled={busy}
        onClick={async () => {
          if (secret) {
            setSecret('');
            return;
          }
          setBusy(true);
          setError('');
          const stamp = ++generation.current;
          try {
            const result = await vfApi.write<{ temporaryPassword: string }>(
              'admin/accounts/' + account.id + '/initial-password',
              {},
            );
            if (stamp === generation.current) setSecret(result.temporaryPassword);
          } catch (e) {
            setError(e instanceof Error ? e.message : 'تعذر عرض الكلمة المؤقتة.');
          } finally {
            setBusy(false);
          }
        }}
      >
        {secret ? 'إخفاء الكلمة المؤقتة' : 'عرض كلمة المرور المؤقتة'}
      </button>
      {available && secret && (
        <output dir="ltr" aria-label="كلمة المرور المؤقتة">
          {secret}
        </output>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
