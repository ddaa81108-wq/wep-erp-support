import { useRef, useState } from 'react';
import type { PersonalExpense } from '../../../shared/personalVault.ts';
import type { PersonalVaultController } from './usePersonalVault.ts';
import { uiText } from '../../i18n/language.ts';
import { libyaInput, privateDecimal } from './personalFormat.ts';
import { PersonalReasonInput } from './PersonalReasonInput.tsx';
import { PersonalExpenseAmounts } from './PersonalExpenseAmounts.tsx';

export function PersonalExpenseForm({
  vault,
  entry,
  onDone,
}: {
  vault: Pick<PersonalVaultController, 'busy' | 'command' | 'data'>;
  entry?: PersonalExpense;
  onDone: () => void;
}) {
  const requestId = useRef(crypto.randomUUID()),
    saving = useRef(false);
  const [currency, setCurrency] = useState<'EGP' | 'LYD'>(entry?.sourceCurrency ?? 'EGP');
  const [amount, setAmount] = useState(
    entry
      ? privateDecimal(
          entry.sourceCurrency === 'LYD' ? entry.lydMinor : entry.egpMinor,
          entry.sourceCurrency === 'LYD' ? 3 : 2,
        )
      : '',
  );
  const [rate, setRate] = useState(entry ? privateDecimal(entry.rateMicros, 6) : '');
  return (
    <form
      className="pv-entry-form"
      autoComplete="off"
      onInput={() => {
        requestId.current = crypto.randomUUID();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (saving.current || vault.busy) return;
        const form = event.currentTarget,
          fields = new FormData(form);
        saving.current = true;
        void vault
          .command(
            entry ? `entries/${entry.id}` : 'entries',
            {
              requestId: requestId.current,
              expectedVersion: entry?.version,
              occurredAt: String(fields.get('date')) + ':00+02:00',
              reason: String(fields.get('reason')),
              [currency === 'LYD' ? 'lyd' : 'egp']: amount,
              rate,
            },
            entry ? 'PATCH' : 'POST',
          )
          .then((ok) => {
            if (ok) {
              form.reset();
              setAmount('');
              setRate('');
              requestId.current = crypto.randomUUID();
              onDone();
            }
          })
          .finally(() => {
            saving.current = false;
          });
      }}
    >
      <h3>{uiText(entry ? 'تعديل المصروف' : 'مصروف جديد')}</h3>
      <label>
        {uiText('التاريخ والوقت — ليبيا')}
        <input name="date" type="datetime-local" defaultValue={libyaInput(entry?.occurredAt)} required />
      </label>
      <PersonalReasonInput entries={vault.data?.entries ?? []} initial={entry?.reason} />
      <PersonalExpenseAmounts
        currency={currency}
        setCurrency={setCurrency}
        amount={amount}
        setAmount={setAmount}
        rate={rate}
        setRate={setRate}
      />
      <div className="pv-actions">
        <button disabled={vault.busy} type="submit">
          {uiText(entry ? 'حفظ التعديل' : 'حفظ المصروف')}
        </button>
        {entry && (
          <button disabled={vault.busy} type="button" onClick={onDone}>
            {uiText('إلغاء')}
          </button>
        )}
      </div>
    </form>
  );
}
