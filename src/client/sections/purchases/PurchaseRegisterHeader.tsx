import { uiText } from '../../i18n/language.ts';
export function PurchaseRegisterHeader({ continuous = false }: { continuous?: boolean }) {
  if (continuous)
    return (
      <div className="purchase-grid purchase-grid-head">
        {[
          ['التسلسل', ''],
          ['اليوم والتاريخ والوقت', ''],
          ['النوع', 'بواسطة الموظف'],
          ['القيمة ج.م', 'جنيه مصري'],
          ['العملية', ''],
          ['السعر', ''],
          ['الناتج', 'دينار ليبي'],
          ['المسدد', 'دينار ليبي'],
          ['الباقي التراكمي', 'دينار ليبي'],
          ['مستهلك فودافون', 'جنيه مصري'],
          ['الإجراءات', ''],
        ].map(([label, unit]) => (
          <span key={label}>
            {uiText(label)}
            {unit && <small>{uiText(unit)}</small>}
          </span>
        ))}
      </div>
    );
  return (
    <div className="purchase-grid purchase-grid-head">
      <span>{uiText('التسلسل')}</span>
      <span>{uiText('النوع')}</span>
      <span>{uiText('القيمة ج.م')}</span>
      <span>{uiText('العملية')}</span>
      <span>{uiText('السعر')}</span>
      <span>{uiText('الناتج')}</span>
      <span>{uiText('المسدد')}</span>
      <span>{uiText('الباقي')}</span>
      <span>{uiText('مستهلك فودافون')}</span>
      <span>{uiText('الإجراءات')}</span>
    </div>
  );
}
