import { useState } from 'react';
import { useSafeWrite } from './useSafeWrite.ts';
type Level = { tier: number; rateMicros: number | null; version: number };
function PriceEditor({
  level,
  userId,
  onSaved,
}: {
  level: Level;
  userId: string;
  onSaved: () => Promise<void>;
}) {
  const [value, setValue] = useState('');
  const write = useSafeWrite(userId);
  return (
    <form
      className="vf-panel"
      onSubmit={async (e) => {
        e.preventDefault();
        if (
          await write.run({
            path: 'admin/rate',
            body: { tier: level.tier, rate: value, expectedVersion: level.version },
          })
        ) {
          setValue('');
          await onSaved();
        }
      }}
    >
      <h3>المستوى {level.tier}</h3>
      <p>
        السعر الحالي: <b>{level.rateMicros ? level.rateMicros / 1e6 : 'غير محدد'}</b> ج.م لكل د.ل
      </p>
      <label>
        سعر المستوى {level.tier}
        <input
          name={'rate-' + level.tier}
          inputMode="decimal"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          required
          disabled={write.busy || !!write.pending}
        />
      </label>
      <button disabled={write.busy || !!write.pending}>اعتماد السعر</button>
      {write.error && <p role="alert">{write.error}</p>}
      {write.pending && (
        <button
          type="button"
          disabled={write.busy}
          onClick={async () => {
            if (await write.run()) await onSaved();
          }}
        >
          التحقق من الحفظ
        </button>
      )}
    </form>
  );
}
export function PriceLevels({
  tiers,
  userId,
  onSaved,
}: {
  tiers: Level[];
  userId: string;
  onSaved: () => Promise<void>;
}) {
  return (
    <section>
      <h2>ثلاثة مستويات لأسعار العملاء</h2>
      <p>اختر مستوى كل عميل من حسابات العملاء. يظهر له سعره فقط. الطلبات السابقة تحتفظ بسعرها.</p>
      <div className="vf-account-fields">
        {tiers.map((level) => (
          <PriceEditor key={level.tier} level={level} userId={userId} onSaved={onSaved} />
        ))}
      </div>
    </section>
  );
}
