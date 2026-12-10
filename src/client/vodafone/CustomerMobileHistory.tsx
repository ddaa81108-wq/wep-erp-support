import { useState } from 'react';
import type { VodafoneRequest } from '../../shared/vodafone.ts';
import { vfMoney, vfStatus } from './api.ts';
import { ReceiptView } from './ReceiptView.tsx';
import { TransferProgress } from './TransferProgress.tsx';

export function CustomerMobileHistory({ items, onEdit }: { items: VodafoneRequest[]; onEdit?: (item: VodafoneRequest) => void }) {
  const [tracking, setTracking] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<VodafoneRequest | null>(null);
  return <div className="vf-mobile-history">
    {items.map((item) => <article className="vf-mobile-history-card" data-status={item.status} key={item.id}>
      <header><span className="vf-state">{vfStatus[item.status]}</span><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString('ar-LY', { timeZone: 'Africa/Tripoli' })}</time></header>
      <div className="vf-mobile-history-main"><b dir="ltr">{item.phone}</b><strong dir="ltr">{vfMoney(item.egpUnits)} <small>ج.م</small></strong></div>
      <dl><div><dt>القيمة د.ل</dt><dd dir="ltr">{vfMoney(item.lydUnits)}</dd></div><div><dt>السعر</dt><dd dir="ltr">{item.rateMicros ? item.rateMicros / 1e6 : '—'}</dd></div></dl>
      {(item.note || item.reason) && <p>{item.reason || item.note}</p>}
      <footer>
        <button type="button" aria-expanded={tracking === item.id} onClick={() => setTracking(tracking === item.id ? null : item.id)}>متابعة العملية</button>
        {item.canEdit && onEdit && <button type="button" onClick={() => onEdit(item)}>تعديل</button>}
        {['completed', 'cancelled'].includes(item.status) && <button type="button" aria-label="الوصل / مشاركة" onClick={() => setReceipt(item)}>الوصل</button>}
      </footer>
      {tracking === item.id && <TransferProgress item={item} />}
    </article>)}
    {receipt && <ReceiptView item={receipt} onClose={() => setReceipt(null)} />}
  </div>;
}
