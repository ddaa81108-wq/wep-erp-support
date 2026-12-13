import { useCallback, useEffect, useState, useRef } from 'react';
import type { User } from '../api.ts';
import { api } from '../api.ts';
import { ApiError } from '../apiTransport.ts';
import type { VodafoneProfile, VodafoneRequest } from '../../shared/vodafone.ts';
import { useRealtimeRefresh } from '../realtime/useRealtimeRefresh.ts';
import { vfApi, vfMoney, type CompletionNotice } from './api.ts';
import { useSafeWrite } from './useSafeWrite.ts';
import { CustomerHistory } from './CustomerHistory.tsx';
import { isVodafoneRecipient } from '../../shared/vodafoneRecipient.ts';
import { useTransferCooldown } from './useTransferCooldown.ts';
import { TransferFields, transferQuote, type AmountSource } from './TransferFields.tsx';
import { EditTransfer } from './EditTransfer.tsx';
import { AccountStatement } from './AccountStatement.tsx';
import { LatestRequests } from './LatestRequests.tsx';
import { TransferCompletionNotice } from './TransferCompletionNotice.tsx';
import { RequestDateSearch } from './RequestDateSearch.tsx';
import './vodafone.css';
import './customer-portal.css';
import './customer-compact.css';
import './transfer-form.css';
import './customer-search-mobile.css';
type Page = 'transfer' | 'statement' | 'history' | 'search';
export function VodafonePortal({
  user,
  onLogout,
  onThemeToggle,
}: {
  user: User;
  onLogout: () => void;
  onThemeToggle: () => void;
}) {
  const [profile, setProfile] = useState<VodafoneProfile | null>(null),
    [items, setItems] = useState<VodafoneRequest[]>([]),
    [recentCompletions, setRecentCompletions] = useState<CompletionNotice[]>([]),
    [cursor, setCursor] = useState<string | null>(null);
  const [page, setPage] = useState<Page>('transfer');
  const [mobileView, setMobileView] = useState<'entry' | 'follow'>('entry');
  useEffect(() => {
    const base = { page: 'transfer' as Page, view: 'entry' as const, guard: false };
    history.replaceState({ ...history.state, vfPortal: base }, '');
    history.pushState({ ...history.state, vfPortal: { ...base, guard: true } }, '');
    const onBack = (event: PopStateEvent) => {
      const state = event.state?.vfPortal as { page?: Page; view?: 'entry' | 'follow'; guard?: boolean } | undefined;
      if (!state?.guard) {
        history.pushState({ ...history.state, vfPortal: { ...base, guard: true } }, '');
        setPage('transfer');
        setMobileView('entry');
        return;
      }
      setPage(state.page ?? 'transfer');
      setMobileView(state.view ?? 'entry');
    };
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, []);
  const [editing, setEditing] = useState<VodafoneRequest | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadedKind, setLoadedKind] = useState<string | null>(null);
  const [amount, setAmount] = useState(''),
    [source, setSource] = useState<AmountSource>('EGP'),
    [phone, setPhone] = useState(''),
    [note, setNote] = useState(''),
    [message, setMessage] = useState(''),
    [readError, setReadError] = useState('');
  const write = useSafeWrite(user.id, true),
    kind = 'transfer' as const;
  const pendingEditId = write.pending?.path.match(/^requests\/([\w-]+)\/edit$/)?.[1];
  useEffect(() => {
    if (!pendingEditId) return;
    let live = true;
    void vfApi
      .detail(pendingEditId)
      .then((item) => {
        if (live) setEditing(item);
      })
      .catch((e) => {
        if (live) setReadError(String(e));
      });
    return () => {
      live = false;
    };
  }, [pendingEditId]);
  const frozen = write.busy || !!write.pending,
    readSequence = useRef(0);
  const refresh = useCallback(async () => {
    const sequence = ++readSequence.current;
    try {
      const p = await vfApi.profile();
      if (sequence !== readSequence.current) return;
      if (p.status === 'active') {
        const data = await vfApi.list(undefined, kind);
        if (sequence !== readSequence.current) return;
        setItems(data.items);
        setRecentCompletions(data.recentCompletions ?? data.items);
        setCursor(data.nextCursor);
        setLoadedKind(kind);
      }
      setProfile(p);
      setReadError('');
    } catch (e) {
      setReadError(e instanceof Error ? e.message : 'تعذر تحديث البيانات.');
    }
  }, [kind]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useRealtimeRefresh({
    topics: ['vodafone.changed', 'vodafone.rate.changed'],
    cursorKey: 'vf:' + user.id,
    onChange: refresh,
  });
  const quote = transferQuote(amount, source, profile?.rateMicros ?? null);
  const cooldown = useTransferCooldown(phone, quote.egp, page === 'transfer');
  const { acceptFailure } = cooldown;
  useEffect(() => acceptFailure(write.failure), [write.failure, acceptFailure]);
  const validAmount = !!quote.egp && !!quote.lyd;
  async function submit() {
    if (
      frozen ||
      !validAmount ||
      page !== 'transfer' ||
      (page === 'transfer' && (!isVodafoneRecipient(phone) || cooldown.seconds > 0))
    )
      return;
    const ok = await write.run({
      path: 'requests',
      body: {
        requestId: crypto.randomUUID(),
        kind: 'transfer',
        ...(page === 'transfer' && source === 'EGP'
          ? { amountEgp: Number(amount) }
          : { amountLyd: Number(amount) }),
        ...(page === 'transfer'
          ? { phone, rateVersion: profile?.rateVersion, rateQuote: profile?.rateQuote }
          : {}),
        note,
      },
    });
    if (ok) {
      setAmount('');
      setPhone('');
      setNote('');
      setMessage('وصل طلبك إلى الإدارة. تابع حالته أدناه أو من السجل.');
      await refresh();
    }
  }
  async function loadMore() {
    if (loadingMore || !cursor || loadedKind !== kind) return;
    const seq = readSequence.current;
    setLoadingMore(true);
    try {
      const data = await vfApi.list(cursor, kind);
      if (seq !== readSequence.current) return;
      setItems((old) => [...old, ...data.items.filter((i) => !old.some((p) => p.id === i.id))]);
      setCursor(data.nextCursor);
    } catch (e) {
      setReadError(String(e));
    } finally {
      setLoadingMore(false);
    }
  }
  function openPage(next: Page) {
    if (frozen) return;
    setPage(next);
    setMobileView('entry');
    history.pushState({ ...history.state, vfPortal: { page: next, view: 'entry', guard: true } }, '');
    setAmount('');
    setNote('');
    setMessage('');
  }
  function showFollow() {
    setMobileView('follow');
    history.pushState({ ...history.state, vfPortal: { page: 'transfer', view: 'follow', guard: true } }, '');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function showEntry() {
    setMobileView('entry');
    history.pushState({ ...history.state, vfPortal: { page: 'transfer', view: 'entry', guard: true } }, '');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  const visibleItems = loadedKind === kind ? items.filter((i) => i.kind === kind) : [];
  return (
    <main className="vf vf-portal vf-customer-workspace" dir="rtl">
      <header className="vf-customer-header">
        <div>
          <small>حسابك الخاص</small>
          <h1>مرحبًا، {user.displayName}</h1>
        </div>
        <div>
          <button onClick={onThemeToggle} aria-label="ليل / نهار">
            ◐
          </button>
          <button
            disabled={frozen}
            onClick={async () => {
              try {
                await api.logout();
                onLogout();
              } catch (e) {
                if (e instanceof ApiError && e.status === 401) onLogout();
                else setReadError('تعذر تأكيد الخروج؛ أعد المحاولة.');
              }
            }}
          >
            خروج
          </button>
        </div>
      </header>
      {readError && (
        <div role="alert">
          {readError}
          <button onClick={() => void refresh()}>إعادة المحاولة</button>
        </div>
      )}
      {!profile ? (
        <p>جارٍ تحميل حسابك…</p>
      ) : profile.status !== 'active' ? (
        <section className="vf-panel">
          <h2>حسابك بانتظار اعتماد الإدارة</h2>
        </section>
      ) : (
        <>
          <TransferCompletionNotice key={user.id} userId={user.id} items={recentCompletions} />
          <section className="vf-customer-balance" data-balance={Math.sign(profile.balanceUnits ?? 0)}>
            <div>
              <small>{profile.customerName}</small>
              <b>
                {(profile.balanceUnits ?? 0) > 0
                  ? 'دين عليك'
                  : (profile.balanceUnits ?? 0) < 0
                    ? 'أمانة لك'
                    : 'الرصيد صفر'}
              </b>
            </div>
            <strong>
              {vfMoney(Math.abs(profile.balanceUnits ?? 0))}
              <small>د.ل</small>
            </strong>
            <p>رصيدك مطابق للمنظومة؛ يتغير بعد الاعتماد فقط.</p>
          </section>
          <nav className="vf-customer-nav" aria-label="صفحات العميل">
            {(
              [
                ['transfer', 'حوالة جديدة'],
                ['statement', 'كشف الحساب'],
                ['history', 'السجل'],
                ['search', 'بحث'],
              ] as const
            ).map(([key, label]) => (
              <button key={key} disabled={frozen} aria-pressed={page === key} onClick={() => openPage(key)}>
                {label}
              </button>
            ))}
          </nav>
          {page === 'search' ? (
            <RequestDateSearch admin={false} />
          ) : page === 'statement' ? (
            <AccountStatement />
          ) : page === 'history' ? (
            <CustomerHistory
              onEdit={(item) => {
                if (!frozen) setEditing(item);
              }}
              visibleItems={visibleItems}
              loading={loadedKind !== kind}
              hasMore={loadedKind === kind && !!cursor}
              loadingMore={loadingMore}
              onMore={() => void loadMore()}
            />
          ) : (
            <div className="vf-customer-body" data-mobile-view={mobileView}>
              <section className="vf-panel vf-customer-entry">
                <h2 className="vf-transfer-title">حوالة جديدة</h2>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submit();
                  }}
                >
                  <fieldset disabled={frozen}>
                    <TransferFields
                      compact
                      phone={phone}
                      onPhone={setPhone}
                      value={amount}
                      source={source}
                      onAmount={(v, s) => {
                        setAmount(v);
                        setSource(s);
                      }}
                      rate={profile.rateMicros}
                    />
                    <label className="vf-transfer-note">
                      ملاحظة
                      <textarea
                        value={note}
                        maxLength={500}
                        rows={1}
                        placeholder="اختياري"
                        onChange={(e) => setNote(e.target.value)}
                      />
                    </label>
                    <button
                      className="vf-primary vf-send"
                      disabled={
                        !validAmount ||
                        (page === 'transfer' && (!isVodafoneRecipient(phone) || cooldown.seconds > 0))
                      }
                    >
                      {write.busy
                        ? 'جارٍ الإرسال…'
                        : cooldown.seconds > 0
                          ? 'انتظار انتهاء المدة'
                          : cooldown.hasNotice
                            ? 'إرسال الحوالة مجددًا'
                            : 'إرسال الحوالة'}
                    </button>
                  </fieldset>
                </form>
                {cooldown.hasNotice && page === 'transfer' && (
                  <div className="vf-cooldown" role="status">
                    <strong>
                      {cooldown.duplicateAmount
                        ? 'الرقم والقيمة متكرران — الانتظار 20 دقيقة'
                        : 'رقم المستلم مكرر — الانتظار 10 دقائق'}
                    </strong>
                    <p>
                      {cooldown.seconds > 0
                        ? `متبقي ${Math.floor(cooldown.seconds / 60)}:${String(cooldown.seconds % 60).padStart(2, '0')}`
                        : 'انتهت المدة. راجع بياناتك ثم أرسل مجددًا.'}
                    </p>
                    <small>لا يُرسل الطلب تلقائيًا بعد الانتظار.</small>
                  </div>
                )}
                {message && <p role="status">{message}</p>}
                {write.error && <p role="alert">{write.error}</p>}
                {write.pending && (
                  <button
                    disabled={write.busy}
                    onClick={async () => {
                      if (await write.run()) {
                        setAmount('');
                        setMessage('تم تأكيد طلبك.');
                        await refresh();
                      }
                    }}
                  >
                    التحقق من الحفظ
                  </button>
                )}
                <button type="button" className="vf-mobile-follow-trigger" onClick={showFollow}>متابعة العمليات ←</button>
              </section>
              <div className="vf-customer-follow">
                <button type="button" className="vf-mobile-return" onClick={showEntry}>→ العودة إلى حوالة جديدة</button>
              <LatestRequests
                items={visibleItems}
                userId={user.id}
                frozen={frozen}
                loading={loadedKind !== kind}
                onEdit={setEditing}
                onHistory={() => {
                  openPage('history');
                }}
              />
              </div>
            </div>
          )}
        </>
      )}
      {editing && (
        <EditTransfer
          key={editing.id}
          item={editing}
          write={write}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      )}
    </main>
  );
}
