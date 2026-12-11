import { useState } from 'react';
import { vfApi } from './api.ts';
import { useSafeWrite } from './useSafeWrite.ts';
export function ClientAccountCreate({ userId, onSaved }: { userId: string; onSaved: () => Promise<void> }) {
  const [query, setQuery] = useState(''),
    [tier, setTier] = useState(1),
    [cards, setCards] = useState<{ id: string; name: string }[]>([]),
    [selected, setSelected] = useState(''),
    [name, setName] = useState(''),
    [login, setLogin] = useState(''),
    [password, setPassword] = useState(''),
    [searching, setSearching] = useState(false),
    [inviting, setInviting] = useState(false),
    [invite, setInvite] = useState(''),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const write = useSafeWrite(userId),
    locked = searching || inviting || write.busy || !!write.pending;
  async function createInvite() {
    if (locked || !selected) return;
    setInviting(true);
    setInvite('');
    setError('');
    try {
      const { token } = await vfApi.write<{ token: string }>('admin/invites', { customerId: selected });
      const origin = window.location.hostname === 'vip2100.com'
        ? 'https://cash.vip2100.com'
        : window.location.origin;
      const link = new URL('/vodafone', origin);
      link.searchParams.set('vfInvite', token);
      setInvite(link.href);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'تعذر إنشاء الدعوة.');
    } finally {
      setInviting(false);
    }
  }
  async function finish() {
    setPassword('');
    setMessage('تم إنشاء حساب ' + login + '؛ سيغيّر العميل كلمة المرور عند أول دخول.');
    await onSaved();
  }
  return (
    <div className="vf-account-create">
      <h2>إنشاء حساب عميل وربطه بالكارت</h2>
      <p>تحدد الإدارة اسم الدخول وكلمة المرور المؤقتة. لا يدخل العميل للحوالات قبل اختيار كلمة خاصة به.</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setSearching(true);
          setError('');
          try {
            setCards((await vfApi.cards(query)).items);
            setSelected('');
            setInvite('');
          } catch (e) {
            setError(String(e));
          } finally {
            setSearching(false);
          }
        }}
      >
        <div className="vf-inline">
          <input
            aria-label="البحث عن كارت العميل"
            disabled={locked}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button disabled={locked}>بحث الكروت</button>
        </div>
      </form>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            await write.run({
              path: 'admin/accounts',
              body: {
                requestId: crypto.randomUUID(),
                customerId: selected,
                username: login,
                displayName: name,
                temporaryPassword: password,
                priceTier: tier,
              },
            })
          )
            await finish();
        }}
      >
        <fieldset disabled={locked}>
          <label>
            الكارت المرتبط
            <select
              aria-label="الكارت المرتبط"
              value={selected}
              required
              onChange={(e) => {
                setSelected(e.target.value);
                setName(cards.find((c) => c.id === e.target.value)?.name ?? '');
                setPassword('');
                setMessage('');
                setInvite('');
              }}
            >
              <option value="">ابحث ثم اختر الكارت</option>
              {cards.map((card) => (
                <option value={card.id} key={card.id}>
                  {card.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            مستوى سعر العميل
            <select
              aria-label="مستوى سعر العميل"
              value={tier}
              onChange={(e) => setTier(Number(e.target.value))}
            >
              {[1, 2, 3].map((t) => (
                <option key={t} value={t}>
                  المستوى {t}
                </option>
              ))}
            </select>
            <small>يظهر للعميل سعره فقط دون اسم المستوى.</small>
          </label>
          <div className="vf-account-fields">
            <label>
              اسم العميل
              <input
                name="displayName"
                value={name}
                onChange={(e) => setName(e.target.value)}
                minLength={2}
                maxLength={120}
                required
              />
            </label>
            <label>
              اسم دخول العميل
              <input
                name="username"
                type="text"
                dir="ltr"
                autoComplete="off"
                value={login}
                onChange={(e) => setLogin(e.target.value)}
                minLength={3}
                maxLength={80}
                aria-describedby="vf-login-name-help"
                required
              />
              <small id="vf-login-name-help">يمكن استخدام اسم أو أرقام مثل 1111؛ لا يشترط @ أو .com.</small>
            </label>
            <label>
              كلمة المرور المؤقتة
              <input
                name="temporaryPassword"
                type="password"
                autoComplete="new-password"
                dir="ltr"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={10}
                maxLength={256}
                required
              />
            </label>
          </div>
          <button className="vf-primary" disabled={!selected}>
            إنشاء حساب العميل
          </button>
        </fieldset>
      </form>
      <button type="button" disabled={locked || !selected} onClick={() => void createInvite()}>
        {inviting ? 'جارٍ إنشاء الدعوة…' : 'إنشاء دعوة'}
      </button>
      {invite && <label>
        رابط الدعوة للاستخدام مرة واحدة
        <input value={invite} readOnly dir="ltr" onFocus={(event) => event.currentTarget.select()} />
        <small>صالح لمدة ٧ أيام. بعد التسجيل، اعتمد ربط الحساب من قائمة العملاء.</small>
      </label>}
      {(error || write.error) && <p role="alert">{error || write.error}</p>}
      {message && <p role="status">{message}</p>}
      {write.pending && (
        <button
          disabled={write.busy}
          onClick={async () => {
            if (await write.run()) await finish();
          }}
        >
          التحقق من إنشاء الحساب
        </button>
      )}
    </div>
  );
}
