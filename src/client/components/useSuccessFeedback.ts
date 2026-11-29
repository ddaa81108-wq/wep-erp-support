import { useCallback, useEffect, useMemo, useState } from 'react';

export const SUCCESS_FEEDBACK_MS = 4000;
export type OperationMessageSetter = (text: string, kind?: 'success' | 'error') => void;
type Feedback = { text: string; kind: 'success' | 'error' };
type Notice = { text: string; kind: 'success' | 'error' } | null;
const isSuccess = (value: { kind: string } | null) => value?.kind === 'success';

function useTimedSuccessState<T>(initial: T, reset: T, success: (value: T) => boolean) {
  const [value, setValue] = useState(initial);
  const expires = success(value);
  useEffect(() => {
    if (!expires) return;
    const timer = window.setTimeout(() => {
      // A previous success must never clear a newer message or an error.
      setValue(current => current === value ? reset : current);
    }, SUCCESS_FEEDBACK_MS);
    return () => window.clearTimeout(timer);
  }, [value, reset, expires]);
  return [value, setValue] as const;
}

/** Errors are persistent by default; only explicitly confirmed success expires. */
export function useOperationMessage(initialMessage = '') {
  const reset = useMemo<Feedback>(() => ({ text: initialMessage, kind: 'error' }), [initialMessage]);
  const [feedback, setFeedback] = useTimedSuccessState(reset, reset, isSuccess);
  const setMessage = useCallback<OperationMessageSetter>((text, kind = 'error') => {
    setFeedback({ text, kind });
  }, [setFeedback]);
  return [feedback.text, setMessage] as const;
}

export function useSuccessNotice() {
  return useTimedSuccessState<Notice>(null, null, isSuccess);
}
