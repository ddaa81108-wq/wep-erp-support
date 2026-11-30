import { useState } from 'react';
import { uiText } from '../../i18n/language.ts';
import type { PersonalVaultController } from './usePersonalVault.ts';

export function PersonalVaultGate({ vault }: { vault: PersonalVaultController }) {
  const [recovering, setRecovering] = useState(false);
  if (!vault.status) return <p role="status">{uiText('جارٍ التحقق من المساحة الخاصة…')}</p>;
  const setup = !vault.status.configured;
  return (
    <div className="pv-gate">
      <h2>{uiText('مساحة خاصة')}</h2>
      <p>{uiText('كلمة مرور مستقلة. لا تحفظها في متصفح يستخدمه أشخاص آخرون.')}</p>
      {(setup || recovering) && <small>{uiText('اختر 12 محرفًا على الأقل، تشمل حروفًا وأرقامًا.')}</small>}
      <form
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget),
            values = Object.fromEntries([...fields].map(([key, value]) => [key, String(value)]));
          void vault.open(setup ? 'setup' : recovering ? 'recover' : 'unlock', values);
          event.currentTarget.reset();
        }}
      >
        {setup && (
          <label>
            {uiText('كلمة مرور حسابك الحالية')}
            <input name="accountPassword" type="password" autoComplete="off" maxLength={256} />
          </label>
        )}
        {setup && vault.status.mfaRequired && (
          <label>
            {uiText('رمز تطبيق المصادقة لتأكيد الإعداد مرة واحدة')}
            <input name="code" inputMode="numeric" autoComplete="off" maxLength={32} required />
          </label>
        )}
        {recovering && (
          <label>
            {uiText('مفتاح الاسترداد الخاص')}
            <input name="recoveryKey" type="password" autoComplete="off" required maxLength={100} />
          </label>
        )}
        <label>
          {uiText(setup || recovering ? 'كلمة المرور الخاصة الجديدة' : 'كلمة المرور الخاصة')}
          <input
            name="password"
            type="password"
            autoComplete="off"
            minLength={setup || recovering ? 12 : 1}
            maxLength={256}
            required
            autoFocus
          />
        </label>
        {(setup || recovering) && (
          <label>
            {uiText('تأكيد كلمة المرور الخاصة')}
            <input
              name="confirmPassword"
              type="password"
              autoComplete="off"
              minLength={12}
              maxLength={256}
              required
            />
          </label>
        )}
        <button disabled={vault.busy} type="submit">
          {uiText(setup ? 'إنشاء المساحة الخاصة' : recovering ? 'استرداد الوصول' : 'فتح المساحة')}
        </button>
      </form>
      {!setup && (
        <button className="pv-link" type="button" onClick={() => setRecovering((value) => !value)}>
          {uiText(recovering ? 'العودة لفتح المساحة' : 'نسيت كلمة المرور الخاصة')}
        </button>
      )}
      <small>
        {uiText('المالك فقط. تُقفل عند المغادرة أو إخفاء التبويب وبعد دقيقتين من عدم الاستخدام.')}
      </small>
    </div>
  );
}
