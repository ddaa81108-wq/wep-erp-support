import { useEffect, useState } from 'react';
import type { CompletionNotice } from './api.ts';
import { ReceiptView } from './ReceiptView.tsx';

export function TransferCompletionNotice({ userId, items }: { userId: string; items: CompletionNotice[] }) {
  const storageKey = 'vf-completion-seen:' + userId;
  const [seen, setSeen] = useState<string[]>(() => readSeen(storageKey));
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === storageKey) setSeen(readSeen(storageKey));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [storageKey]);
  const [receipt, setReceipt] = useState<CompletionNotice | null>(null);
  const current = items.reduce<CompletionNotice | null>((latest, item) =>
    item.kind === 'transfer' && item.status === 'completed' && !seen.includes(item.id) &&
    (!latest || item.updatedAt > latest.updatedAt) ? item : latest, null);

  function acknowledge(id: string) {
    const next = [...new Set([...seen, ...readSeen(storageKey), id])].slice(-200);
    setSeen(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Keep the in-memory list. */ }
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

function readSeen(key: string): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? sessionStorage.getItem(key) ?? '[]');
    return Array.isArray(stored) ? stored.filter((value): value is string => typeof value === 'string') : [];
  } catch {
    return [];
  }
}
