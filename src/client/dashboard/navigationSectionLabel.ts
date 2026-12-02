import { uiText } from '../i18n/language.ts';
import type { MainSection } from '../../shared/sections.ts';

/** Presentation only: full accessible names and section permissions remain unchanged. */
export function navigationSectionLabel(section: MainSection, fullLabel: string, cockpit: boolean) {
  if (!cockpit) return fullLabel;
  switch (section) {
    case 'customers': return uiText('ديون العملاء');
    case 'collections': return uiText('الاستلامات');
    case 'companies': return uiText('ديون الشركات');
    case 'masraweya': return uiText('المصراوية');
    case 'purchases': return uiText('المشتريات');
    default: return fullLabel;
  }
}
