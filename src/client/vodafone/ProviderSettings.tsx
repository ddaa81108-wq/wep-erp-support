import { useEffect, useState, useCallback } from 'react';
import { request } from '../apiTransport.ts';
import { vfApi } from './api.ts';
export function ProviderSettings({ onSaved }: { onSaved: () => void }) {
  const [info, setInfo] = useState<{ baseUrl: string; configured: boolean; canManage: boolean } | null>(null);
  const [token, setToken] = useState(''),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const load = useCallback(
    () => request<NonNullable<typeof info>>('/api/vodafone/admin/ahrampay/settings').then(setInfo),
    [],
  );
  useEffect(() => {
    void load().catch(() => setMessage('تعذر قراءة إعدادات الربط.'));
  }, [load]);
  return (
    <section className="vf-panel" dir="rtl">
      <h2>ربط الأهرام Pay</h2>
      <p>
        رابط الإنتاج: <span dir="ltr">{info?.baseUrl}</span>
      </p>
      <p>{info?.configured ? 'المفتاح محفوظ. التوجيه يدوي لكل حوالة.' : 'لم يُحفظ مفتاح API بعد.'}</p>
      {info?.canManage && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            setBusy(true);
            setMessage('');
            try {
              await vfApi.write('admin/ahrampay/settings', { token });
              setToken('');
              await load();
              onSaved();
              setMessage('تم حفظ المفتاح مشفرًا. لم تُرسل أي حوالة.');
            } catch {
              setMessage('تعذر تأكيد حفظ المفتاح؛ راجع الاتصال، وأي عمليات غير محسومة قبل تغييره.');
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            مفتاح API
            <input
              type="password"
              autoComplete="new-password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              maxLength={4096}
              required
              dir="ltr"
            />
          </label>
          <p>
            يُحفظ مشفرًا على الخادم ولا يُعرض بعد الحفظ. الحفظ لا يختبر تحويلًا ولا يؤكد صلاحية المفتاح لدى
            المزوّد.
          </p>
          <button disabled={busy || !token.trim()}>{busy ? 'جارٍ الحفظ…' : 'حفظ مفتاح الربط'}</button>
        </form>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
