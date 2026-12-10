import { useCallback, useEffect, useRef, useState } from 'react';
import type { StatementPage } from '../../shared/vodafoneStatement.ts';
import { useRealtimeRefresh } from '../realtime/useRealtimeRefresh.ts';
import { vfApi, vfMoney, type Account } from './api.ts';
import './account-statement.css';

/** The same read-only view serves staff and customers; authorization is server-side. */
export function AccountStatement({ accounts }: { accounts?: Account[] }) {
  const [customerId, setCustomerId] = useState('');
  const [data, setData] = useState<StatementPage | null>(null);
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  const sequence = useRef(0);
  const pageCount = useRef(1);
  const refresh = useCallback(async () => {
    const id = ++sequence.current;
    try {
      let page = await vfApi.statement(customerId || undefined);
      for (let loaded = 1; loaded < pageCount.current && page.nextCursor; loaded++) {
        if (id !== sequence.current) return;
        const next = await vfApi.statement(customerId || undefined, page.nextCursor);
        const existing = new Set(page.items.map((item) => item.id));
        page = {
          ...page,
          nextCursor: next.nextCursor,
          items: [...page.items, ...next.items.filter((item) => !existing.has(item.id))],
        };
      }
      if (id !== sequence.current) return;
      setData(page);
      setError('');
    } catch (e) {
      if (id === sequence.current) setError(e instanceof Error ? e.message : 'تعذر تحديث السجل.');
    }
  }, [customerId]);
  const invalidate = useCallback(() => {
    sequence.current++;
  }, []);
  useEffect(() => {
    pageCount.current = 1;
    setData(null);
    void refresh();
    return invalidate;
  }, [refresh, invalidate]);
  useRealtimeRefresh({
    topics: [
      'vodafone.changed',
      'customer.ledger.changed',
      'customer.updated',
      'customer.changed',
      'customer.cycle.changed',
    ],
    cursorKey: 'vf-statement:' + (accounts ? 'admin:' : 'customer:') + customerId,
    onChange: refresh,
  });
  async function loadMore() {
    if (!data?.nextCursor || more) return;
    pageCount.current++;
    setMore(true);
    try {
      await refresh();
    } finally {
      setMore(false);
    }
  }
  return (
    <section className="vf-panel vf-account-statement" aria-label="كشف الحساب">
      <header>
        <div>
          <h2>{accounts ? 'سجل حسابات عملاء فودافون' : 'كشف حسابك بالدينار الليبي'}</h2>
          <small>سجل المعاملات بالدينار الليبي؛ الأحدث أولًا.</small>
        </div>
        {accounts && (
          <label>
            العميل
            <select
              aria-label="عميل كشف الحساب"
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
            >
              <option value="">كل العملاء المرتبطين</option>
              {customerId && !accounts.some((account) => account.customerId === customerId) && (
                <option value={customerId}>{data?.items[0]?.customerName ?? 'العميل المحدد'}</option>
              )}
              {accounts.map((account) => (
                <option key={account.id} value={account.customerId}>
                  {account.customerName}
                </option>
              ))}
            </select>
          </label>
        )}
        {data?.balanceUnits !== null && data?.balanceUnits !== undefined && (
          <strong className="vf-statement-balance">
            الرصيد الحالي: <b dir="ltr">{vfMoney(Math.abs(data.balanceUnits))}</b> د.ل ·{' '}
            {data.balanceUnits > 0
              ? accounts
                ? 'دين على العميل'
                : 'دين عليك'
              : data.balanceUnits < 0
                ? accounts
                  ? 'أمانة للعميل'
                  : 'أمانة لك'
                : 'صفر'}
          </strong>
        )}
      </header>
      {error && (
        <p role="alert">
          {error} <button onClick={() => void refresh()}>إعادة المحاولة</button>
        </p>
      )}
      <div className="vf-statement-scroll">
        <table>
          <thead>
            <tr>
              {[
                ...(accounts ? ['العميل'] : []),
                'التاريخ والوقت',
                'المعاملة',
                'القيمة د.ل',
                'البيان',
                'بواسطة',
                'المرجع',
                ...(accounts && !customerId ? [] : ['الرصيد بعدها د.ل']),
              ].map((label) => (
                <th key={label}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data?.items.map((item) => (
              <tr key={item.id} data-status={item.status} data-type={item.type}>
                {accounts && (
                  <td>
                    <button
                      className="vf-statement-customer"
                      onClick={() => {
                        if (customerId !== item.customerId) {
                          setData(null);
                          setCustomerId(item.customerId);
                        }
                      }}
                    >
                      {item.customerName}
                    </button>
                  </td>
                )}
                <td>
                  <time dateTime={item.date}>
                    {new Date(item.date).toLocaleString('ar-LY', { timeZone: 'Africa/Tripoli' })}
                  </time>
                </td>
                <td>
                  {item.type === 'debt' ? 'دين' : 'تسديد'}
                  {item.status !== 'posted' && <small> · ملغاة</small>}
                </td>
                <td className="vf-statement-number" dir="ltr">
                  {vfMoney(item.amountUnits)}
                </td>
                <td>{item.description || '—'}</td>
                <td>{item.actorName}</td>
                <td>
                  <code>{item.reference}</code>
                </td>
                {(!accounts || customerId) && (
                  <td className="vf-statement-number" dir="ltr">
                    {vfMoney(item.balanceUnits)}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!data && !error && <p role="status">جارٍ تحميل كشف الحساب…</p>}
      {data && !data.items.length && <p>لا توجد معاملات مسجلة.</p>}
      {data?.nextCursor && (
        <button disabled={more} onClick={() => void loadMore()}>
          {more ? 'جارٍ التحميل…' : 'عرض الأقدم'}
        </button>
      )}
    </section>
  );
}
