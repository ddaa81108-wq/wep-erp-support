import { Activity, ShieldCheck, DatabaseBackup, ArchiveRestore, Clock3, Layers3 } from 'lucide-react';
import type { ReactNode } from 'react';
import type { SystemStatus } from '../../shared/systemStatus.ts';
import { BUILD_INFO } from '../../shared/buildInfo.ts';
import { uiText } from '../i18n/language.ts';
import { statusDate } from './statusFormat.ts';
type Tone = 'good' | 'attention' | 'unknown' | 'danger';
function Tile({
  title,
  icon: Icon,
  tone,
  children,
}: {
  title: string;
  icon: typeof Activity;
  tone: Tone;
  children: ReactNode;
}) {
  return (
    <article className="system-status-card" data-tone={tone}>
      <div className="system-status-card-title">
        <Icon size={18} />
        <span>{title}</span>
        <i aria-hidden="true" />
      </div>
      <div className="system-status-card-body">{children}</div>
    </article>
  );
}
export function SystemStatusCards({ status, connected }: { status: SystemStatus; connected: boolean }) {
  const reconciliation = status.reconciliation;
  const matched = reconciliation?.status === 'matched' && !reconciliation.stale;
  const backupOk = status.backup.filePresent && !status.backup.lastError && !status.backup.stale;
  const restore = status.restore;
  const restoreFresh = Boolean(
    restore && Date.parse(status.checkedAt) - Date.parse(restore.checkedAt) < 35 * 86400000,
  );
  const restoreOk = restore?.status === 'verified' && restore.financialStatus === 'matched' && restoreFresh;
  const sameRelease = Boolean(
    BUILD_INFO.commit &&
    BUILD_INFO.commit === status.server.commit &&
    !BUILD_INFO.dirty &&
    !status.server.dirty,
  );
  const preview = !BUILD_INFO.commit || !status.server.commit || BUILD_INFO.dirty || status.server.dirty;
  return (
    <div className="system-status-grid">
      <Tile
        title={uiText('آخر مطابقة مالية')}
        icon={ShieldCheck}
        tone={
          matched
            ? 'good'
            : reconciliation?.status === 'mismatch' || reconciliation?.status === 'failed'
              ? 'danger'
              : reconciliation
                ? 'attention'
                : 'unknown'
        }
      >
        <strong>
          {matched
            ? uiText('لا فروقات مكتشفة')
            : reconciliation?.status === 'mismatch'
              ? uiText('توجد فروقات تحتاج مراجعة')
              : reconciliation
                ? uiText('تحتاج تحققًا أو مراجعة')
                : uiText('لم يُتحقق بعد')}
        </strong>
        <time>{statusDate(reconciliation?.checkedAt)}</time>
        {reconciliation && !matched && (
          <small>
            {uiText('اختلافات: {0} · ملاحظات: {1}', [reconciliation.issues, reconciliation.warnings])}
          </small>
        )}
      </Tile>
      <Tile
        title={uiText('آخر نسخة احتياطية')}
        icon={DatabaseBackup}
        tone={
          backupOk ? 'good' : status.backup.lastSuccess || status.backup.lastError ? 'attention' : 'unknown'
        }
      >
        <strong>
          {backupOk
            ? uiText('نسخة حديثة موجودة')
            : status.backup.lastSuccess || status.backup.lastError
              ? uiText('تحتاج تحققًا أو مراجعة')
              : uiText('لم يُتحقق بعد')}
        </strong>
        <time>{statusDate(status.backup.lastSuccess)}</time>
      </Tile>
      <Tile
        title={uiText('تجربة استعادة محلية')}
        icon={ArchiveRestore}
        tone={
          restoreOk ? 'good' : restore?.status === 'failed' ? 'danger' : restore ? 'attention' : 'unknown'
        }
      >
        <strong>
          {restore?.status === 'verified'
            ? uiText('سلامة الملف والاستعادة مؤكدة')
            : restore?.status === 'failed'
              ? uiText('فشل آخر فحص استعادة')
              : uiText('لم يُتحقق بعد')}
        </strong>
        <time>{statusDate(restore?.checkedAt)}</time>
        {restore && !restoreFresh && <small>{uiText('نتيجة قديمة؛ يلزم تحقق جديد.')}</small>}
        {restore?.status === 'verified' && restore.financialStatus !== 'matched' && (
          <small>{uiText('حسابات النسخة المستعادة تحتاج مراجعة.')}</small>
        )}
      </Tile>
      <Tile
        title={uiText('إصدار الموقع والخادم')}
        icon={Layers3}
        tone={sameRelease ? 'good' : preview ? 'unknown' : 'attention'}
      >
        <strong>
          {sameRelease
            ? uiText('متطابقان')
            : preview
              ? uiText('نسخة معاينة؛ المطابقة بعد النشر')
              : uiText('حدّث الصفحة لمطابقة الإصدار')}
        </strong>
        <div className="system-status-release" dir="ltr">
          <span>
            Web <code>{BUILD_INFO.commit?.slice(0, 12) ?? BUILD_INFO.version}</code>
          </span>
          <span>
            Server <code>{status.server.commit?.slice(0, 12) ?? status.server.version}</code>
          </span>
        </div>
      </Tile>
      <Tile title={uiText('آخر لقطة الخامسة صباحًا')} icon={Clock3} tone={status.fiveAm ? 'good' : 'unknown'}>
        <strong>{status.fiveAm?.businessDate ?? '—'}</strong>
        <time>{statusDate(status.fiveAm?.scheduledAt)}</time>
      </Tile>
      <Tile title={uiText('قناة المزامنة الحالية')} icon={Activity} tone={connected ? 'good' : 'attention'}>
        <strong>{connected ? uiText('متصل') : uiText('غير متصلة الآن')}</strong>
        <small>{uiText('حالة هذا التبويب عند تحديث اللوحة')}</small>
      </Tile>
    </div>
  );
}
