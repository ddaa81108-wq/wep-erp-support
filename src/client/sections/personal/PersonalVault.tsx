import { uiText, direction } from '../../i18n/language.ts';
import { usePersonalVault } from './usePersonalVault.ts';
import { PersonalVaultGate } from './PersonalVaultGate.tsx';
import { PersonalLedger } from './PersonalLedger.tsx';
import { PersonalDocuments } from './PersonalDocuments.tsx';
import { savePrivateFile } from './personalFormat.ts';
import './personal-vault.css';
import './personal-workspace.css';
import './personal-ledger-footer.css';

const keepSectionOpen = () => undefined;
export default function PersonalVault() {
  const vault = usePersonalVault(keepSectionOpen);
  return (
    <div
      className="personal-vault-overlay personal-vault-section"
      data-no-magnify=""
      aria-label={uiText('مساحة خاصة')}
      dir={direction}
    >
      <header className="pv-header">
        <div>
          <h2>{uiText('المصاريف الشخصية')}</h2>
        </div>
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
          vault.status?.sessionAccess ? (vault.notice ? null : <p role="status">{uiText('جارٍ تحميل السجل الخاص…')}</p>) : <PersonalVaultGate vault={vault} />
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
