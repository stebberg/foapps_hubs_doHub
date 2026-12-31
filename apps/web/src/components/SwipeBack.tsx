import { useEffect, useRef } from 'react';

/**
 * On a phone: swipe the page to the right to go back, like the back button. The page follows the finger; let go
 * past a third of the width, or flick, and it goes back, else it springs back. Up and down scroll as usual.
 * Rows with their own sideways swipe (marked data-own-swipe) keep it; a swipe that starts at the left edge always
 * goes back. Fields being typed in, and things that scroll sideways, are left alone.
 */
export function SwipeBack({ target, back }: {
  /** What moves with the finger (the page's content). */
  target: () => HTMLElement | null;
  /** What going back does on this page, or null where there is nowhere to go back to (the pages in the menu). */
  back: () => (() => void) | null;
}) {
  const props = useRef({ target, back });
  props.current = { target, back };

  useEffect(() => {
    const phone = matchMedia('(max-width: 800px) and (pointer: coarse)');
    const EDGE = 24;
    let x0 = 0, y0 = 0, t0 = 0, dx = 0, el: HTMLElement | null = null, go: (() => void) | null = null, state: 'idle' | 'maybe' | 'drag' | 'no' = 'idle';
    // The page's own back button when it has one (data-swipe-back), else what the app says.
    const backNow = (): (() => void) | null => {
      const btn = document.querySelector<HTMLElement>('[data-swipe-back]');
      if (btn && btn.offsetParent !== null) return () => btn.click();
      return props.current.back();
    };

    const skip = (n: EventTarget | null) => {
      for (let e = n as Element | null; e; e = e.parentElement) {
        if (e.matches('input, textarea, select, [contenteditable=""], [contenteditable="true"], [data-own-swipe]')) return true;
        if (e.scrollWidth > e.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(e).overflowX)) return true;
      }
      return false;
    };
    const put = (x: number, animate: boolean) => {
      if (!el) return;
      el.style.transition = animate ? 'transform .2s ease-out' : 'none';
      el.style.transform = x ? `translateX(${x}px)` : '';
      el.style.boxShadow = x ? '-6px 0 18px rgba(0, 0, 0, .15)' : '';
    };
    // A touch at the left edge is ours: rows under it don't start their own swipe.
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'touch' && phone.matches && e.clientX < EDGE && backNow()) e.stopPropagation();
    };
    const start = (e: TouchEvent) => {
      state = 'no';
      if (!phone.matches || e.touches.length !== 1 || document.querySelector('.modal, [role="dialog"]')) return;
      const t = e.touches[0]!;
      if (t.clientX >= EDGE && skip(e.target)) return;
      go = backNow();
      if (!go) return;
      x0 = t.clientX; y0 = t.clientY; t0 = e.timeStamp; dx = 0; state = 'maybe';
    };
    const move = (e: TouchEvent) => {
      if (state !== 'maybe' && state !== 'drag') return;
      const t = e.touches[0]!;
      const mx = t.clientX - x0, my = t.clientY - y0;
      if (state === 'maybe') {
        if (Math.abs(mx) < 10 && Math.abs(my) < 10) return;
        if (mx > 0 && mx > Math.abs(my) * 1.5) { state = 'drag'; el = props.current.target(); } else { state = 'no'; return; }
      }
      if (e.cancelable) e.preventDefault();
      dx = Math.max(0, mx);
      put(dx, false);
    };
    const end = (e: TouchEvent) => {
      if (state !== 'drag') { state = 'idle'; return; }
      state = 'idle';
      const w = el?.clientWidth || window.innerWidth;
      const fast = dx > 40 && dx / Math.max(1, e.timeStamp - t0) > 0.5;
      if (dx > w / 3 || fast) {
        put(w, true);
        const run = go;
        setTimeout(() => { run?.(); requestAnimationFrame(() => { put(0, false); el = null; }); }, 180);
      } else {
        put(0, true);
      }
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('touchstart', start, { passive: true });
    window.addEventListener('touchmove', move, { passive: false });
    window.addEventListener('touchend', end);
    window.addEventListener('touchcancel', end);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('touchstart', start);
      window.removeEventListener('touchmove', move);
      window.removeEventListener('touchend', end);
      window.removeEventListener('touchcancel', end);
      put(0, false);
    };
  }, []);
  return null;
}

/** Whether the browser has an earlier page of this app to go back to (react-router counts them in history.state). */
export const hasHistory = () => ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0;
