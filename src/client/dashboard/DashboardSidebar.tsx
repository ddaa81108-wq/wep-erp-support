import { uiText } from '../i18n/language.ts';
import { Building2, UserRound, LogOut, PanelRightClose, PanelRightOpen, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, type User } from '../api.ts';
import { AdminNavigation } from '../admin/AdminNavigation.tsx';
import { EmployeeNavigation } from '../employee/EmployeeNavigation.tsx';
import type { MainSection } from '../sections/debts/sectionConfig.ts';
import { useSidebarPalette } from './useSidebarPalette.ts';
import { BUILD_INFO } from '../../shared/buildInfo.ts';

type Props = {
  user: User;
  activeSection: MainSection;
  menuOpen: boolean;
  hidden: boolean;
  onOpenSection: (section: MainSection) => void;
  onHide: () => void;
  onReveal: () => void;
  onCloseMenu: () => void;
  onLogout: () => void;
};

export function DashboardSidebar({
  user,
  activeSection,
  menuOpen,
  hidden,
  onOpenSection,
  onHide,
  onReveal,
  onCloseMenu,
  onLogout,
}: Props) {
  const palette = useSidebarPalette();
  const [systemName, setSystemName] = useState('VIB Abdo Company');
  useEffect(() => {
    let active = true;
    const refresh = () => {
      void api.organizationBranding().then(result => {
        if (active) setSystemName(['عبده ERP', 'عبده ERP المحلي', 'Abdo ERP Local'].includes(result.systemName.trim()) ? 'VIB Abdo Company' : result.systemName);
      }).catch(() => { /* Keep the last known name during a connection failure. */ });
    };
    refresh();
    window.addEventListener('abdo:organization-settings-changed', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('abdo:organization-settings-changed', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [user.id]);
  const open = (section: MainSection) => {
    onOpenSection(section);
    onCloseMenu();
  };

  return <>
    <aside data-palette={activeSection === 'collections' || activeSection === 'masraweya' || activeSection === 'treasury' || activeSection === 'reports' || activeSection === 'settings' ? 'gold' : activeSection === 'libyan-deposits' ? 'gold' : activeSection === 'egyptian-deposits' ? 'gold' : activeSection === 'companies' ? 'gold' : activeSection === 'customers' || activeSection === 'purchases' ? 'gold' : palette} data-appearance={activeSection === 'collections' || activeSection === 'masraweya' || activeSection === 'treasury' || activeSection === 'reports' || activeSection === 'settings' ? 'customer-gold-two' : activeSection === 'libyan-deposits' ? 'customer-gold-two' : activeSection === 'customers' ? 'customer-gold-two' : activeSection === 'purchases' ? 'customer-gold-two' : activeSection === 'companies' ? 'customer-gold-two' : activeSection === 'egyptian-deposits' ? 'customer-gold-two' : undefined} className={`sidebar ${menuOpen ? 'open' : ''} ${hidden ? 'hidden' : ''}`}>
      <div className="sidebar-identity">
        <span className="brand-mark" title={`${systemName} — ${user.displayName}`} aria-hidden="true">
          VIB
        </span>
        <div className="identity-app"><Building2 aria-hidden="true" size={19} /><strong title={systemName}>{systemName}</strong><small>{uiText("محلي")}</small></div>
        <div className="identity-user"><span className="identity-avatar" aria-hidden="true"><UserRound size={22} /></span><div className="identity-user-copy"><strong title={user.displayName}>{user.displayName}</strong><small title={uiText('إصدار الواجهة')}>{user.role === 'admin' ? uiText("مدير النظام") : user.username} · {BUILD_INFO.commit?.slice(0,7) ?? BUILD_INFO.version}</small></div></div>
        <button className="sidebar-hide-button" onClick={onHide} aria-label={uiText("إخفاء الشريط الجانبي")} title={uiText("إخفاء الشريط الجانبي")}><PanelRightClose size={17} /></button>
        <button className="sidebar-mobile-close" onClick={onCloseMenu} aria-label={uiText("إغلاق القائمة الرئيسية")} title={uiText("إغلاق القائمة الرئيسية")}><X size={18} /></button>
      </div>
      {user.role === 'admin'
        ? <AdminNavigation active={activeSection} open={open} isOwner={user.isOwner === true} />
        : <EmployeeNavigation user={user} active={activeSection} open={open} />}
      <div className="sidebar-controls">
        <button className="logout-button" title={uiText('تسجيل الخروج')} onClick={onLogout}><LogOut size={17} /><span>{uiText("تسجيل الخروج")}</span></button>
      </div>
    </aside>
    {hidden && <button className="sidebar-reveal" onClick={onReveal} aria-label={uiText("إظهار الشريط الجانبي")} title={uiText("إظهار الشريط الجانبي")}><PanelRightOpen size={18} /><span>{uiText("إظهار القائمة")}</span></button>}
    {menuOpen && <button className="drawer-shade" onClick={onCloseMenu} aria-label={uiText("إغلاق القائمة")} />}
  </>;
}




