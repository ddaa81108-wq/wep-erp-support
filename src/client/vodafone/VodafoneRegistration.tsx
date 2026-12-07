import { useState } from 'react';
import { vfApi } from './api.ts';
import './vodafone.css';
export function VodafoneRegistration({
  invite,
  onComplete,
}: {
  invite: string;
  onComplete: (username: string) => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return (
    <main className="vf vf-registration" dir="rtl">
      <section className="vf-panel">
        <h1>حساب تحويلات فودافون كاش</h1>
        <p>الدعوة مرتبطة بكارت حددته الإدارة. يبدأ الحساب بعد موافقتها.</p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            const form = new FormData(e.currentTarget);
            setBusy(true);
            setError('');
            try {
              await vfApi.write('register', { invite, ...Object.fromEntries(form) });
              onComplete(String(form.get('username')));
            } catch (error) {
              setError(error instanceof Error ? error.message : 'تعذر التسجيل.');
            } finally {
              setBusy(false);
            }
          }}
        >
          <fieldset disabled={busy}>
            <label>
              اسمك
              <input name="displayName" required minLength={2} maxLength={120} />
            </label>
            <label>
              اسم الدخول
              <input
                name="username"
                autoComplete="username"
                required
                pattern="[a-zA-Z0-9._-]{3,80}"
                dir="ltr"
              />
            </label>
            <label>
              كلمة المرور
              <input
                name="password"
                type="password"
                autoComplete="new-password"
                required
                minLength={10}
                maxLength={256}
              />
            </label>
            <label>
              تأكيد كلمة المرور
              <input
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                required
                minLength={10}
                maxLength={256}
              />
            </label>
            <button className="vf-primary">إنشاء الحساب</button>
          </fieldset>
        </form>
        {error && <p role="alert">{error}</p>}
      </section>
    </main>
  );
}
