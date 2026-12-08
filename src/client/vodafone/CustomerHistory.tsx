import type { VodafoneRequest } from '../../shared/vodafone.ts';
import { RequestRegister } from './RequestRegister.tsx';
export function CustomerHistory({
  visibleItems,
  loading,
  hasMore,
  loadingMore,
  onMore,
  onEdit,
}: {
  visibleItems: VodafoneRequest[];
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onMore: () => void;
  onEdit: (item: VodafoneRequest) => void;
}) {
  return (
    <section className="vf-client-history">
      <RequestRegister kind="transfer" items={visibleItems} loading={loading} onEdit={onEdit} />
      {hasMore && (
        <button disabled={loadingMore} onClick={onMore}>
          {loadingMore ? 'جارٍ التحميل…' : 'عرض الأقدم'}
        </button>
      )}
    </section>
  );
}
