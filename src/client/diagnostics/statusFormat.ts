import { uiText, displayLocale } from '../i18n/language.ts';
export const statusDate = (value?: string | null) =>
  value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat(displayLocale, { dateStyle: 'short', timeStyle: 'short' }).format(
        new Date(value),
      )
    : uiText('لم يُتحقق بعد');
