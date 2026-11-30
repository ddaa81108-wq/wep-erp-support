import { badRequest } from '../http/errors.ts';

export function decimalUnits(value: unknown, decimals: number, field: string) {
  if (typeof value !== 'string') throw badRequest('PRIVATE_VALUE_INVALID', `قيمة ${field} غير صالحة.`);
  const text = value
    .trim()
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 1632))
    .replace('٫', '.');
  if (!new RegExp(`^\\d{1,12}(?:\\.\\d{1,${decimals}})?$`).test(text))
    throw badRequest('PRIVATE_VALUE_INVALID', `أدخل ${field} بدقة لا تتجاوز ${decimals} منازل عشرية.`);
  const [whole, fraction = ''] = text.split('.');
  const result = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, '0'));
  if (result <= 0n || result > BigInt(Number.MAX_SAFE_INTEGER))
    throw badRequest('PRIVATE_VALUE_INVALID', `قيمة ${field} خارج النطاق.`);
  return Number(result);
}
export function safeAmount(value: bigint) {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER))
    throw badRequest('PRIVATE_TOTAL_LIMIT', 'الإجمالي يتجاوز نطاق الأرقام الآمن.');
  return Number(value);
}
/** EGP piasters -> LYD dirhams. Round half up once per entry, using integers. */
export function personalConversion(egpMinor: number, rateMicros: number) {
  const numerator = BigInt(egpMinor) * 10n * 1_000_000n;
  const denominator = BigInt(rateMicros);
  return safeAmount((numerator * 2n + denominator) / (denominator * 2n));
}
const monthFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Tripoli',
  year: 'numeric',
  month: '2-digit',
});
export function personalMonth(iso: string) {
  const parts = monthFormatter.formatToParts(new Date(iso));
  return `${parts.find((p) => p.type === 'year')!.value}-${parts.find((p) => p.type === 'month')!.value}`;
}
