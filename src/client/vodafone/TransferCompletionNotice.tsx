import { useState } from 'react';
import type { VodafoneRequest } from '../../shared/vodafone.ts';
import { ReceiptView } from './ReceiptView.tsx';

export function TransferCompletionNotice({ userId, items }: { userId: string; items: VodafoneRequest[] }) {
  const storageKey = 'vf-completion-seen:' + userId;
  const [seen, setSeen] = useState<string[]>(() => {
    try {
      const stored: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]');
      return Array.isArray(stored) ? stored.filter((value): value is string => typeof value === 'string') : [];
    } catch {
      return [];
    }
  });
  const [receipt, setReceipt] = useState<VodafoneRequest | null>(null);
  const current = items.reduce<VodafoneRequest | null>((latest, item) =>
    item.kind === 'transfer' && item.status === 'completed' && !seen.includes(item.id) &&
    (!latest || item.updatedAt > latest.updatedAt) ? item : latest, null);

  function acknowledge(id: string) {
    const next = [...seen, id].slice(-200);
    setSeen(next);
    try { sessionStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Keep the in-memory list. */ }
  }

  return <>
    {current && <aside className="vf-panel vf-completion-notice" aria-label="إشعار الحوالة">
      <strong role="status">تم إتمام الحوالة</strong>
      <button type="button" onClick={() => { setReceipt(current); acknowledge(current.id); }}>
        اطّلع على الوصل
      </button>
      <button type="button" aria-label="إخفاء إشعار الحوالة" onClick={() => acknowledge(current.id)}>×</button>
    </aside>}
    {receipt && <ReceiptView item={receipt} onClose={() => setReceipt(null)} />}
  </>;
}
