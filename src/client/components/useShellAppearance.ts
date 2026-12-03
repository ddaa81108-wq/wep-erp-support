import { useSyncExternalStore } from 'react';

const snapshot = () => document.documentElement.dataset.royalShell ?? 'original';
function subscribe(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-royal-shell'] });
  return () => observer.disconnect();
}

/** Read the device-local appearance without remounting account state. */
export function useShellAppearance() {
  return useSyncExternalStore(subscribe, snapshot, () => 'original');
}
