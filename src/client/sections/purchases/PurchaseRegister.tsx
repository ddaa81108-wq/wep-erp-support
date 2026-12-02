import { uiText } from '../../i18n/language.ts';
import { flushBeforeNavigation } from '../../dashboard/navigationGuards.ts';
import { useMemo, useRef } from 'react';
import { useCockpitAppearance } from '../../components/useCockpitAppearance.ts';
import { usePurchaseRegisterScroll } from './usePurchaseRegisterScroll.ts';
import { ChevronDown } from 'lucide-react';
import { PurchaseInlineEditor } from './PurchaseInlineEditor.tsx';
import type { usePurchasesPage } from './usePurchasesPage.ts';
import { PurchaseRegisterHeader } from './PurchaseRegisterHeader.tsx';
import { PurchaseEntryGroup } from './PurchaseEntryGroup.tsx';
import { PurchaseRegisterTotals } from './PurchaseRegisterTotals.tsx';
import { PurchaseDayDivider } from './PurchaseDayDivider.tsx';
import { purchaseRunningBalances } from './purchaseRunningBalance.ts';
import { purchaseTypeOptions } from './purchaseTypeOptions.ts';
import { PurchaseContinuousFooter } from './PurchaseContinuousFooter.tsx';

type PurchaseRegisterProps = {
  purchases: ReturnType<typeof usePurchasesPage>;
  canWrite: boolean;
  canFinalize: boolean;
};

export function PurchaseRegister({ purchases, canWrite, canFinalize }: PurchaseRegisterProps) {
  const registerRef = useRef<HTMLDivElement>(null);
  const {
    merchant,
    page,
    entries,
    editingId,
    setEditingId,
    busy,
    setBusy,
    setMessage,
    refreshAfterCommit,
    markDirty,
    cancelEditing,
    remove,
    toggleCorrection,
    older,
  } = purchases;
  const typeOptions = useMemo(() => purchaseTypeOptions(entries), [entries]);
  const hasPage = page !== null;
  const cockpit = useCockpitAppearance();
  usePurchaseRegisterScroll(
    registerRef,
    hasPage,
    `${merchant}:${page?.day.dayNumber}`,
    cockpit,
    Boolean(page?.continuous),
  );

  if (!page) return null;
  const runningBalances = purchaseRunningBalances(entries, page.day.totalDebtUnits);
  const emptyCurrentDay = !entries.some((entry) => entry.dayId === page.day.id);
  const continuous = Boolean(page.continuous);

  return (
    <div className="purchase-register" ref={registerRef}>
      {page.nextBefore && (
        <button className="purchase-older" onClick={() => void older()} disabled={busy}>
          <ChevronDown size={14} />
          {uiText('تحميل معاملات أقدم')}
        </button>
      )}
      <PurchaseRegisterHeader continuous={continuous} />
      {entries.map((entry, index) => {
        return (
          <PurchaseEntryGroup
            key={entry.id}
            entry={entry}
            showSeparator={!continuous && (index === 0 || entries[index - 1].dayNumber !== entry.dayNumber)}
            continuous={continuous}
            typeOptions={typeOptions}
            balanceBeforeUnits={runningBalances.get(entry.id)?.before ?? null}
            runningBalanceUnits={runningBalances.get(entry.id)?.after ?? null}
            partialOpening={index === 0 && page.nextBefore !== null}
            editing={editingId === entry.id}
            busy={busy}
            canWrite={canWrite}
            canFinalize={canFinalize}
            merchant={merchant}
            onEdit={async () => {
              if (editingId && editingId !== entry.id && !(await flushBeforeNavigation())) return;
              setEditingId(entry.id);
            }}
            onRemove={() => void remove(entry)}
            onToggleCorrection={(open) => void toggleCorrection(entry, open)}
            onMarkDirty={() => markDirty(entry.id)}
            onCancelEditing={cancelEditing}
            onSaved={async () => {
              setEditingId(null);
              return refreshAfterCommit();
            }}
            onBusyChange={setBusy}
            onMessage={setMessage}
          />
        );
      })}
      {(canWrite || emptyCurrentDay) && (
        <div className={`purchase-day-entry purchase-day-tone-${page.day.dayNumber % 5}`}>
          {emptyCurrentDay && !continuous && (
            <PurchaseDayDivider
              dayNumber={page.day.dayNumber}
              businessDate={page.day.businessDate}
              status="draft"
              balance={page.day.previousDebtUnits}
            />
          )}
          {canWrite && (
            <PurchaseInlineEditor
              continuous={continuous}
              typeOptions={typeOptions}
              key={`${merchant}:${page.day.dayNumber}`}
              dayVersion={page.day.version}
              balanceBeforeUnits={page.day.totalDebtUnits}
              busy={busy}
              markDirty={markDirty}
              cancel={() => {}}
              saved={async () => {
                const refreshed = await refreshAfterCommit();
                if (refreshed)
                  window.setTimeout(
                    () => document.querySelector<HTMLInputElement>('[data-new-value]')?.focus(),
                    0,
                  );
                return refreshed;
              }}
              merchant={merchant}
              setBusy={setBusy}
              setMessage={setMessage}
            />
          )}
        </div>
      )}
      {continuous ? (
        <PurchaseContinuousFooter page={page} />
      ) : (
        <PurchaseRegisterTotals totals={page.registerTotals} />
      )}
    </div>
  );
}
