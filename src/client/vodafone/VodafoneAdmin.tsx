import { ProviderSettings } from './ProviderSettings.tsx';
import { AhramPayDispatch } from './AhramPayDispatch.tsx';
import { request } from '../apiTransport.ts';
import { useCallback, useEffect, useState, useRef } from 'react';
import type { User } from '../api.ts';
import type { VodafoneRequest } from '../../shared/vodafone.ts';
import { useRealtimeRefresh } from '../realtime/useRealtimeRefresh.ts';
import { vfApi, type Account } from './api.ts';
import { RequestRegister } from './RequestRegister.tsx';
import { DecisionPanel } from './DecisionPanel.tsx';
import { AccountManagement } from './AccountManagement.tsx';
import { useStartTransfer } from './useStartTransfer.ts';
import { PriceLevels } from './PriceLevels.tsx';
import { AccountStatement } from './AccountStatement.tsx';
import { RequestDateSearch } from './RequestDateSearch.tsx';
import './vodafone.css';
export function VodafoneAdmin({ user }: { user: User }) {
  const [dispatch, setDispatch] = useState<VodafoneRequest | null>(null);
  const [providerAvailable, setProviderAvailable] = useState(false);
  useEffect(() => {
    void request<{ available: boolean }>('/api/vodafone/admin/ahrampay')
      .then((r) => setProviderAvailable(r.available))
      .catch(() => setProviderAvailable(false));
  }, []);
  const [tiers, setTiers] = useState<{ tier: number; rateMicros: number | null; version: number }[]>([]);
  const [items, setItems] = useState<VodafoneRequest[]>([]),
    [cursor, setCursor] = useState<string | null>(null),
    [accounts, setAccounts] = useState<Account[]>([]),
    [rate, setRate] = useState<{ rateMicros: number | null; version: number }>({
      rateMicros: null,
      version: 0,
    });
  const [hasLegacyDeposits, setHasLegacyDeposits] = useState(false);
  const [tab, setTab] = useState<'transfers' | 'deposits' | 'statement' | 'accounts' | 'rate' | 'provider' | 'search'>(
      'transfers',
    ),
    [selected, setSelected] = useState<VodafoneRequest | null>(null),
    [error, setError] = useState('');
  const [loadedKind, setLoadedKind] = useState<string | null>(null);

  const kind = tab === 'deposits' ? 'payment' : 'transfer';
  const readSequence = useRef(0);
  const refresh = useCallback(async () => {
    const sequence = ++readSequence.current;
    const pageRequest = vfApi.list(undefined, kind);
    const [page, a, r, legacy] = await Promise.all([
      pageRequest, vfApi.accounts(), vfApi.rate(),
      kind === 'payment' ? pageRequest : vfApi.list(undefined, 'payment'),
    ]);
    if (sequence !== readSequence.current) return;
    setItems(page.items);
    setLoadedKind(kind);
    setCursor(page.nextCursor);
    setAccounts(a.items);
    setRate(r);
    setTiers(r.tiers);
    setHasLegacyDeposits(legacy.items.length > 0);
    setError('');
  }, [kind]);
  const refreshAfterSave = async () => {
    try {
      await refresh();
    } catch (error) {
      setError('تم تأكيد الحفظ؛ تعذر تحديث العرض. ' + String(error));
    }
  };
  const startControl = useStartTransfer(user.id, refreshAfterSave);
  useEffect(() => {
    void refresh().catch((e) => setError(String(e)));
  }, [refresh]);
  useRealtimeRefresh({
    topics: ['vodafone.changed', 'vodafone.rate.changed'],
    cursorKey: 'vf-admin:' + user.id,
    onChange: refresh,
  });
  return (
    <section className="vf vf-admin" dir="rtl">
      <header className="vf-heading">
        <div>
          <h1>استلامات تحويلات فودافون كاش</h1>
          <p>لا يُسجّل أي دين أو سداد إلا عند الاعتماد.</p>
        </div>
        <span className="vf-rate">
          ثلاثة مستويات · السعر الأساسي:{' '}
          {rate.rateMicros === null ? 'غير محدد' : rate.rateMicros / 1e6 + ' ج.م / د.ل'}
        </span>
      </header>
      <nav className="vf-tabs">
        <button aria-pressed={tab === 'transfers'} onClick={() => setTab('transfers')}>
          حوالات فودافون
        </button>
        <button aria-pressed={tab === 'statement'} onClick={() => setTab('statement')}>
          كشف الحسابات
        </button>
        <button aria-pressed={tab === 'search'} onClick={() => setTab('search')}>بحث بالتاريخ</button>
        {hasLegacyDeposits && <button aria-pressed={tab === 'deposits'} onClick={() => setTab('deposits')}>
          طلبات الإيداع السابقة
        </button>}
        <button aria-pressed={tab === 'accounts'} onClick={() => setTab('accounts')}>
          حسابات العملاء
        </button>
        <button aria-pressed={tab === 'rate'} onClick={() => setTab('rate')}>
          سعر التحويل
        </button>
        <button onClick={() => setTab('provider')} aria-pressed={tab === 'provider'}>
          ربط الأهرام
        </button>
      </nav>
      {error && (
        <p role="alert">
          {error}
          <button
            onClick={() =>
              void refresh()
                .then(() => setError(''))
                .catch((e) => setError(String(e)))
            }
          >
            إعادة المحاولة
          </button>
        </p>
      )}
      {tab === 'search' && <RequestDateSearch admin />}
      {(tab === 'transfers' || tab === 'deposits') && (
        <>
          <RequestRegister
            key={kind}
            kind={kind}
            loading={loadedKind !== kind}
            items={items.filter((item) => item.kind === kind)}
            onSelect={setSelected}
            onDispatch={providerAvailable ? setDispatch : undefined}
            startControl={startControl}
            adminUserId={user.id}
            onOperationSaved={refreshAfterSave}
          />
          {cursor && (
            <button
              onClick={async () => {
                try {
                  const sequence = readSequence.current;
                  const page = await vfApi.list(cursor, kind);
                  if (sequence !== readSequence.current) return;
                  setItems((old) => [
                    ...old,
                    ...page.items.filter((row) => !old.some((p) => p.id === row.id)),
                  ]);
                  setCursor(page.nextCursor);
                } catch (e) {
                  setError(String(e));
                }
              }}
            >
              عرض الأقدم
            </button>
          )}
        </>
      )}
      {tab === 'provider' && <ProviderSettings onSaved={() => setProviderAvailable(true)} />}
      {tab === 'accounts' && (
        <AccountManagement items={accounts} userId={user.id} onSaved={refreshAfterSave} />
      )}
      {tab === 'statement' && <AccountStatement accounts={accounts} />}
      {tab === 'rate' && <PriceLevels tiers={tiers} userId={user.id} onSaved={refreshAfterSave} />}
      {dispatch && (
        <AhramPayDispatch
          item={dispatch}
          canApproveAmount={user.isOwner === true}
          userId={user.id}
          onClose={() => setDispatch(null)}
          onSaved={refreshAfterSave}
        />
      )}
      {selected && (
        <DecisionPanel
          key={selected.id + ':' + selected.version}
          item={selected}
          userId={user.id}
          onClose={() => setSelected(null)}
          onSaved={refreshAfterSave}
        />
      )}
    </section>
  );
}
