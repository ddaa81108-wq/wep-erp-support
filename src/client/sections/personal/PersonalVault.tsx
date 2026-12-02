import { useEffect, useRef } from 'react';
import { uiText, direction } from '../../i18n/language.ts';
import { usePersonalVault } from './usePersonalVault.ts';
import { PersonalVaultGate } from './PersonalVaultGate.tsx';
import { PersonalLedger } from './PersonalLedger.tsx';
import { PersonalDocuments } from './PersonalDocuments.tsx';
import { PersonalPasswordSettings } from './PersonalPasswordSettings.tsx';
import { savePrivateFile } from './personalFormat.ts';
import './personal-vault.css';
import './personal-workspace.css';
import './personal-ledger-footer.css';

export default function PersonalVault({ onClose }: { onClose: () => void }) {
  const vault = usePersonalVault(onClose),
    root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.body.style.overflow,
      focused = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';
    const focus = () => {
      if (!root.current?.contains(document.activeElement))
        root.current?.querySelector<HTMLElement>('button,input')?.focus();
    };
    document.addEventListener('focusin', focus);
    focus();
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener('focusin', focus);
      focused?.focus();
    };
  }, []);
  return (
    <div
      ref={root}
      className="personal-vault-overlay"
      data-no-magnify=""
      role="dialog"
      aria-modal="true"
      aria-label={uiText('مساحة خاصة')}
      dir={direction}
    >
      <header className="pv-header">
        <div>
          <small>{uiText('للمالك فقط · قفل تلقائي')}</small>
          <h2>{uiText(vault.unlocked ? 'المصاريف الشخصية' : 'مساحة خاصة')}</h2>
        </div>
        <button onClick={vault.lock}>
          {uiText('إخفاء وقفل')} <kbd>Esc</kbd>
        </button>
      </header>
      <main className="pv-content">
        {vault.notice && (
          <p className="pv-notice" role="status">
            {vault.notice}
          </p>
        )}
        {vault.pending && (
          <button className="pv-retry-save" disabled={vault.busy} onClick={vault.retryPending}>
            {uiText('التحقق من الحفظ')}
          </button>
        )}
        {!vault.unlocked ? (
          <PersonalVaultGate vault={vault} />
        ) : (
          <>
            {vault.recovery && (
              <section className="pv-recovery">
                <h3>{uiText('احفظ مفتاح الاسترداد الآن')}</h3>
                <p>
                  {uiText(
                    'يظهر مرة واحدة. احتفظ به بعيدًا عن هذا الجهاز؛ بدونه وكلمة المرور لن يمكن فتح بياناتك المشفّرة.',
                  )}
                </p>
                <button
                  onClick={() =>
                    savePrivateFile(
                      new Blob([vault.recovery], { type: 'text/plain' }),
                      'private-recovery-key.txt',
                    )
                  }
                >
                  {uiText('تنزيل مفتاح الاسترداد')}
                </button>
                <button onClick={() => vault.setRecovery('')}>{uiText('حفظته في مكان آمن')}</button>
              </section>
            )}
            {vault.data ? (
              <>
                <fieldset
                  key={vault.revision}
                  className="pv-workspace"
                  disabled={vault.pending || vault.busy}
                >
                  <PersonalLedger vault={vault} />
                  <PersonalDocuments vault={vault} />
                  <PersonalPasswordSettings vault={vault} />
                </fieldset>
                <p className="pv-isolation">
                  {uiText('سجل مستقل؛ لا يؤثر على الخزينة أو التقارير أو إجماليات المنظومة.')}
                </p>
                <p className="pv-backup" role="status">
                  {uiText(
                    vault.data.backupReady
                      ? 'آخر نسخة خاصة محلية جاهزة. الصور والمستندات ضمن النسخة الخاصة، وليست ضمن نسخة المنظومة المعتادة.'
                      : 'تنبيه: النسخة الخاصة المحلية غير جاهزة. البيانات المحفوظة موجودة، لكن راجع التخزين قبل الاعتماد على النسخة الاحتياطية.',
                  )}
                </p>
              </>
            ) : (
              <p role="status">{uiText('جارٍ تحميل السجل الخاص…')}</p>
            )}
          </>
        )}
      </main>
    </div>
  );
}
