import { useLayoutEffect, useRef } from 'react';

export function useLeaseTableScroll(page: number, size: number, { fullscreen = false, editing = false, visible = true }: { fullscreen?: boolean; editing?: boolean; visible?: boolean } = {}) {
  const ref = useRef<HTMLDivElement>(null);
  const requested = useRef(false);
  const requestScroll = () => { requested.current = true; };

  useLayoutEffect(() => {
    if (!requested.current) return;
    requested.current = false;
    const scroller = ref.current;
    if (!scroller || !scroller.getClientRects().length) return;
    scroller.scrollTop = 0;
    const card = scroller.parentElement;
    if (!fullscreen && card) {
      const header = card.closest('main')?.previousElementSibling;
      window.scrollTo({ top: window.scrollY + card.getBoundingClientRect().top - (header?.getBoundingClientRect().bottom ?? 0), behavior: 'smooth' });
    }
  }, [page, size, fullscreen]);

  useLayoutEffect(() => {
    const scroller = ref.current;
    const table = scroller?.querySelector('table');
    const head = table?.tHead;
    if (!scroller || !table || !head || fullscreen) return;
    const header = scroller.closest('main')?.previousElementSibling;
    // overflow-x:auto makes visible compute to auto on the other axis.
    // Move the original header inside that scrollport to retain horizontal alignment.
    const pin = () => {
      const bounds = table.getBoundingClientRect();
      const offset = (header?.getBoundingClientRect().bottom ?? 55) - bounds.top;
      head.style.transform = 'translateY(' + Math.max(0, Math.min(offset, bounds.height - head.offsetHeight)) + 'px)';
    };
    const update = () => {
      window.removeEventListener('scroll', pin);
      if (getComputedStyle(scroller).overflowX === 'auto') {
        head.style.top = '0px';
        window.addEventListener('scroll', pin, { passive: true });
        pin();
      } else {
        head.style.top = '';
        head.style.transform = '';
      }
    };
    update();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    observer?.observe(table);
    if (header) observer?.observe(header);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', pin);
      head.style.top = '';
      head.style.transform = '';
    };
  }, [fullscreen, editing, visible]);

  return { ref, requestScroll };
}
