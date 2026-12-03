import { uiText, displayLocale } from '../../i18n/language.ts';
import type { Customer } from '../../api.ts';
import { debtSectionText, type DebtSection } from './sectionConfig.ts';
import { isDepositSection } from './debtSectionUtils.ts';

export const money = new Intl.NumberFormat(displayLocale, { maximumFractionDigits: 0 });
export const movementTime = new Intl.DateTimeFormat(displayLocale, { dateStyle: 'short', timeStyle: 'short' });
export const canRouteDebtCard = (customer: Customer) => customer.balanceUnits > 0 && !customer.activeAssigneeName;

export function customerCardState(customer: Customer) {
  if (customer.balanceUnits < 0) return 'credit-balance';
  if (customer.balanceUnits === 0) return 'zero-balance';
  if ((customer.debtAgeDays ?? 0) >= 7) return 'overdue-debt';
  if ((customer.debtAgeDays ?? 0) >= 3) return 'warning-debt';
  return 'new-debt';
}

export function sectionCardState(section: DebtSection, customer: Customer) {
  if (!isDepositSection(section)) return customerCardState(customer);
  if (customer.balanceUnits === 0) return 'zero-balance';
  if (section === 'libyan-deposits') return customer.balanceUnits > 0 ? 'credit-balance' : 'overdue-debt';
  return customer.balanceUnits > 0 ? 'new-debt' : 'overdue-debt';
}

export function cardLabel(section: DebtSection, customer: Customer) {
  if (isDepositSection(section)) {
    if (customer.balanceUnits > 0) return debtSectionText[section].positiveLabel;
    if (customer.balanceUnits < 0) return debtSectionText[section].negativeLabel;
    return uiText("حساب صفر");
  }
  if (customer.balanceUnits < 0) return uiText("أمانة");
  if (customer.balanceUnits === 0) return uiText("حساب صفر");
  if ((customer.debtAgeDays ?? 0) >= 7) return uiText("دين متأخر");
  if ((customer.debtAgeDays ?? 0) >= 3) return uiText("مرّ عليه 3 أيام");
  return uiText("دين جديد");
}

