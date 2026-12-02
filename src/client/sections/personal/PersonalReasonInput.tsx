import { useId, useState } from 'react';
import { uiText } from '../../i18n/language.ts';
import type { PersonalExpense } from '../../../shared/personalVault.ts';

export function PersonalReasonInput({
  entries,
  initial = '',
}: {
  entries: PersonalExpense[];
  initial?: string;
}) {
  const id = useId(),
    [reason, setReason] = useState(initial);
  const suggestions = [...new Set(entries.map((entry) => entry.reason).reverse())]
    .filter((value) => value.includes(reason.trim()) && value !== reason)
    .slice(0, 10);
  return (
    <label className="pv-reason">
      {uiText('السبب')}
      <input
        name="reason"
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        list={id}
        maxLength={600}
        required
        autoComplete="off"
      />
      <datalist id={id}>
        {suggestions.map((value) => (
          <option key={value} value={value} />
        ))}
      </datalist>
    </label>
  );
}
