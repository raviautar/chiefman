// What shows a working box flickers off now and then, each on its own
// rhythm, as the tmux tabs do: on mostly 0.2 to 0.9 s with bursts of 0.06 to
// 0.15 s, off 0.07 to 0.22 s, with hard cuts. Any element with the class
// "flicker" takes part; one timer puts "flick-off" on and off each, so
// nothing re-renders. With Reduce motion on, they stay on.

const marks = new WeakMap<Element, { off: boolean; next: number }>();
const still = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
// How often the page is looked at for new ones while none flickers.
const IDLE = 400;
let timer: ReturnType<typeof setTimeout> | null = null;

const between = (a: number, b: number) => a + Math.random() * (b - a);
const onFor = () => (Math.random() < 0.3 ? between(60, 150) : between(200, 900));

function tick() {
  timer = null;
  const now = performance.now();
  let soon = now + IDLE;
  for (const el of document.querySelectorAll('.flicker')) {
    let m = marks.get(el);
    if (!m) {
      m = { off: false, next: now + between(100, 3000) };
      marks.set(el, m);
    }
    if (still?.matches) {
      if (m.off) {
        m.off = false;
        el.classList.remove('flick-off');
      }
      continue;
    }
    if (now >= m.next) {
      m.off = !m.off;
      m.next = now + (m.off ? between(70, 220) : onFor());
    }
    // React may have set the class list again since the last tick.
    if (el.classList.contains('flick-off') !== m.off) el.classList.toggle('flick-off', m.off);
    soon = Math.min(soon, m.next);
  }
  timer = setTimeout(tick, Math.max(0, soon - performance.now()));
}

export function startFlicker() {
  if (timer || typeof document === 'undefined') return;
  timer = setTimeout(tick, 0);
}
