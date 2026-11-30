import { useEffect, type RefObject } from 'react';

/** Follow the newest entry until the reader deliberately scrolls into history. */
export function usePurchaseRegisterScroll(
  ref: RefObject<HTMLDivElement | null>,
  ready: boolean,
  pageKey: string,
  cockpit: boolean,
) {
  useEffect(() => {
    const node = ref.current;
    if (!ready || !node) return;
    let frame = 0,
      disposed = false,
      following = true;
    const bottom = () => {
      if (disposed || !following) return;
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        if (!disposed && following) node.scrollTop = node.scrollHeight;
      });
    };
    bottom();
    if (!cockpit)
      return () => {
        disposed = true;
        window.cancelAnimationFrame(frame);
      };
    const remember = () => {
      following = node.scrollHeight - node.clientHeight - node.scrollTop < 28;
      if (!following) window.cancelAnimationFrame(frame);
    };
    node.addEventListener('scroll', remember, { passive: true });
    const sizes = new ResizeObserver(bottom);
    sizes.observe(node);
    for (const child of [
      node.querySelector('[data-new-value]')?.closest('.purchase-inline-editor'),
      node.querySelector('.purchase-register-grand-total'),
    ]) {
      if (child) sizes.observe(child);
    }
    const rows = new MutationObserver(bottom);
    rows.observe(node, { childList: true });
    void document.fonts.ready.then(() => {
      if (disposed || !following) return;
      bottom();
      if (window.matchMedia('(max-width:900px)').matches) node.scrollIntoView({ block: 'end' });
    });
    return () => {
      disposed = true;
      window.cancelAnimationFrame(frame);
      sizes.disconnect();
      rows.disconnect();
      node.removeEventListener('scroll', remember);
    };
  }, [ref, ready, pageKey, cockpit]);
}
