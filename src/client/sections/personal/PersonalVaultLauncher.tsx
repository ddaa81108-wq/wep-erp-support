import { lazy, Suspense, useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import { LockKeyhole, Plus } from 'lucide-react';
import type { User } from '../../api.ts';
import { uiText } from '../../i18n/language.ts';

const Vault = lazy(() => import('./PersonalVault.tsx'));
const QuickExpense = lazy(() => import('./PersonalQuickExpense.tsx'));
export function PersonalVaultLauncher({ user }: { user: User }) {
  const [open, setOpen] = useState(false);
  const [quick, setQuick] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const closeQuick = useCallback(() => setQuick(false), []);
  const unlock = useCallback(() => {
    setQuick(false);
    setOpen(true);
  }, []);
  if (!user.isOwner || user.role !== 'admin') return null;
  return (
    <>
      <button
        type="button"
        className="personal-vault-launcher personal-expense-launcher"
        aria-label={uiText('إضافة مصروف سريع')}
        onClick={() => setQuick(true)}
      >
        <Plus size={16} aria-hidden="true" />
        <span>{uiText('إضافة مصروف')}</span>
      </button>
      <button
        type="button"
        className="personal-vault-launcher"
        title={uiText('فتح المساحة الخاصة')}
        onClick={() => setOpen(true)}
      >
        <LockKeyhole size={16} aria-hidden="true" />
        <span>{uiText('خاص')}</span>
      </button>
      {open &&
        createPortal(
          <Suspense fallback={<button onClick={close}>{uiText('إغلاق')}</button>}>
            <Vault onClose={close} />
          </Suspense>,
          document.body,
        )}
      {quick &&
        createPortal(
          <Suspense fallback={<button onClick={closeQuick}>{uiText('إغلاق')}</button>}>
            <QuickExpense onClose={closeQuick} onUnlock={unlock} />
          </Suspense>,
          document.body,
        )}
    </>
  );
}
