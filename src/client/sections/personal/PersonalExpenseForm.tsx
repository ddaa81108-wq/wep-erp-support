import { useRef, useState } from 'react';
import type { PersonalExpense } from '../../../shared/personalVault.ts';
import type { PersonalVaultController } from './usePersonalVault.ts';
import { uiText } from '../../i18n/language.ts';
import { libyaInput, privateDecimal } from './personalFormat.ts';

export function PersonalExpenseForm({
  vault,
  entry,
  onDone,
}: {
  vault: PersonalVaultController;
  entry?: PersonalExpense;
  onDone: () => void;
}) {
  const requestId = useRef(crypto.randomUUID()),
    saving = useRef(false);
  const [egp, setEgp] = useState(entry ? privateDecimal(entry.egpMinor, 2) : '');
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
              egp,
              rate,
            },
            entry ? 'PATCH' : 'POST',
          )
          .then((ok) => {
            if (ok) {
              form.reset();
              setEgp('');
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
      <label className="pv-reason">
        {uiText('السبب')}
        <input name="reason" defaultValue={entry?.reason ?? ''} maxLength={600} required />
      </label>
      <label>
        {uiText('المبلغ بالجنيه المصري')}
        <input
          name="egp"
          inputMode="decimal"
          value={egp}
          onChange={(event) => setEgp(event.target.value)}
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
