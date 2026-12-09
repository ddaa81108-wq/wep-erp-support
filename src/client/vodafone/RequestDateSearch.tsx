import { useState } from 'react';
import type { VodafoneRequest } from '../../shared/vodafone.ts';
import { vfApi } from './api.ts';
import { RequestRegister } from './RequestRegister.tsx';
import { CustomerHistory } from './CustomerHistory.tsx';

type Period = 'day' | 'week' | 'month' | 'range';
function localDate(date: Date) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Tripoli', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}
function bounds(period: Period, from: string, to: string) {
  if (period === 'range') return { from, to };
  const now = new Date();
  const today = localDate(now);
  if (period === 'day') return { from: today, to: today };
  if (period === 'week') return { from: localDate(new Date(now.getTime() - 6 * 86400_000)), to: today };
  return { from: today.slice(0, 7) + '-01', to: today };
}

export function RequestDateSearch({ admin }: { admin: boolean }) {
  const [period, setPeriod] = useState<Period>('day');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [applied, setApplied] = useState<{ from: string; to: string } | null>(null);
  const [items, setItems] = useState<VodafoneRequest[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const kind = 'transfer' as const;
  async function search(nextCursor?: string) {
    const range = nextCursor ? applied : bounds(period, from, to);
    if (!range?.from || !range.to || range.from > range.to) { setError('اختر مدة صحيحة.'); return; }
    setBusy(true);
    setError('');
    try {
      const page = await vfApi.list(nextCursor, kind, range.from, range.to);
      setApplied(range);
      setItems((old) => nextCursor ? [...old, ...page.items.filter((item) => !old.some((prior) => prior.id === item.id))] : page.items);
      setCursor(page.nextCursor);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر البحث.');
    } finally { setBusy(false); }
  }
  return <section className="vf-date-search" aria-label="بحث العمليات بالتاريخ">
    <header><h2>البحث في العمليات</h2><small>حسب توقيت ليبيا · نتائج حسابك فقط</small></header>
    <div className="vf-date-presets" role="group" aria-label="المدة">
      {([['day','اليوم'],['week','آخر 7 أيام'],['month','الشهر'],['range','من وإلى']] as const).map(([value,label]) =>
        <button key={value} type="button" aria-pressed={period === value} onClick={() => setPeriod(value)}>{label}</button>)}
    </div>
    {period === 'range' && <div className="vf-date-range">
      <label>من <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
      <label>إلى <input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
    </div>}
    <button type="button" className="vf-primary vf-search-submit" disabled={busy} onClick={() => void search()}>{busy ? 'جارٍ البحث…' : 'عرض النتائج'}</button>
    {error && <p role="alert">{error}</p>}
    {applied && <><p className="vf-search-range">من {applied.from} إلى {applied.to} · {items.length} عملية معروضة</p>
      {admin ? <RequestRegister items={items} kind={kind} readOnlyAdmin /> : <CustomerHistory visibleItems={items} loading={busy && !cursor} hasMore={!!cursor} loadingMore={busy} onMore={() => void search(cursor ?? undefined)} />}
      {admin && cursor && <button disabled={busy} onClick={() => void search(cursor)}>عرض الأقدم</button>}
    </>}
  </section>;
}
