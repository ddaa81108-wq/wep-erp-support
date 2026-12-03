import { useEffect } from 'react';
import type { CustomerFilter } from '../../api.ts';
import { displayLocale, uiText } from '../../i18n/language.ts';
import type { DebtSection } from './sectionConfig.ts';
import { usesUnifiedAccountFilters } from '../../dashboard/accountAppearance.ts';

const count = new Intl.NumberFormat(displayLocale, { maximumFractionDigits: 0 });

/** Presentation-specific filters; the original appearances retain their own options. */
export function CockpitAccountFilters({ section, filter, activeCards, pendingReviewCount, onChange }: {
  section: DebtSection;
  filter: CustomerFilter;
  activeCards: number;
  pendingReviewCount: number;
  onChange: (filter: CustomerFilter) => void;
}) {
  useEffect(() => {
    const sync = () => {
      const cockpit = usesUnifiedAccountFilters(document.documentElement.dataset.royalShell, section);
      if (cockpit && filter !== 'all' && filter !== 'pending-review') onChange('all');
      else if (!cockpit && filter === 'all') onChange('smart');
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-royal-shell'] });
    return () => observer.disconnect();
  }, [filter, onChange, section]);

  return <div className="cockpit-account-filters" role="tablist" aria-label={uiText('فلترة الكروت')}>
    <button type="button" role="tab" aria-selected={filter === 'all'} onClick={() => onChange('all')}>
      <span>{uiText('الكروت النشطة')}</span><b>{count.format(activeCards)}</b>
    </button>
    <button type="button" role="tab" aria-selected={filter === 'pending-review'} onClick={() => onChange('pending-review')}>
      <span>{uiText('صفر ينتظر المراجعة')}</span><b>{count.format(pendingReviewCount)}</b>
    </button>
  </div>;
}
