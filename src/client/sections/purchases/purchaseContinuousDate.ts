const dateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Tripoli',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
export const purchaseContinuousDate = (iso: string) => dateFormat.format(new Date(iso));
