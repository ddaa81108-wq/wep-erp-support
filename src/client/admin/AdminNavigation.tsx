import { uiText } from '../i18n/language.ts';
import { preloadSection } from '../dashboard/sectionLoaders.ts';
import { useCockpitAppearance } from '../components/useCockpitAppearance.ts';
import { navigationSectionLabel } from '../dashboard/navigationSectionLabel.ts';
import {
  Building2,
  Calculator,
  ClipboardCheck,
  Settings,
  ShoppingCart,
  Users,
  WalletCards,
  FileText,
} from 'lucide-react';
import type { MainSection } from '../sections/debts/sectionConfig.ts';

type Props = { active: MainSection; open: (section: MainSection) => void; isOwner?: boolean };

export function AdminNavigation({ active, open, isOwner }: Props) {
  const cockpit = useCockpitAppearance();
  return (
    <nav>
      <button className={active==='vodafone'?'active':''} onPointerEnter={() => preloadSection('vodafone')} onFocus={() => preloadSection('vodafone')} onPointerDown={() => preloadSection('vodafone')} onClick={()=>open('vodafone')} title="استلامات تحويلات فودافون كاش" aria-label="استلامات تحويلات فودافون كاش"><WalletCards size={20}/><span className="navigation-section-label">تحويلات فودافون</span></button>
      <button className={active === 'customers' ? 'active' : ''} onPointerEnter={() => preloadSection('customers')} onFocus={() => preloadSection('customers')} onPointerDown={() => preloadSection('customers')} title={uiText("قسم ديون العملاء")} aria-label={uiText("قسم ديون العملاء")} onClick={() => open('customers')}>
        <Users size={20} />
        <span className="navigation-section-label">{navigationSectionLabel('customers', uiText("قسم ديون العملاء"), cockpit)}</span></button>
      <button className={active === 'collections' ? 'active' : ''} onPointerEnter={() => preloadSection('collections')} onFocus={() => preloadSection('collections')} onPointerDown={() => preloadSection('collections')} title={uiText("قسم استلامات الديون")} aria-label={uiText("قسم استلامات الديون")} onClick={() => open('collections')}>
        <ClipboardCheck size={20} />
        <span className="navigation-section-label">{navigationSectionLabel('collections', uiText("قسم استلامات الديون"), cockpit)}</span></button>
      <button className={active === 'companies' ? 'active' : ''} onPointerEnter={() => preloadSection('companies')} onFocus={() => preloadSection('companies')} onPointerDown={() => preloadSection('companies')} title={uiText("قسم ديون الشركات")} aria-label={uiText("قسم ديون الشركات")} onClick={() => open('companies')}>
        <Building2 size={20} />
        <span className="navigation-section-label">{navigationSectionLabel('companies', uiText("قسم ديون الشركات"), cockpit)}</span></button>
      <button
        className={active === 'libyan-deposits' ? 'active' : ''}
        onPointerEnter={() => preloadSection('libyan-deposits')} onFocus={() => preloadSection('libyan-deposits')} onPointerDown={() => preloadSection('libyan-deposits')} title={uiText("أمانات ليبية")} aria-label={uiText("أمانات ليبية")} onClick={() => open('libyan-deposits')}
      >
        <WalletCards size={20} />
        <span className="navigation-section-label">{navigationSectionLabel('libyan-deposits', uiText("أمانات ليبية"), cockpit)}</span></button>
      <button
        className={active === 'egyptian-deposits' ? 'active' : ''}
        onPointerEnter={() => preloadSection('egyptian-deposits')} onFocus={() => preloadSection('egyptian-deposits')} onPointerDown={() => preloadSection('egyptian-deposits')} title={uiText("أمانات مصرية")} aria-label={uiText("أمانات مصرية")} onClick={() => open('egyptian-deposits')}
      >
        <WalletCards size={20} />
        <span className="navigation-section-label">{navigationSectionLabel('egyptian-deposits', uiText("أمانات مصرية"), cockpit)}</span></button>
      <button className={active === 'masraweya' ? 'active' : ''} onPointerEnter={() => preloadSection('masraweya')} onFocus={() => preloadSection('masraweya')} onPointerDown={() => preloadSection('masraweya')} title={uiText("صفحة المصراوية")} aria-label={uiText("صفحة المصراوية")} onClick={() => open('masraweya')}>
        <Calculator size={20} />
        <span className="navigation-section-label">{navigationSectionLabel('masraweya', uiText("صفحة المصراوية"), cockpit)}</span></button>
      <button className={active === 'purchases' ? 'active' : ''} onPointerEnter={() => preloadSection('purchases')} onFocus={() => preloadSection('purchases')} onPointerDown={() => preloadSection('purchases')} title={uiText("قسم المشتريات")} aria-label={uiText("قسم المشتريات")} onClick={() => open('purchases')}>
        <ShoppingCart size={20} />
        <span className="navigation-section-label">{navigationSectionLabel('purchases', uiText("قسم المشتريات"), cockpit)}</span></button>
      <button className={active === 'treasury' ? 'active' : ''} onPointerEnter={() => preloadSection('treasury')} onFocus={() => preloadSection('treasury')} onPointerDown={() => preloadSection('treasury')} title={uiText("الخزينة")} aria-label={uiText("الخزينة")} onClick={() => open('treasury')}>
        <WalletCards size={20} />
        <span className="navigation-section-label">{navigationSectionLabel('treasury', uiText("الخزينة"), cockpit)}</span></button>
      <button className={active === 'reports' ? 'active' : ''} onPointerEnter={() => preloadSection('reports')} onFocus={() => preloadSection('reports')} onPointerDown={() => preloadSection('reports')} title={uiText("التقارير الذكية")} aria-label={uiText("التقارير الذكية")} onClick={() => open('reports')}>
        <FileText size={20} />
        <span className="navigation-section-label">{navigationSectionLabel('reports', uiText("التقارير الذكية"), cockpit)}</span></button>
      {isOwner && <button className={active === 'personal' ? 'active' : ''} onClick={() => open('personal')} title={uiText('المصاريف الشخصية')} aria-label={uiText('المصاريف الشخصية')}>
        <FileText size={20} /><span className="navigation-section-label">{uiText('المصاريف الشخصية')}</span>
      </button>}
      <button className={active === 'settings' ? 'active' : ''} onPointerEnter={() => preloadSection('settings')} onFocus={() => preloadSection('settings')} onPointerDown={() => preloadSection('settings')} title={uiText("الإعدادات")} aria-label={uiText("الإعدادات")} onClick={() => open('settings')}>
        <Settings size={20} />
        <span className="navigation-section-label">{navigationSectionLabel('settings', uiText("الإعدادات"), cockpit)}</span></button>
    </nav>
  );
}
