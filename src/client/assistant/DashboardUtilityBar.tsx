import { HeaderPreferences } from '../components/HeaderPreferences.tsx';
import type { Theme } from '../components/ThemeToggle.tsx';
import '../styles/header-preferences.css';
import { uiText } from '../i18n/language.ts';
import type { User } from '../api.ts';
import type { MainSection } from '../../shared/sections.ts';
import { NotificationCenter } from './NotificationCenter.tsx';
import { GlobalAccountSearch,type SearchAccountSelect } from './GlobalAccountSearch.tsx';
import { SyncStatus } from './SyncStatus.tsx';
import { Readability } from '../components/Readability.tsx';
import { Menu } from 'lucide-react';
import { SECTION_CONTRACTS } from '../../shared/sections.ts';
import { PersonalVaultLauncher } from '../sections/personal/PersonalVaultLauncher.tsx';
import '../styles/personal-vault-launcher.css';

export function DashboardUtilityBar({
  user,
  theme,
  onThemeToggle,
  onOpenSection,
  onOpenAccount,
  onOpenMenu,
  activeSection,
}: {
  user: User;
  theme: Theme;
  onThemeToggle: () => void;
  activeSection: MainSection;
  onOpenSection: (section: MainSection) => void;
  onOpenAccount: SearchAccountSelect;
  onOpenMenu: () => void;
}) {
  const isDebtSection = activeSection === 'customers' || activeSection === 'companies'
    || activeSection === 'libyan-deposits' || activeSection === 'egyptian-deposits';
  const isUtilityHeading = isDebtSection || activeSection === 'collections' || activeSection === 'masraweya';
  return (
    <div className="dashboard-utility-bar">
      <button
        type="button"
        className="mobile-app-menu"
        onClick={onOpenMenu}
        aria-label={uiText("فتح القائمة الرئيسية")}
        title={uiText("فتح القائمة الرئيسية")}
      >
        <Menu size={19} />
      </button>
      <div className="utility-search-group">
        <GlobalAccountSearch onSelect={onOpenAccount} desktopLabel={(activeSection === 'companies' || activeSection === 'treasury') ? uiText("البحث الموحد") : undefined} />
        <Readability toolbar />
        <PersonalVaultLauncher key={`${user.id}:${activeSection}`} user={user} />
      </div>
      <div className="dashboard-section-title" aria-label={uiText("القسم الحالي: {0}", [uiText(SECTION_CONTRACTS[activeSection].title)])}>
        <div className="dashboard-section-heading" role={isUtilityHeading ? 'heading' : undefined} aria-level={isUtilityHeading ? 1 : undefined}>{uiText(SECTION_CONTRACTS[activeSection].title)}</div>
      </div>
      <HeaderPreferences theme={theme} onThemeToggle={onThemeToggle} />
      <div className="dashboard-utility-actions">
        <SyncStatus detailed={activeSection === 'customers'} />
        <NotificationCenter user={user} onOpenSection={onOpenSection} />
      </div>
    </div>
  );
}
