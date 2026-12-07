import type { VodafoneRequest } from '../../shared/vodafone.ts';
import { RequestRegister } from './RequestRegister.tsx';
export function CustomerHistory({
  kind,
  onKind,
  visibleItems,
  loading,
  hasMore,
  loadingMore,
  onMore,
  onEdit,
}: {
  kind: 'transfer' | 'payment';
  onKind: (kind: 'transfer' | 'payment') => void;
  visibleItems: VodafoneRequest[];
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onMore: () => void;
  onEdit: (item: VodafoneRequest) => void;
}) {
  return (
    <section className="vf-client-history">
      <div className="vf-tabs">
        <button aria-pressed={kind === 'transfer'} onClick={() => onKind('transfer')}>
          حوالات فودافون
        </button>
        <button aria-pressed={kind === 'payment'} onClick={() => onKind('payment')}>
          الإيداعات
        </button>
      </div>
      <RequestRegister kind={kind} items={visibleItems} loading={loading} onEdit={onEdit} />
      {hasMore && (
        <button disabled={loadingMore} onClick={onMore}>
          {loadingMore ? 'جارٍ التحميل…' : 'عرض الأقدم'}
        </button>
      )}
    </section>
  );
}
