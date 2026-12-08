import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../apiTransport.ts';
import { registerNavigationGuard } from '../dashboard/navigationGuards.ts';
import { vfApi } from './api.ts';
type Intent = { path: string; body: Record<string, unknown> };
/** Keep only the customer's pending command, never a balance snapshot, password or proof. */
export function useSafeWrite(userId: string, persist = false) {
  const storageKey = 'vf-pending:' + userId;
  const [pending, setPending] = useState<Intent | null>(() => {
    if (!persist) return null;
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (!raw) return null;
      const item = JSON.parse(raw) as Intent;
      if (
        (item.path === 'requests' || /^requests\/[\w-]+\/edit$/.test(item.path)) &&
        typeof item.body?.requestId === 'string'
      )
        return item;
    } catch {
      /* A new command must still persist successfully before being sent. */
    }
    return null;
  });
  const current = useRef(pending),
    busyRef = useRef(false);
  const [busy, setBusy] = useState(false),
    [failure, setFailure] = useState<unknown>(null),
    [error, setError] = useState('');
  useEffect(() => registerNavigationGuard(async () => !current.current), []);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (current.current) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  async function run(intent?: Intent): Promise<boolean> {
    if (busyRef.current) return false;
    const command = current.current ?? intent;
    if (!command) return false;
    busyRef.current = true;
    setBusy(true);
    setError('');
    setFailure(null);
    try {
      if (persist) sessionStorage.setItem(storageKey, JSON.stringify(command));
      current.current = command;
      setPending(command);
      await vfApi.write(command.path, command.body);
      if (persist) sessionStorage.removeItem(storageKey);
      current.current = null;
      setPending(null);
      return true;
    } catch (cause) {
      setFailure(cause);
      // Expired login/CSRF cannot prove that an earlier lost reply was not committed.
      // Retain its identity through re-authentication, transport errors and rate limiting.
      if (
        cause instanceof ApiError &&
        cause.status >= 400 &&
        cause.status < 500 &&
        cause.status !== 401 &&
        cause.status !== 403 &&
        cause.status !== 408 &&
        cause.status !== 429
      ) {
        current.current = null;
        setPending(null);
        if (persist) sessionStorage.removeItem(storageKey);
      }
      setError(
        current.current
          ? 'لم يصل تأكيد الحفظ. قد يكون الطلب وصل للإدارة؛ اضغط «التحقق من الحفظ» لتأكيد نفس الطلب دون تكراره.'
          : cause instanceof Error
            ? cause.message
            : 'تعذر تأكيد الحفظ؛ أعد التحقق بنفس الطلب.',
      );
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  return { run, busy, pending, error, failure };
}
