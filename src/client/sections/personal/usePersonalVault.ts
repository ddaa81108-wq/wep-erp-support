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
  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lock = useCallback(() => {
    const current = token.current;
    token.current = '';
    controller.current.abort();
    clearTimeout(retry.current);
    clearTimeout(idle.current);
    document.querySelector<HTMLElement>('.personal-vault-overlay')?.style.setProperty('visibility', 'hidden');
    setData(null);
    setRecovery('');
    setUnlocked(false);
    uncertain.current = null;
    setPending(false);
    setNotice('');
    if (current) void privateApi.command(current, 'lock', {}).catch(() => undefined);
    onClose();
  }, [onClose]);
  useEffect(() => {
    alive.current = true;
    controller.current = new AbortController();
    const current = controller.current;
    void privateApi
      .status(current.signal)
      .then((value) => {
        if (alive.current) setStatus(value);
      })
      .catch((error) => {
        if (!current.signal.aborted)
          setNotice(error instanceof Error ? error.message : uiText('تعذر فتح المساحة الخاصة.'));
      });
    return () => {
      alive.current = false;
      const value = token.current;
      token.current = '';
      current.abort();
      clearTimeout(retry.current);
      clearTimeout(idle.current);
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
      const result = await privateApi.unlock(action, input, controller.current.signal);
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
  const touch = useCallback(() => {
    clearTimeout(idle.current);
    idle.current = setTimeout(lock, 120_000);
  }, [lock]);
  useEffect(() => {
    if (!unlocked) return;
    touch();
    let lastPing = 0;
    const activity = () => {
      if (!token.current || controller.current.signal.aborted) return;
      touch();
      if (Date.now() - lastPing < 20_000) return;
      lastPing = Date.now();
      void privateApi
        .command(token.current, 'touch', {}, 'POST', controller.current.signal)
        .catch((error) => {
          if (mustRelock(error)) lock();
        });
    };
    for (const event of ['pointerdown', 'keydown', 'wheel'])
      document.addEventListener(event, activity, { passive: true });
    return () => {
      for (const event of ['pointerdown', 'keydown', 'wheel']) document.removeEventListener(event, activity);
      clearTimeout(idle.current);
    };
  }, [unlocked, touch, lock]);
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === 'hidden') lock();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        lock();
      }
    };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', lock);
    window.addEventListener('popstate', lock);
    window.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', lock);
      window.removeEventListener('popstate', lock);
      window.removeEventListener('keydown', escape, true);
    };
  }, [lock]);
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
