import { lazy, Suspense, useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import { LockKeyhole } from 'lucide-react';
import type { User } from '../../api.ts';
import { uiText } from '../../i18n/language.ts';

const Vault = lazy(() => import('./PersonalVault.tsx'));
export function PersonalVaultLauncher({ user }: { user: User }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  if (!user.isOwner || user.role !== 'admin') return null;
  return (
    <>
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
    </>
  );
}
