import { recipientDigits, isVodafoneRecipient } from '../../shared/vodafoneRecipient.ts';
import { convertedWholeUnits } from '../../shared/moneyCalculation.ts';
import { vfMoney } from './api.ts';
export type AmountSource = 'EGP' | 'LYD';
export function transferQuote(value: string, source: AmountSource, rate: number | null) {
  const amount = Number(value);
  if (!/^\d+$/.test(value) || !rate || !Number.isSafeInteger(amount) || amount <= 0)
    return { egp: null, lyd: null };
  return source === 'EGP'
    ? { egp: amount, lyd: convertedWholeUnits(amount, rate, 'divide', 'floor') }
    : { egp: convertedWholeUnits(amount, rate, 'multiply', 'floor'), lyd: amount };
}
export function TransferFields({
  phone,
  onPhone,
  value,
  source,
  onAmount,
  rate,
  preservedQuote,
}: {
  phone: string;
  onPhone: (v: string) => void;
  value: string;
  source: AmountSource;
  onAmount: (value: string, source: AmountSource) => void;
  rate: number | null;
  preservedQuote?: { egp: number | null; lyd: number | null };
}) {
  const q = preservedQuote ?? transferQuote(value, source, rate);
  return (
    <div className="vf-transfer-fields">
      <label>
        <span>
          <i>1</i> رقم المحفظة في مصر
        </span>
        <input
          name="phone"
          inputMode="tel"
          dir="ltr"
          autoComplete="tel"
          value={phone}
          onChange={(e) => onPhone(recipientDigits(e.target.value))}
          required
          pattern="01[0125][0-9]{8}"
          maxLength={32}
          aria-invalid={!!phone && !isVodafoneRecipient(phone)}
          aria-describedby="vf-phone-help"
        />
        <small id="vf-phone-help">11 رقمًا · 010 / 011 / 012 / 015</small>
      </label>
      <label>
        <span>
          <i>2</i> القيمة بالمصري <small>ج.م</small>
        </span>
        <input
          name="amountEgp"
          inputMode="numeric"
          dir="ltr"
          value={source === 'EGP' ? value : (q.egp ?? '')}
          onChange={(e) => onAmount(recipientDigits(e.target.value), 'EGP')}
          maxLength={12}
        />
      </label>
      <div className="vf-client-rate">
        <span>
          <i>3</i> سعر التحويل
        </span>
        <strong>
          {rate ? rate / 1e6 : 'غير معتمد'} <small>ج.م لكل د.ل</small>
        </strong>
      </div>
      <label>
        <span>
          <i>4</i> القيمة بالليبي <small>د.ل</small>
        </span>
        <input
          name="amountLyd"
          inputMode="numeric"
          dir="ltr"
          value={source === 'LYD' ? value : (q.lyd ?? '')}
          onChange={(e) => onAmount(recipientDigits(e.target.value), 'LYD')}
          maxLength={12}
        />
      </label>
      <p className="vf-conversion-note">
        <span>
          {source === 'EGP' ? 'المصري ÷ السعر = الليبي' : 'الليبي × السعر = المصري'} · القيم المالية بوحدات
          كاملة؛ يُهمل الكسر وفق نظام السجل.
        </span>{' '}
        <b>سيُسجل عليك {vfMoney(q.lyd)} د.ل عند نجاح الحوالة.</b>
      </p>
    </div>
  );
}
