import { useEffect, useRef, useState } from 'react';
import { RefreshCw, LockKeyhole, Info, MonitorSmartphone } from 'lucide-react';
import { request } from '../apiTransport.ts';
import type { SystemStatus } from '../../shared/systemStatus.ts';
import { uiText } from '../i18n/language.ts';
import { clientMeasurements } from './clientMeasurements.ts';
import { realtimeDiagnostics } from '../realtime/sharedTransport.ts';
import { statusDate } from './statusFormat.ts';
import { SystemStatusCards } from './SystemStatusCards.tsx';
import './system-status.css';

export default function SystemStatusPanel() {
  const [status, setStatus] = useState<SystemStatus | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [measurements, setMeasurements] = useState(() => ({
    ...clientMeasurements(),
    live: realtimeDiagnostics(),
  }));
  const controller = useRef<AbortController | null>(null);
  const load = async () => {
    controller.current?.abort();
    const run = new AbortController();
    controller.current = run;
    setBusy(true);
    setError('');
    try {
      const result = await request<SystemStatus>('/api/operations/system-status', { signal: run.signal });
      if (!run.signal.aborted) {
        setStatus(result);
        setMeasurements({ ...clientMeasurements(), live: realtimeDiagnostics() });
      }
    } catch {
      if (!run.signal.aborted)
        setError(uiText('تعذر تحديث الحالة؛ البيانات السابقة ليست تأكيدًا لحالة الآن.'));
    } finally {
      if (!run.signal.aborted) setBusy(false);
    }
  };
  useEffect(() => {
    void load();
    return () => controller.current?.abort();
  }, []);
  const ms = (value: number | null) => (value === null ? '—' : uiText('{0} مللي ثانية', [value]));
  return (
    <div className="system-status-panel">
      <div className="system-status-heading">
        <span className="system-status-private">
          <LockKeyhole size={14} />
          {uiText('للمالك فقط · فحوص قراءة دون تغيير الأرصدة')}
        </span>
        <div>
          {status && <small>{uiText('آخر تحديث: {0}', [statusDate(status.checkedAt)])}</small>}
          <button type="button" disabled={busy} onClick={() => void load()}>
            <RefreshCw size={15} />
            {uiText('تحديث')}
          </button>
        </div>
      </div>
      {error && (
        <p role="alert" className="system-status-error">
          {error}
        </p>
      )}
      {busy && !status && <p role="status">{uiText('جارٍ التحقق…')}</p>}
      {status && (
        <>
          <SystemStatusCards status={status} connected={measurements.live.connected} />
          <section className="system-status-timing">
            <div className="system-status-section-title">
              <h2>{uiText('قياس الاستجابة · آخر ساعة')}</h2>
              <small>
                {uiText('عينات الخادم: {0} · أخطاء خادم: {1}', [
                  status.requests.count,
                  status.requests.failed,
                ])}
              </small>
            </div>
            <div className="system-status-metrics">
              <div>
                <span>{uiText('مدة طلب هذا الجهاز')}</span>
                <strong>{ms(measurements.roundTripP95)}</strong>
              </div>
              <div>
                <span>{uiText('مدة الخادم')}</span>
                <strong>{ms(measurements.serverP95)}</strong>
              </div>
              <div>
                <span>{uiText('مدة الحفظ المؤكد')}</span>
                <strong>{ms(measurements.writeP95)}</strong>
              </div>
            </div>
          </section>
          <details className="system-status-disclosure">
            <summary>
              <MonitorSmartphone size={17} />
              {uiText('إصدارات الأجهزة المتصلة')}
              <span className="system-status-count">{status.clients.length}</span>
            </summary>
            <ul>
              {status.clients.map((client, i) => (
                <li key={i}>
                  <b>{client.displayName}</b>
                  <span dir="ltr">
                    {client.release
                      ? `${client.release.kind} ${client.release.version}`
                      : `${client.device} —`}
                  </span>
                  <small>
                    {client.release
                      ? statusDate(client.release.observedAt)
                      : uiText('الإصدار غير مُبلّغ؛ لا نفترض أنه حديث.')}
                  </small>
                </li>
              ))}
            </ul>
          </details>
          <details className="system-status-disclosure">
            <summary>
              <Info size={17} />
              {uiText('كيف تُقرأ هذه النتائج؟')}
            </summary>
            <div className="system-status-help">
              <p>{uiText('فحص يومي بعد الخامسة والربع؛ لا يصلح الأرقام تلقائيًا.')}</p>
              <p>{uiText('نسخة مؤقتة منفصلة شهريًا؛ تشمل قاعدة المنظومة ولا تشمل المساحة الخاصة.')}</p>
              <p>
                {uiText('المقارنة المالية التفصيلية في التقارير الذكية؛ ليست مقارنة نقد الخزينة المتغير.')}
              </p>
              <p>{uiText('حالة هذا التبويب عند تحديث اللوحة، وليست ضمانًا لوصول كل معاملة.')}</p>
              <p>
                {uiText(
                  'القيم تمثل 95٪ من العينات المتاحة، وتشمل الحفظ المؤكد فقط في قياس الجهاز؛ ليست قياسًا لزمن نطق الصوت. لا طلبات قياس إضافية.',
                )}
              </p>
            </div>
          </details>
        </>
      )}
    </div>
  );
}
