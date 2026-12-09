import { useState } from 'react';
import { uiText } from '../../i18n/language.ts';
import type { PersonalVaultController } from './usePersonalVault.ts';

export function PersonalPasswordSettings({ vault }: { vault: PersonalVaultController }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details className="pv-panel pv-password-settings" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>{uiText('تغيير كلمة مرور القسم الخاص')}</summary>
      {expanded && <form
        className="pv-password-form"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget,
            fields = new FormData(form);
          void vault.changePassword(
            Object.fromEntries([...fields].map(([key, value]) => [key, String(value)])),
          );
          form.reset();
        }}
      >
        <small>{uiText('اختر 8 محارف على الأقل، تشمل حروفًا وأرقامًا.')}</small>
        <small>
          {uiText('بعد التغيير تُقفل المساحة. افتحها بالكلمة الجديدة؛ السجل والصور ومفتاح الاسترداد كما هي.')}
        </small>
        <label>
          {uiText('كلمة المرور الخاصة الحالية')}
          <input name="currentPassword" type="password" autoComplete="off" maxLength={256} required />
        </label>
        <label>
          {uiText('كلمة المرور الخاصة الجديدة')}
          <input name="password" type="password" autoComplete="off" minLength={8} maxLength={256} required />
        </label>
        <label>
          {uiText('تأكيد كلمة المرور الخاصة')}
          <input
            name="confirmPassword"
            type="password"
            autoComplete="off"
            minLength={8}
            maxLength={256}
            required
          />
        </label>
        <button disabled={vault.busy || vault.pending} type="submit">
          {uiText('حفظ كلمة المرور وقفل القسم')}
        </button>
      </form>}
    </details>
  );
}
