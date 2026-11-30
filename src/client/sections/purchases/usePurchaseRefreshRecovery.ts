import { useCallback, useEffect, useRef, useState } from 'react';
import type { PurchaseMerchantKey } from '../../api.ts';
import type { OperationMessageSetter } from '../../components/useSuccessFeedback.ts';
import { uiText } from '../../i18n/language.ts';

/** Retry reads only after a confirmed commit. Never repeat the financial write. */
export function usePurchaseRefreshRecovery(
  merchant: PurchaseMerchantKey,
  load: (key: PurchaseMerchantKey, quiet: boolean) => Promise<void>,
  setMessage: OperationMessageSetter,
) {
  const [pending, setPending] = useState(false);
  const scope = useRef({ merchant, active: true, sequence: 0 });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const current = { merchant, active: true, sequence: 0 };
    scope.current = current;
    setPending(false);
    return () => {
      current.active = false;
      clearTimeout(timer.current);
    };
  }, [merchant]);

  const refreshAfterCommit = useCallback(
    async (successMessage?: string) => {
      const current = scope.current;
      if (!current.active || current.merchant !== merchant) return false;
      const sequence = ++current.sequence;
      const valid = () => current.active && scope.current === current && current.sequence === sequence;
      clearTimeout(timer.current);
      setPending(true);
      const refresh = async (attempt: number): Promise<boolean> => {
        try {
          await load(merchant, true);
          if (!valid()) return false;
          setPending(false);
          if (attempt > 0) setMessage(uiText('تم تحديث العرض بعد الحفظ.'), 'success');
          else if (successMessage) setMessage(successMessage, 'success');
          return true;
        } catch {
          if (!valid()) return false;
          if (attempt === 0)
            setMessage(
              uiText('تم تأكيد العملية. تعذر تحديث العرض؛ نعيد المحاولة تلقائيًا. لا تُعد إدخالها.'),
            );
          timer.current = setTimeout(
            () => {
              void refresh(attempt + 1);
            },
            Math.min(10_000, 1000 * 2 ** Math.min(attempt, 4)),
          );
          return false;
        }
      };
      return refresh(0);
    },
    [merchant, load, setMessage],
  );
  return { refreshAfterCommit, refreshPending: pending };
}
