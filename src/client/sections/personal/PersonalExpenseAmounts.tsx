import { uiText } from '../../i18n/language.ts';
import { lydToEgpMinor } from '../../../shared/personalConversion.ts';
import { privateDecimal } from './personalFormat.ts';

function inputMinor(value: string, decimals: number) {
  const text = value
    .trim()
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 1632))
    .replace('٫', '.');
  if (!new RegExp(`^\\d{1,12}(?:\\.\\d{1,${decimals}})?$`).test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  const number = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, '0'));
  return number > 0n && number <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(number) : null;
}
export function PersonalExpenseAmounts({
  currency,
  setCurrency,
  amount,
  setAmount,
  rate,
  setRate,
}: {
  currency: 'EGP' | 'LYD';
  setCurrency: (value: 'EGP' | 'LYD') => void;
  amount: string;
  setAmount: (value: string) => void;
  rate: string;
  setRate: (value: string) => void;
}) {
  const minor = inputMinor(amount, 3),
    micros = inputMinor(rate, 6);
  const egp = minor && micros ? lydToEgpMinor(minor, micros) : null;
  return (
    <>
      <label>
        {uiText('عملة إدخال المصروف')}
        <select
          name="currency"
          value={currency}
          onChange={(event) => {
            setCurrency(event.target.value as 'EGP' | 'LYD');
            setAmount('');
          }}
        >
          <option value="EGP">{uiText('جنيه مصري')}</option>
          <option value="LYD">{uiText('دينار ليبي')}</option>
        </select>
      </label>
      <label>
        {uiText(currency === 'LYD' ? 'المبلغ بالدينار الليبي' : 'المبلغ بالجنيه المصري')}
        <input
          name={currency === 'LYD' ? 'lyd' : 'egp'}
          inputMode="decimal"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          required
        />
      </label>
      <label>
        {uiText('جنيه لكل دينار ليبي')}
        <input
          name="rate"
          inputMode="decimal"
          value={rate}
          onChange={(event) => setRate(event.target.value)}
          required
        />
      </label>
      {currency === 'LYD' && (
        <label>
          {uiText('المقابل بالجنيه المصري — تلقائي')}
          <output className="pv-converted-egp" dir="ltr">
            {egp !== null && egp <= BigInt(Number.MAX_SAFE_INTEGER) ? privateDecimal(Number(egp), 2) : '—'}{' '}
            EGP
          </output>
        </label>
      )}
    </>
  );
}
