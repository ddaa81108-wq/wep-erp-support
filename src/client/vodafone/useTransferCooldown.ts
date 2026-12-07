import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../apiTransport.ts';
import { recipientDigits } from '../../shared/vodafoneRecipient.ts';
type Block = { phone: string; egp: number; phoneSeconds: number; sameSeconds: number; received: number };
/** Monotonic elapsed time: changing the device's wall clock cannot skip the wait. */
export function useTransferCooldown(phone: string, egp: number | null, enabled: boolean) {
  const [block, setBlock] = useState<Block | null>(null),
    [seconds, setSeconds] = useState(0);
  const acceptFailure = useCallback((error: unknown) => {
    if (
      !(error instanceof ApiError) ||
      !['VF_RECIPIENT_COOLDOWN', 'VF_DUPLICATE_TRANSFER_COOLDOWN'].includes(error.code)
    )
      return;
    const d = error.details;
    if (
      !d ||
      typeof d.recipientPhone !== 'string' ||
      typeof d.amountEgp !== 'number' ||
      typeof d.phoneWaitSeconds !== 'number' ||
      typeof d.sameAmountWaitSeconds !== 'number'
    )
      return;
    setBlock({
      phone: d.recipientPhone,
      egp: d.amountEgp,
      phoneSeconds: d.phoneWaitSeconds,
      sameSeconds: d.sameAmountWaitSeconds,
      received: performance.now(),
    });
    setSeconds(Math.max(d.phoneWaitSeconds, d.sameAmountWaitSeconds));
  }, []);
  const matches = enabled && block?.phone === recipientDigits(phone),
    same = matches && block?.egp === egp;
  useEffect(() => {
    if (!block || !enabled || block.phone !== recipientDigits(phone)) {
      setSeconds(0);
      return;
    }
    const duration = Math.max(block.phoneSeconds, block.egp === egp ? block.sameSeconds : 0);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      const left = Math.max(0, Math.ceil(duration - (performance.now() - block.received) / 1000));
      setSeconds(left);
      if (left > 0) timer = setTimeout(update, 1000);
    };
    update();
    return () => clearTimeout(timer);
  }, [block, phone, egp, enabled]);
  return {
    seconds: matches ? seconds : 0,
    duplicateAmount: Boolean(same),
    hasNotice: Boolean(matches),
    acceptFailure,
  };
}
