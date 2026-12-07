import { useCallback, useEffect, useRef, useState } from 'react';
import type { VodafoneRequest } from '../../shared/vodafone.ts';
import { vfMoney, vfStatus } from './api.ts';
import { TransferProgress } from './TransferProgress.tsx';
const final = (item: VodafoneRequest) => ['completed', 'cancelled', 'rejected'].includes(item.status);
const identity = (item: VodafoneRequest) => `${item.id}:${item.version}`;
function LatestItem({
  item,
  onSeen,
  onEdit,
  frozen,
}: {
  item: VodafoneRequest;
  onSeen: (key: string) => void;
  onEdit: (item: VodafoneRequest) => void;
  frozen: boolean;
}) {
  const element = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!final(item) || !element.current) return;
    let timer: ReturnType<typeof setTimeout> | undefined,
      visible = false;
    const update = () => {
      clearTimeout(timer);
      if (visible && document.visibilityState === 'visible')
        timer = setTimeout(() => onSeen(identity(item)), 20_000);
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        visible = entry.intersectionRatio >= 0.6;
        update();
      },
      { threshold: 0.6 },
    );
    observer.observe(element.current);
    document.addEventListener('visibilitychange', update);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [item, onSeen]);
  return (
    <section className="vf-panel" ref={element}>
      <div className="vf-latest-money">
        <b dir="ltr">{item.kind === 'transfer' ? item.phone : 'إيداع نقدي'}</b>
        <strong>
          {vfMoney(item.kind === 'transfer' ? item.egpUnits : item.lydUnits)}{' '}
          <small>{item.kind === 'transfer' ? 'ج.م' : 'د.ل'}</small>
        </strong>
      </div>
      <details className="vf-latest-progress">
        <summary>{vfStatus[item.status]} · متابعة</summary>
        <TransferProgress item={item} />
      </details>
      {item.canEdit && (
        <button disabled={frozen} onClick={() => onEdit(item)}>
          تعديل الحوالة
        </button>
      )}
    </section>
  );
}
export function LatestRequests({
  items,
  userId,
  frozen,
  onEdit,
  onHistory,
  loading,
}: {
  items: VodafoneRequest[];
  userId: string;
  frozen: boolean;
  onEdit: (item: VodafoneRequest) => void;
  onHistory: () => void;
  loading: boolean;
}) {
  const storageKey = 'vf-seen-results:' + userId;
  const [seen, setSeen] = useState<string[]>(() => {
    try {
      const stored: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]');
      return Array.isArray(stored)
        ? stored.filter((s): s is string => typeof s === 'string').slice(-200)
        : [];
    } catch {
      return [];
    }
  });
  const dismiss = useCallback(
    (key: string) => {
      setSeen((old) => {
        const next = [...old.filter((value) => value !== key), key].slice(-200);
        try {
          sessionStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          /* Session-only fallback. */
        }
        return next;
      });
    },
    [storageKey],
  );
  const visible = items.filter((item) => !final(item) || !seen.includes(identity(item))).slice(0, 3);
  return (
    <aside className="vf-latest">
      <div className="vf-latest-title">
        <h2>متابعة آخر العمليات</h2>
        <button disabled={frozen} onClick={onHistory}>
          كل السجل
        </button>
      </div>
      <div className="vf-latest-list">
        {visible.map((item) => (
          <LatestItem key={identity(item)} item={item} onSeen={dismiss} onEdit={onEdit} frozen={frozen} />
        ))}
      </div>
      {!visible.length && (
        <p>
          {loading
            ? 'جارٍ تحميل العمليات…'
            : items.length
              ? 'العمليات السابقة محفوظة في السجل.'
              : 'ستظهر متابعة طلبك هنا بعد الإرسال.'}
        </p>
      )}
    </aside>
  );
}
