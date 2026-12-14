/* APP-SPLIT t_b2cad7a8 (S7) — the zoom pill + the toolbar separator, moved
   verbatim from App.tsx. The pill is this plan's FIRST real component
   extraction (not a code move): it receives exactly the ONE prop the closure
   read before (rf) and no other context, and it subscribes to transform[2]
   alone — a pan moves transform[0]/[1] only, so it cannot re-render the pill.
   sep rides along because the toolbar receives it as the {sep} prop: one line,
   no other home, and moving it alone would cost a whole module for nothing. */
import {useEffect} from 'react';
import {useStore, useStoreApi, type ReactFlowInstance} from '@xyflow/react';
import Tooltip from '../ui/Tooltip';

// ---- C5: live zoom level for the zoom pill ----
export const ZoomPill = ({rf}: {rf: ReactFlowInstance | null}) => {
  const z = useStore(s => s.transform[2]);
  /* A6 (LEDGER-4) 2026-12-14 — publish the live zoom as `--ds-zoom` on the flow
     wrapper, so the coarse-pointer handle ring in styles.css holds 24 SCREEN px
     at any zoom (target = max(30px, 24px / zoom)). Written to the DOM node, not
     to React state: it changes every frame of a zoom gesture and must re-render
     nothing. This file writes it because it already holds the store and is
     always mounted inside <ReactFlow> — unisurf-lock-seam A16's closed set of
     instance/store holders does not have to grow. */
  const api = useStoreApi();
  /* Coarse-pointer only — the ring this feeds does not exist on a fine pointer.
     Coalesced on a 100 ms tail: the var inherits into every node, so each write
     re-styles the whole canvas, and inside a node's post-commit re-fit it cost
     that re-fit a frame (round-p324 1b: 4 frames vs its 3-frame budget). */
  useEffect(() => {
    if (!window.matchMedia('(pointer: coarse)').matches) return;
    const t = setTimeout(() => {
      api.getState().domNode?.style.setProperty('--ds-zoom', String(z));
    }, 100);
    return () => clearTimeout(t);
  }, [api, z]);
  return (
    <Tooltip label="Reset zoom to 100%">
      <button
        type="button"
        className="zoom-pill"
        aria-label="Reset zoom to 100%"
        onClick={() => rf?.zoomTo(1)}
      >
        {Math.round(z * 100)}%
      </button>
    </Tooltip>
  );
};

export const sep = () => <span style={{width: 1, height: 18, background: 'var(--border)', flex: 'none'}} />;
