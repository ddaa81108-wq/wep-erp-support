import { useSyncExternalStore } from 'react';

const snapshot = () => document.documentElement.dataset.royalShell === 'cockpit';
function subscribe(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-royal-shell'] });
  return () => observer.disconnect();
}

/** Switch presentation without remounting the financial section. */
export function useCockpitAppearance() {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
