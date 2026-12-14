import {useEffect, useRef} from 'react';

/* TOUCH-AUDIT A5 (2026-12-13) — why this hook exists.
 *
 * React Flow reports `onPaneClick` for a MOUSE but not for a finger: with
 * `panOnDrag` enabled, a touch on the pane IS a pan gesture, so RF never emits
 * the click. Measured at 393×852 with `hasTouch`/`isMobile` (arm
 * `checks/round-touch.mjs`, T3b): after selecting a node, four taps on empty
 * canvas at four different points all left it selected — `elementFromPoint`
 * said `.react-flow__pane.selection` every time — while the SAME pixel under a
 * mouse click ran `onPaneClick` (a counter in `clearSelection` went 0 → 1) and
 * dropped the selection. On a phone there is no Escape key, so nothing could
 * unselect a node: the inspector sheet stayed pinned to it.
 *
 * The listener is capture-phase and does nothing until a finger lifts. It
 * clears only when the gesture was a TAP (short, unmoved, one finger) that
 * started and ended on the empty pane — never on a node, an edge, a connect
 * handle, or any app chrome that happens to float over the canvas. A pan or a
 * pinch never reaches the clear.
 */

const TAP_MAX_MS = 700;
const TAP_MAX_PX = 8;
const IGNORE = [
  '.react-flow__node',
  '.react-flow__edge',
  '.react-flow__handle',
  '.react-flow__resize-control',
  '.react-flow__controls',
  '.react-flow__minimap',
  'button, a, input, textarea, select, [role="button"]',
].join(', ');

export function usePaneTapDeselect(onTap: () => void) {
  const start = useRef<{x: number; y: number; t: number; id: number} | null>(null);
  const fingers = useRef(0);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      fingers.current += 1;
      /* a second finger means a pinch, which must never deselect */
      if (fingers.current > 1) { start.current = null; return; }
      start.current = {x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId};
    };
    const up = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      fingers.current = Math.max(0, fingers.current - 1);
      const s = start.current;
      start.current = null;
      if (!s || s.id !== e.pointerId) return;
      if (performance.now() - s.t > TAP_MAX_MS) return;
      if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > TAP_MAX_PX) return;
      const target = e.target as Element | null;
      if (!target || !target.closest('.react-flow__pane')) return;
      if (target.closest(IGNORE)) return;
      onTap();
    };
    /* passive: this listener never blocks the pan, it only observes the tap */
    document.addEventListener('pointerdown', down, {capture: true, passive: true});
    document.addEventListener('pointerup', up, {capture: true, passive: true});
    return () => {
      document.removeEventListener('pointerdown', down, {capture: true});
      document.removeEventListener('pointerup', up, {capture: true});
    };
  }, [onTap]);
}
