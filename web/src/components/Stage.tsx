// The room behind the pages: colored beams from the top edge, a low glow in a corner, a soft light that trails the
// mouse and blooms where the background is clicked. With a mouse the beams lean toward the pointer (each at its own
// depth) and shift when the section changes; on touch screens everything stays still (see index.css).
import { useEffect, useRef } from 'react';

/** Beam offsets per section (multiplied by each beam's own --sx/--sy). */
const SHIFTS: Record<string, number> = { home: 0, collections: 1, details: -1, status: 2, install: -2, settings: 0.5 };

const INTERACTIVE = 'a,button,input,textarea,select,label,summary,[role],[draggable="true"],.key,.key-float,.well,.btn-key,.btn-main';

export function Stage({ section }: { section: string }) {
  const stage = useRef<HTMLDivElement>(null);
  const fx = useRef<HTMLDivElement>(null);
  const glow = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const fine = window.matchMedia('(pointer: fine)');
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!fine.matches || still.matches) return;

    // Target and current (eased) pointer: -1..1 for the beams, pixels for the trailing light.
    let tx = 0, ty = 0, cx = 0, cy = 0;
    let gx = innerWidth / 2, gy = innerHeight / 3, hx = gx, hy = gy;
    let frame = 0;

    const tick = () => {
      cx += (tx - cx) * 0.05;
      cy += (ty - cy) * 0.05;
      hx += (gx - hx) * 0.14;
      hy += (gy - hy) * 0.14;
      stage.current?.style.setProperty('--px', cx.toFixed(4));
      stage.current?.style.setProperty('--py', cy.toFixed(4));
      if (glow.current) glow.current.style.transform = `translate3d(${hx.toFixed(1)}px, ${hy.toFixed(1)}px, 0)`;
      const done = Math.abs(tx - cx) < 0.001 && Math.abs(ty - cy) < 0.001 && Math.abs(gx - hx) < 0.5 && Math.abs(gy - hy) < 0.5;
      frame = done ? 0 : requestAnimationFrame(tick);
    };
    const wake = () => { if (!frame) frame = requestAnimationFrame(tick); };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      tx = (e.clientX / innerWidth) * 2 - 1;
      ty = (e.clientY / innerHeight) * 2 - 1;
      gx = e.clientX;
      gy = e.clientY;
      fx.current?.classList.add('lit');
      wake();
    };
    const onLeave = () => {
      fx.current?.classList.remove('lit');
      tx = 0;
      ty = 0;
      wake();
    };
    // A bloom where the empty background is clicked.
    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || !fx.current) return;
      if ((e.target as Element | null)?.closest?.(INTERACTIVE)) return;
      const b = document.createElement('span');
      b.className = 'bloom';
      b.style.left = `${e.clientX}px`;
      b.style.top = `${e.clientY}px`;
      b.addEventListener('animationend', () => b.remove());
      fx.current.appendChild(b);
    };

    document.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerdown', onDown, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerdown', onDown);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  return (
    <>
      <div ref={stage} className="stage-light" aria-hidden="true" style={{ '--s': SHIFTS[section] ?? 0 } as React.CSSProperties}>
        <div className="layer" style={{ '--depth': 1, '--sx': '5%', '--sy': '0px' } as React.CSSProperties}><b className="beam beam-warm" /></div>
        <div className="layer" style={{ '--depth': 0.55, '--sx': '-4%', '--sy': '18px' } as React.CSSProperties}><b className="beam beam-cold" /></div>
        <div className="layer" style={{ '--depth': 1.6, '--sx': '-7%', '--sy': '-14px' } as React.CSSProperties}><b className="beam beam-haze" /></div>
        <i />
      </div>
      <div ref={fx} className="stage-fx" aria-hidden="true">
        <b className="floor-glow" />
        <div ref={glow} className="cursor-glow" />
      </div>
    </>
  );
}
