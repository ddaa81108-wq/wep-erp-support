import { displayLocale, uiText } from '../../i18n/language.ts';
const weekday = new Intl.DateTimeFormat(displayLocale, { timeZone: 'Africa/Tripoli', weekday: 'long' });
const calendar = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Tripoli',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Tripoli',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
export function PurchaseDateCell({ iso, automatic = false }: { iso?: string; automatic?: boolean }) {
  const date = iso ? new Date(iso) : new Date();
  return (
    <span className="purchase-date-cell" data-label={uiText('اليوم والتاريخ والوقت')}>
      <time dateTime={date.toISOString()} title={automatic ? uiText('يُسجّل وقت الحفظ تلقائيًا') : undefined}>
        <b>{weekday.format(date)}</b>
        <span dir="ltr">{calendar.format(date)}</span>
        <span dir="ltr">{clock.format(date)}</span>
      </time>
    </span>
  );
}
