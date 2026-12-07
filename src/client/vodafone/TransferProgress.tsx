import type { VodafoneRequest } from '../../shared/vodafone.ts';
import { vfStatus } from './api.ts';
export function TransferProgress({ item }: { item: VodafoneRequest }) {
  const failed = ['cancelled', 'rejected'].includes(item.status),
    payment = item.kind === 'payment';
  const steps = payment
    ? ['تم الإرسال', 'اعتماد الاستلام']
    : ['تم الإرسال', 'لدى الإدارة', 'جارٍ التنفيذ', 'نجحت الحوالة'];
  const current =
    item.status === 'completed' ? steps.length - 1 : item.status === 'executing' ? 2 : payment ? 0 : 1;
  return (
    <div className="vf-tracking" data-failed={failed}>
      <div className="vf-tracking-title">
        <b>{vfStatus[item.status]}</b>
        <code>#{item.id.slice(0, 8)}</code>
      </div>
      <ol aria-label="مراحل العملية">
        {steps.map((step, i) => (
          <li
            key={step}
            data-done={!failed && i <= current}
            aria-current={!failed && i === current ? 'step' : undefined}
          >
            <span>{!failed && i < current ? '✓' : i + 1}</span>
            {step}
          </li>
        ))}
      </ol>
      {failed && (
        <p role="status">
          {item.kind === 'transfer'
            ? 'لم تُنفذ الحوالة ولم يُسجل دين.'
            : 'لم يُعتمد الإيداع ولم يتغير الرصيد.'}{' '}
          {item.reason}
        </p>
      )}
      {!failed && item.status === 'pending' && (
        <small>وصل الطلب؛ ينتظر مراجعة الإدارة. لم يتغير الرصيد.</small>
      )}
      {item.status === 'completed' && <small>تم اعتماد العملية وتحديث رصيدك مرة واحدة.</small>}
    </div>
  );
}
