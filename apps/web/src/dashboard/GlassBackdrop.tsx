import { useEffect, useRef, useState } from 'react';
import { type Glass, drawGlass, drawLight } from './glass.ts';

const DAY = 150_000;
const isDarkNow = () => document.documentElement.classList.contains('dark');

/**
 * Fixed full-viewport stained glass drawn in code: glass canvas, a uniform --background veil (so the page reads as
 * plain white/black), a glow, and a light canvas redrawn only when the light moves. The light follows a mouse; after
 * 6 s of stillness, and always on touch, it eases back onto the sun's path (rise lower left, set lower right, 150 s).
 * Warm sun over a warm ivory veil in light mode; cool moon in dark mode. Off under prefers-reduced-motion (the pattern stays, the light does not move). DASHBOARD ONLY.
 */
export function GlassBackdrop(props: { seed: number; enabled: boolean }) {
  const img = useRef<HTMLCanvasElement>(null);
  const lit = useRef<HTMLCanvasElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const glass = useRef<Glass | null>(null);
  const [dark, setDark] = useState(isDarkNow);
  const darkRef = useRef(dark);
  darkRef.current = dark;

  // follow the theme class
  useEffect(() => {
    const mo = new MutationObserver(() => setDark(isDarkNow()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, []);

  // draw the pattern (and redraw on resize)
  useEffect(() => {
    if (!props.enabled || !img.current) return;
    const cv = img.current;
    // Paint at the tallest height seen: a height-only resize (a phone's address bar) never redraws the pattern.
    let w = window.innerWidth;
    let h = window.innerHeight;
    const paint = () => {
      glass.current = drawGlass(cv, props.seed, w, h);
    };
    paint();
    let t: ReturnType<typeof setTimeout>;
    const onResize = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const nw = window.innerWidth;
        if (nw === w && window.innerHeight <= h) return;
        h = nw === w ? Math.max(h, window.innerHeight) : window.innerHeight;
        w = nw;
        paint();
      }, 150);
    };
    window.addEventListener('resize', onResize);
    return () => {
      clearTimeout(t);
      window.removeEventListener('resize', onResize);
    };
  }, [props.enabled, props.seed]);

  // the light
  useEffect(() => {
    if (!props.enabled || !lit.current || !root.current) return;
    const lc = lit.current;
    const bd = root.current;
    const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sky = (t: number): [number, number] => {
      const u = (t % DAY) / DAY;
      return [window.innerWidth * (-0.08 + 1.16 * u), window.innerHeight * (0.78 - 0.62 * Math.sin(Math.PI * u))];
    };
    let [x, y] = sky(performance.now());
    let px = 0;
    let py = 0;
    let last = -1e9;
    let lx = -1;
    let ly = -1;
    let ldark = darkRef.current;
    let raf = 0;
    const draw = () => {
      if (glass.current) drawLight(lc, glass.current, x, y, Math.max(90, Math.min(150, window.innerWidth * 0.09)), darkRef.current);
    };
    const tick = (t: number) => {
      const R = Math.max(90, Math.min(150, window.innerWidth * 0.09));
      const pointer = t - last < 6000;
      const [sx, sy] = sky(t);
      const k = pointer ? 0.15 : 0.03;
      x += ((pointer ? px : sx) - x) * k;
      y += ((pointer ? py : sy) - y) * k;
      if (Math.abs(x - lx) > 0.3 || Math.abs(y - ly) > 0.3 || ldark !== darkRef.current) {
        lx = x;
        ly = y;
        ldark = darkRef.current;
        bd.style.setProperty('--x', `${x}px`);
        bd.style.setProperty('--y', `${y}px`);
        bd.style.setProperty('--r', `${R}px`);
        draw();
      }
      raf = requestAnimationFrame(tick);
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') {
        px = e.clientX;
        py = e.clientY;
        last = performance.now();
      }
    };
    const start = () => {
      window.addEventListener('pointermove', onMove, { passive: true });
      raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
    };
    // Follows the setting live: turning reduced motion on stops the light where it is.
    const onMotion = () => (mql.matches ? stop() : start());
    if (!mql.matches) start();
    mql.addEventListener('change', onMotion);
    return () => {
      mql.removeEventListener('change', onMotion);
      stop();
    };
  }, [props.enabled, props.seed]);

  if (!props.enabled) return null;
  return (
    <div
      ref={root}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden"
      style={{
        ['--x' as string]: '-999px',
        ['--y' as string]: '-999px',
        ['--r' as string]: '120px',
        ['--sun' as string]: dark ? 'rgb(150 185 255 / .12)' : 'rgb(255 184 80 / .6)',
      }}
    >
      <canvas
        ref={img}
        className="absolute inset-0 block"
        style={{ filter: dark ? 'saturate(.85) brightness(.95)' : 'sepia(.18) saturate(1.05)' }}
      />
      {dark ? (
        <div className="absolute inset-0 bg-background" style={{ opacity: 0.75 }} />
      ) : (
        // Daytime interior: a warm ivory veil with soft sunlight falling from the upper left.
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(120% 90% at 18% -10%, rgb(255 226 168 / .55), transparent 60%), linear-gradient(rgb(252 246 236 / .96), rgb(250 244 234 / .965))',
          }}
        />
      )}
      <div
        className="absolute inset-0"
        style={{
          background: dark
            ? 'radial-gradient(circle calc(var(--r) * 1.6) at var(--x) var(--y), var(--sun) 0, transparent 100%)'
            : 'radial-gradient(circle calc(var(--r) * 2.4) at var(--x) var(--y), var(--sun) 0, rgb(255 196 110 / .22) 40%, transparent 100%)',
        }}
      />
      <canvas ref={lit} className="absolute inset-0 block" style={dark ? undefined : { filter: 'saturate(1.25)' }} />
    </div>
  );
}
