import { recipientDigits, isVodafoneRecipient } from './vodafoneRecipient.ts';
export function normalizeVodafoneSender(value: unknown): string | null {
  const text = recipientDigits(value).replace(/[\s-]/g, '');
  if (/^\d{4}$/.test(text)) return text;
  const local = text.replace(/^\+?20/, '0');
  return isVodafoneRecipient(local) ? local : null;
}
