import type { VodafoneRequest } from '../../shared/vodafone.ts';
import { RequestRegister } from './RequestRegister.tsx';
import { CustomerMobileHistory } from './CustomerMobileHistory.tsx';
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
  onEdit?: (item: VodafoneRequest) => void;
}) {
  return (
    <section className="vf-client-history">
      <div className="vf-history-desktop"><RequestRegister kind="transfer" items={visibleItems} loading={loading} onEdit={onEdit} /></div>
      <CustomerMobileHistory items={visibleItems} onEdit={onEdit} />
      {loading && <p role="status">جارٍ تحميل السجل…</p>}
      {!loading && visibleItems.length === 0 && <p>لا توجد عمليات في هذه الصفحة.</p>}
      {hasMore && (
        <button disabled={loadingMore} onClick={onMore}>
          {loadingMore ? 'جارٍ التحميل…' : 'عرض الأقدم'}
        </button>
      )}
    </section>
  );
}
