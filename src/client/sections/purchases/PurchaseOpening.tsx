import { uiText } from '../../i18n/language.ts';
import type { OperationMessageSetter } from '../../components/useSuccessFeedback.ts';
import { useState } from 'react';
import { api, type PurchaseMerchantKey, type PurchasesPage } from '../../api.ts';
import { purchaseErrorText } from './purchaseEditorModel.ts';
import { useUnsavedDraft } from '../../dashboard/useUnsavedDraft.ts';

type Props = {
  page: PurchasesPage;
  merchant: PurchaseMerchantKey;
  reload: () => Promise<void>;
  setMessage: OperationMessageSetter;
};

export function PurchaseOpening({ page, merchant, reload, setMessage }: Props) {
  const [debt, setDebt] = useState(String(page.day.previousDebtUnits));
  const [vodafone, setVodafone] = useState(String(page.day.previousVodafoneUnits));
  const [busy, setBusy] = useState(false);
  const signature = JSON.stringify([debt, vodafone]);
  const { markSaved } = useUnsavedDraft(
    debt !== String(page.day.previousDebtUnits) || vodafone !== String(page.day.previousVodafoneUnits), busy, signature,
  );

  async function save() {
    setBusy(true);
    try {
      await api.setPurchaseOpening(merchant, {
        expectedDayVersion: page.day.version,
        previousDebtUnits: Number(debt || 0),
        previousVodafoneUnits: Number(vodafone || 0),
      });
      markSaved();
      await reload();
      setMessage(uiText("تم حفظ قيم البداية."), 'success');
    } catch (error) {
      setMessage(purchaseErrorText(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="purchase-opening">
      <strong>{uiText("ضبط البداية لأول تشغيل فقط")}</strong>
      <label>
        {uiText("القيمة السابقة")}<input
          dir="ltr"
          inputMode="numeric"
          value={debt}
          onChange={(event) => setDebt(event.target.value.replace(/[^0-9-]/g, ''))}
        />
      </label>
      <label>
        {uiText("فودافون المرحّل")}<input
          dir="ltr"
          inputMode="numeric"
          value={vodafone}
          onChange={(event) => setVodafone(event.target.value.replace(/[^0-9-]/g, ''))}
        />
      </label>
      <button disabled={busy} onClick={() => void save()}>
        {uiText("حفظ البداية")}</button>
    </div>
  );
}
