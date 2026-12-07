import { useCallback, useEffect, useState, useRef } from 'react';
import type { User } from '../api.ts';
import { api } from '../api.ts';
import { ApiError } from '../apiTransport.ts';
import type { VodafoneProfile, VodafoneRequest } from '../../shared/vodafone.ts';
import { useRealtimeRefresh } from '../realtime/useRealtimeRefresh.ts';
import { vfApi, vfMoney } from './api.ts';
import { useSafeWrite } from './useSafeWrite.ts';
import { CustomerHistory } from './CustomerHistory.tsx';
import { isVodafoneRecipient, recipientDigits } from '../../shared/vodafoneRecipient.ts';
import { useTransferCooldown } from './useTransferCooldown.ts';
import { TransferFields, transferQuote, type AmountSource } from './TransferFields.tsx';
import { EditTransfer } from './EditTransfer.tsx';
import { LatestRequests } from './LatestRequests.tsx';
import './vodafone.css';
import './customer-portal.css';
import './customer-compact.css';
type Page = 'transfer' | 'payment' | 'history';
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
    [cursor, setCursor] = useState<string | null>(null);
  const [page, setPage] = useState<Page>('transfer'),
    [historyKind, setHistoryKind] = useState<'transfer' | 'payment'>('transfer');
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
    kind = page === 'history' ? historyKind : page;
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
  const validAmount =
    page === 'transfer'
      ? !!quote.egp && !!quote.lyd
      : /^\d+$/.test(amount) && Number.isSafeInteger(Number(amount)) && Number(amount) > 0;
  async function submit() {
    if (
      frozen ||
      !validAmount ||
      page === 'history' ||
      (page === 'transfer' && (!isVodafoneRecipient(phone) || cooldown.seconds > 0))
    )
      return;
    const ok = await write.run({
      path: 'requests',
      body: {
        requestId: crypto.randomUUID(),
        kind: page,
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
    setAmount('');
    setNote('');
    setMessage('');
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
                ['payment', 'الإيداعات الليبية'],
                ['history', 'السجل'],
              ] as const
            ).map(([key, label]) => (
              <button key={key} disabled={frozen} aria-pressed={page === key} onClick={() => openPage(key)}>
                {label}
              </button>
            ))}
          </nav>
          {page === 'history' ? (
            <CustomerHistory
              kind={historyKind}
              onKind={setHistoryKind}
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
            <div className="vf-customer-body">
              <section className="vf-panel vf-customer-entry">
                <div className="vf-entry-title">
                  <span>{page === 'transfer' ? '01' : '02'}</span>
                  <div>
                    <h2>{page === 'transfer' ? 'إرسال حوالة فودافون كاش' : 'إبلاغ عن إيداع ليبي'}</h2>
                    <small>
                      {page === 'transfer'
                        ? 'اكتب المصري أو الليبي؛ يُحسب المقابل تلقائيًا.'
                        : 'بعد تسليم النقدية للإدارة، سجّل المبلغ هنا.'}
                    </small>
                  </div>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submit();
                  }}
                >
                  <fieldset disabled={frozen}>
                    {page === 'transfer' ? (
                      <TransferFields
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
                    ) : (
                      <label>
                        المبلغ المسلّم بالدينار الليبي
                        <input
                          name="amountLyd"
                          inputMode="numeric"
                          dir="ltr"
                          required
                          value={amount}
                          maxLength={12}
                          onChange={(e) => setAmount(recipientDigits(e.target.value))}
                        />
                        <small>لن يُضاف إلى رصيدك إلا بعد موافقة الإدارة على الاستلام.</small>
                      </label>
                    )}
                    <details className="vf-optional-note">
                      <summary>ملاحظة اختيارية</summary>
                      <label>
                        ملاحظة اختيارية
                        <textarea
                          value={note}
                          maxLength={500}
                          rows={2}
                          onChange={(e) => setNote(e.target.value)}
                        />
                      </label>
                    </details>
                    <button
                      className="vf-primary vf-send"
                      disabled={
                        !validAmount ||
                        (page === 'transfer' && (!isVodafoneRecipient(phone) || cooldown.seconds > 0))
                      }
                    >
                      {write.busy
                        ? 'جارٍ الإرسال…'
                        : page === 'payment'
                          ? 'إرسال الإيداع للمراجعة'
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
              </section>
              <LatestRequests
                items={visibleItems}
                userId={user.id}
                frozen={frozen}
                loading={loadedKind !== kind}
                onEdit={setEditing}
                onHistory={() => {
                  setHistoryKind(kind);
                  openPage('history');
                }}
              />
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
