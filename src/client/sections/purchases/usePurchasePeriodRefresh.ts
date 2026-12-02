import { useEffect } from 'react';
import { purchaseContinuousDate } from './purchaseContinuousDate.ts';

/** A midnight refresh changes date summaries, never writes or rolls a financial day. */
export function usePurchasePeriodRefresh(date: string | undefined, refresh: () => Promise<unknown>) {
  useEffect(() => {
    if (!date) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && purchaseContinuousDate(new Date().toISOString()) !== date)
        void refresh().catch(() => undefined);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [date, refresh]);
}
