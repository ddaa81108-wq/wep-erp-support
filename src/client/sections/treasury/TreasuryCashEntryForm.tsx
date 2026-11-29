import { uiText } from '../../i18n/language.ts';
import type { FormEvent } from 'react';
import { useUnsavedForm } from '../../dashboard/useUnsavedForm.ts';
import { Modal } from '../../components/Modal.tsx';

export type TreasuryEntryMode = 'in' | 'out';

type TreasuryCashEntryFormProps = {
  mode: TreasuryEntryMode;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  dialog?: boolean;
};

export function TreasuryCashEntryForm({
  mode,
  busy,
  onCancel,
  onSubmit,
  dialog = false,
}: TreasuryCashEntryFormProps) {
  const { bindForm, trackChanges, confirmLeave } = useUnsavedForm(busy);
  const close = () => {
    if (!busy && confirmLeave()) onCancel();
  };
  const form = (
    <form
      ref={bindForm}
      onInput={trackChanges}
      onChange={trackChanges}
      className={`treasury-entry-form ${mode}`}
      onSubmit={onSubmit}
    >
      <strong>{mode === 'in' ? uiText('دخول فلوس نشطة') : uiText('خروج فلوس نشطة')}</strong>
      <label>
        {uiText('القيمة')}
        <input name="amountUnits" type="number" min="1" step="1" inputMode="numeric" required autoFocus />
      </label>
      <label>
        {uiText('البيان')}
        <input name="description" maxLength={500} placeholder={uiText('سبب الحركة')} />
      </label>
      <button
        type="button"
        disabled={dialog && busy}
        onClick={() => {
          if (confirmLeave()) onCancel();
        }}
      >
        {uiText('إلغاء')}
      </button>
      <button className="primary" disabled={busy}>
        {uiText(dialog ? 'حفظ' : 'اعتماد')}
      </button>
    </form>
  );
  return dialog ? (
    <Modal
      title={uiText(mode === 'in' ? 'دخول فلوس نشطة' : 'خروج فلوس نشطة')}
      onClose={close}
      className="treasury-entry-dialog"
    >
      {form}
    </Modal>
  ) : (
    form
  );
}
