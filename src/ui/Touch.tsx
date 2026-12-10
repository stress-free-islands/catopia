/**
 * On-screen controls for exploring by touch: a stick under the left thumb to move, two buttons under
 * the right to go up and down. Drag anywhere else to look, as with a mouse. Shown only in Explore
 * mode on a device whose main pointer is a finger (or with ?touch=1, for testing on a desktop).
 */
import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { touchInput } from '../render/touch';

export const COARSE = typeof matchMedia !== 'undefined'
  && (matchMedia('(pointer: coarse)').matches || new URLSearchParams(location.search).has('touch'));

const R = 44;   // how far the knob travels, in px, for full deflection

export function TouchPad() {
  const pad = useRef<HTMLDivElement>(null), knob = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = pad.current!, kn = knob.current!;
    let id = -1, cx = 0, cy = 0;
    const set = (x: number, y: number) => { touchInput.x = x; touchInput.y = y; kn.style.transform = `translate(${x * R}px, ${-y * R}px)`; };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      let dx = (e.clientX - cx) / R, dy = (cy - e.clientY) / R;
      const m = Math.hypot(dx, dy);
      if (m > 1) { dx /= m; dy /= m; }
      set(dx, dy);
    };
    const down = (e: PointerEvent) => {
      if (id !== -1) return;
      id = e.pointerId;
      el.setPointerCapture(id);
      const b = el.getBoundingClientRect();
      cx = b.left + b.width / 2; cy = b.top + b.height / 2;
      move(e);
    };
    const up = (e: PointerEvent) => { if (e.pointerId !== id) return; id = -1; set(0, 0); };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      touchInput.x = touchInput.y = touchInput.lift = 0;
    };
  }, []);
  const hold = (v: number) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => { e.currentTarget.setPointerCapture(e.pointerId); touchInput.lift = v; },
    onPointerUp: () => { touchInput.lift = 0; },
    onPointerCancel: () => { touchInput.lift = 0; },
  });
  return (
    <div className="touchpad" aria-hidden>
      <div ref={pad} className="stick"><div ref={knob} className="knob" /></div>
      <div className="lift">
        <button type="button" {...hold(1)}>▲</button>
        <button type="button" {...hold(-1)}>▼</button>
      </div>
    </div>
  );
}
