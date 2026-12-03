import type { DebtSection } from '../../shared/sections.ts';

/** These views show all accounts, with a separate pending-zero-review filter. */
export function usesUnifiedAccountFilters(appearance: string | undefined, section: DebtSection) {
  return appearance === 'cockpit' || usesAccountRegister(appearance, section);
}

export function usesAccountRegister(appearance: string | undefined, section: DebtSection) {
  return appearance === '03' && ['customers', 'companies', 'libyan-deposits', 'egyptian-deposits'].includes(section);
}
