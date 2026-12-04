import { Activity, ArrowRight } from 'lucide-react';
import { uiText } from '../i18n/language.ts';
import SystemStatusPanel from './SystemStatusPanel.tsx';
export default function SystemStatusPage({ onBack }: { onBack: () => void }) {
  return (
    <section className="settings-section system-status-page">
      <header className="system-status-page-header">
        <div className="system-status-page-title">
          <span className="system-status-mark">
            <Activity size={25} />
          </span>
          <div>
            <h1>{uiText('حالة المنظومة')}</h1>
            <p>{uiText('متابعة التشغيل والحماية في مكان واحد')}</p>
          </div>
        </div>
        <button type="button" className="secondary compact" onClick={onBack}>
          <ArrowRight size={16} />
          {uiText('العودة إلى الإعدادات')}
        </button>
      </header>
      <SystemStatusPanel />
    </section>
  );
}
