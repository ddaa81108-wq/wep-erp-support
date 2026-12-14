import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../apiTransport.ts';
import { uiText } from '../../i18n/language.ts';
import type { PersonalSnapshot } from '../../../shared/personalVault.ts';
import { privateApi, type PrivateStatus } from './personalApi.ts';
const mustRelock = (error: unknown) => error instanceof ApiError && [401, 403, 423].includes(error.status);

export function usePersonalVault(onClose: () => void) {
  const [status, setStatus] = useState<PrivateStatus | null>(null),
    [data, setData] = useState<PersonalSnapshot | null>(null);
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [unlocked, setUnlocked] = useState(false);
  const [recovery, setRecovery] = useState('');
  const [pending, setPending] = useState(false),
    [revision, setRevision] = useState(0);
  const uncertain = useRef<{ path: string; input: Record<string, unknown>; method: string } | null>(null);
  const token = useRef(''),
    alive = useRef(true),
    controller = useRef(new AbortController()),
    inFlight = useRef(false);
  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lock = useCallback(() => {
    const current = token.current;
    token.current = '';
    controller.current.abort();
    clearTimeout(retry.current);
    setData(null);
    setRecovery('');
    setUnlocked(false);
    uncertain.current = null;
    setPending(false);
    setNotice(uiText('انتهى الوصول إلى القسم الخاص.'));
    if (current) void privateApi.command(current, 'lock', {}).catch(() => undefined);
    onClose();
  }, [onClose]);
  useEffect(() => {
    alive.current = true;
    controller.current = new AbortController();
    const current = controller.current;
    void privateApi
      .status(current.signal)
      .then(async (value) => {
        if (current.signal.aborted) return;
        setStatus(value);
        if (!value.sessionAccess) return;
        const access = await privateApi.unlock('session-open', {}, current.signal);
        if (current.signal.aborted) {
          void privateApi.command(access.token, 'lock', {}).catch(() => undefined);
          return;
        }
        token.current = access.token;
        const snapshot = await privateApi.snapshot(access.token, current.signal);
        if (!current.signal.aborted) {
          setData(snapshot);
          setUnlocked(true);
        }
      })
      .catch((error) => {
        if (!current.signal.aborted) {
          if (error instanceof ApiError && error.code === 'PRIVATE_SESSION_SETUP') {
            setStatus((previous) => previous && { ...previous, sessionAccess: false });
          }
          setNotice(error instanceof Error ? error.message : uiText('تعذر فتح المساحة الخاصة.'));
        }
      });
    return () => {
      alive.current = false;
      const value = token.current;
      token.current = '';
      current.abort();
      clearTimeout(retry.current);
      if (value) void privateApi.command(value, 'lock', {}).catch(() => undefined);
    };
  }, []);
  const load = useCallback(async (current: string) => {
    const snapshot = await privateApi.snapshot(current, controller.current.signal);
    if (alive.current && token.current === current) {
      setData(snapshot);
      return true;
    }
    return false;
  }, []);
  async function open(action: string, input: Record<string, string>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice('');
    try {
      const result = await privateApi.unlock(action, { ...input, sessionAccess: 'true' }, controller.current.signal);
      if (!alive.current) {
        void privateApi.command(result.token, 'lock', {}).catch(() => undefined);
        return;
      }
      token.current = result.token;
      setRecovery(result.recoveryKey ?? '');
      setUnlocked(true);
      const refresh = async () => {
        if (!alive.current || token.current !== result.token) return;
        try {
          await load(result.token);
          setNotice('');
        } catch (error) {
          if (mustRelock(error)) {
            lock();
            return;
          }
          setNotice(uiText('تم فتح المساحة. نعيد تحميل السجل الخاص…'));
          retry.current = setTimeout(() => {
            void refresh();
          }, 3000);
        }
      };
      await refresh();
    } catch (error) {
      if (alive.current)
        setNotice(error instanceof Error ? error.message : uiText('تعذر فتح المساحة الخاصة.'));
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function command(path: string, input: Record<string, unknown>, method = 'POST') {
    const current = token.current;
    if (!current || inFlight.current) return false;
    if (uncertain.current && JSON.stringify(uncertain.current) !== JSON.stringify({ path, input, method }))
      return false;
    inFlight.current = true;
    setBusy(true);
    setNotice('');
    let confirmed = false;
    try {
      await privateApi.command(current, path, input, method, controller.current.signal);
      confirmed = true;
      uncertain.current = null;
      setPending(false);
      setRevision((value) => value + 1);
      const refresh = async (attempt: number) => {
        if (!alive.current || token.current !== current) return;
        try {
          if (await load(current)) {
            inFlight.current = false;
            setBusy(false);
            setNotice(uiText('تم حفظ العملية وتحديث السجل.'));
          }
        } catch (error) {
          if (mustRelock(error)) {
            lock();
            return;
          }
          setNotice(uiText('تم تأكيد الحفظ. نعيد تحديث العرض؛ لا تُعد إدخال العملية.'));
          retry.current = setTimeout(
            () => {
              void refresh(attempt + 1);
            },
            Math.min(10_000, 1000 * 2 ** Math.min(attempt, 4)),
          );
        }
      };
      await refresh(0);
      return true;
    } catch (error) {
      if (mustRelock(error)) lock();
      else if (alive.current) {
        if (!(error instanceof ApiError) || error.status === 0 || error.status >= 500) {
          uncertain.current = { path, input, method };
          setPending(true);
          setNotice(uiText('لم يصل تأكيد الحفظ. اضغط التحقق لإعادة نفس الطلب دون تكرار المصروف.'));
        } else {
          uncertain.current = null;
          setPending(false);
          setNotice(error.message);
        }
      }
      return false;
    } finally {
      if (!confirmed && alive.current && token.current === current) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  }
  useEffect(() => {
    if (!unlocked) return;
    const checkAccess = () => {
      if (!token.current) return;
      void privateApi.command(token.current, 'touch', {}, 'POST', controller.current.signal)
        .catch((error) => { if (mustRelock(error)) lock(); });
    };
    const timer = setInterval(checkAccess, 30_000);
    window.addEventListener('focus', checkAccess);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', checkAccess);
    };
  }, [unlocked, lock]);
  return {
    pending,
    revision,
    retryPending: () => {
      const value = uncertain.current;
      if (value) void command(value.path, value.input, value.method);
    },
    status,
    data,
    busy,
    notice,
    unlocked,
    recovery,
    setRecovery,
    open,
    command,
    changePassword: async (input: Record<string, string>) => {
      if (!token.current || inFlight.current || uncertain.current) return;
      inFlight.current = true;
      setBusy(true);
      setNotice('');
      try {
        await privateApi.command(token.current, 'change-password', input, 'POST', controller.current.signal);
        lock();
      } catch (error) {
        if (mustRelock(error)) lock();
        else if (alive.current)
          setNotice(
            error instanceof ApiError && error.status > 0 && error.status < 500
              ? error.message
              : uiText(
                  'لم يصل تأكيد تغيير كلمة المرور. أغلق القسم وافتحه بالكلمة الجديدة؛ إن لم تُقبل استخدم القديمة.',
                ),
          );
      } finally {
        inFlight.current = false;
        if (alive.current) setBusy(false);
      }
    },
    lock,
    document: async (id: string) => {
      try {
        return await privateApi.document(token.current, id, controller.current.signal);
      } catch (error) {
        if (mustRelock(error)) lock();
        throw error;
      }
    },
  };
}
export type PersonalVaultController = ReturnType<typeof usePersonalVault>;
