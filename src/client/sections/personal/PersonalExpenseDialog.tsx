import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import type { PersonalExpense } from '../../../shared/personalVault.ts';
import type { PersonalVaultController } from './usePersonalVault.ts';
import { uiText } from '../../i18n/language.ts';
import { PersonalExpenseForm } from './PersonalExpenseForm.tsx';

export function PersonalExpenseDialog({
  vault,
  entry,
  onClose,
}: {
  vault: PersonalVaultController;
  entry?: PersonalExpense;
  onClose: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    root.current?.querySelector<HTMLInputElement>('[name=reason]')?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <div className="pv-expense-backdrop">
      <div
        ref={root}
        className="pv-expense-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={uiText(entry ? 'تعديل المصروف' : 'مصروف جديد')}
        onKeyDown={(event) => {
          if (event.key !== 'Tab') return;
          const items = [
            ...(root.current?.querySelectorAll<HTMLElement>(
              'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled)',
            ) ?? []),
          ];
          if (event.shiftKey && document.activeElement === items[0]) {
            event.preventDefault();
            items.at(-1)?.focus();
          } else if (!event.shiftKey && document.activeElement === items.at(-1)) {
            event.preventDefault();
            items[0]?.focus();
          }
        }}
      >
        <button
          className="pv-expense-close"
          type="button"
          aria-label={uiText('إغلاق نموذج المصروف')}
          onClick={onClose}
        >
          <X size={18} aria-hidden="true" />
        </button>
        <PersonalExpenseForm vault={vault} entry={entry} onDone={onClose} />
      </div>
    </div>
  );
}
