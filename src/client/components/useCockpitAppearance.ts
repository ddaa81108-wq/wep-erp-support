import { useShellAppearance } from './useShellAppearance.ts';

/** Switch presentation without remounting the financial section. */
export function useCockpitAppearance() {
  return useShellAppearance() === 'cockpit';
}
