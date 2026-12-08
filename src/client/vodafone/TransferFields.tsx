import { recipientDigits, isVodafoneRecipient } from '../../shared/vodafoneRecipient.ts';
import { convertedWholeUnits } from '../../shared/moneyCalculation.ts';
import { vfMoney } from './api.ts';
import { ArrowUp, ArrowDown } from 'lucide-react';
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
  compact = false,
}: {
  phone: string;
  onPhone: (v: string) => void;
  value: string;
  source: AmountSource;
  onAmount: (value: string, source: AmountSource) => void;
  rate: number | null;
  preservedQuote?: { egp: number | null; lyd: number | null };
  compact?: boolean;
}) {
  const q = preservedQuote ?? transferQuote(value, source, rate);
  return (
    <div className={'vf-transfer-fields' + (compact ? ' vf-transfer-compact' : '')}>
      <label>
        <span>
          {compact ? (
            'رقم المستلم'
          ) : (
            <>
              <i>1</i> رقم المحفظة في مصر
            </>
          )}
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
          aria-describedby={compact ? undefined : 'vf-phone-help'}
        />
        {!compact && <small id="vf-phone-help">11 رقمًا · 010 / 011 / 012 / 015</small>}
      </label>
      <label>
        <span>
          {!compact && <i>2</i>} القيمة بالمصري {!compact && <small>ج.م</small>}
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
        <span>{!compact && <i>3</i>} سعر التحويل</span>
        <div className="vf-rate-display">
          {compact && <ArrowUp size={18} aria-hidden="true" />}
          <strong className="vf-rate-value" dir="ltr">
            {rate ? rate / 1e6 : 'غير معتمد'} {!compact && <small>ج.م لكل د.ل</small>}
          </strong>
          {compact && <ArrowDown size={18} aria-hidden="true" />}
        </div>
      </div>
      <label>
        <span>
          {!compact && <i>4</i>} القيمة بالليبي {!compact && <small>د.ل</small>}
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
      {!compact && (
        <p className="vf-conversion-note">
          <span>
            {source === 'EGP' ? 'المصري ÷ السعر = الليبي' : 'الليبي × السعر = المصري'} · القيم المالية بوحدات
            كاملة؛ يُهمل الكسر وفق نظام السجل.
          </span>{' '}
          <b>سيُسجل عليك {vfMoney(q.lyd)} د.ل عند نجاح الحوالة.</b>
        </p>
      )}
    </div>
  );
}
