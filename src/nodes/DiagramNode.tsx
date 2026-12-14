import {memo, useCallback, useEffect, useRef, useState} from 'react';
import {Handle, NodeResizer, Position, type NodeProps} from '@xyflow/react';
/* LOCK-CHROME (t_63bd6f5d): the per-card padlock is GONE — the indicator
 * lives on the selection chrome (components/LockChip via NodeChrome). */
import {lucideByName} from '../theme/lucideIcons';
import {asShape, ShapeFrame, type Shape as NodeShape} from './shapes';
import {resolveColor, type ColorKey} from '../theme/colors';
import {textStyleVars, alignForBody, vAlignForBody, type TextStyle} from '../layout/textStyle';
import {paintRotation, rotateTransform} from '../canvas/rotation';
import {InlineTitle} from '../components/InlineTitle';
import {SHAPE_MIN_PX} from './customShape';
/* P3-21 — the note's own DEFAULT box (180x64) names rule (b) of the mount
   classification: a height equal to the shape default cannot be a human
   decision, so the fitter may own it. */
import {SIZE_EXCEPTIONS} from '../layout/nodeSizes';

/** Shapes that are resizable — I5: every shape in SHAPES can be resized in
 *  both directions; the .node body fills the RF wrapper, so any width/height
 *  set by the resizer is honoured. L3a adds the ISO 5807 set. */
export const RESIZABLE = new Set<NodeShape>([
  'service', 'database', 'queue', 'external', 'actor', 'storage', 'gateway', 'group', 'note',
  'terminator', 'process', 'decision', 'io', 'document', 'subprocess', 'preparation', 'manual', 'delay', 'connector',
  /* ROUND AD — the six additions, so each can be resized like every other shape. */
  'offpage', 'manualinput', 'display', 'storeddata', 'looplimit', 'internalstorage',
]);

/** K5: only these shapes get the "post-it" surface (rotation, gradient,
 *  folded corner, icon watermark). A rotated gradient card on service /
 *  database / queue / gateway would fight the architecture-diagram language. */
const POSTIT = new Set<NodeShape>(['actor', 'note']);

/* ROUND S (2026-09-18) — THE RESIZER FLOORS ARE RAISED TO THE CONTENT FLOOR.

   THE DEFECT: this file's resizer said `minWidth={140} minHeight={80}` while
   `styles.css` gives `.node` a `min-width: 190px`. The two floors DISAGREED, so
   a node could be dragged to 140x80 while its own `.node` refused to shrink past
   190 wide — and `.node` and `.node-body` BOTH carry `overflow: visible`, so the
   text simply painted OUTSIDE the node's border.

   MEASURED on the running app (local px, zoom-independent — the wrapper size and
   the min-width floor stripped, layout settled, then read after a frame wait,
   because a synchronous read of a ResizeObserver-updated box is STALE):

     shape      natural content      spill at a smaller wrapper
     ---------  ------------------  ------------------------------------------
     external   168 x 114           wrapper 124 vs inner 139  -> +15px H
     queue      199 x 131           wrapper 102x96 vs 139x107 -> +37px H, +11px V
     service    183 x 114           wrapper 139x83 vs 139x83  -> none

   At a narrow width the text DOES wrap (no horizontal spill at 139), so the
   acute half of the defect is VERTICAL: `queue` needs ~131px and the old floor
   allowed 80.

   THE FIX (Harvey's option 1.a): raise the floors. `min-width: 190px` STAYS. No
   ellipsis, no clipping.

   THE INVARIANT THIS FILE NOW HOLDS TO — the resizer floor must NEVER be smaller
   than the CSS content floor. `NODE_MIN_W` is therefore DERIVED FROM
   `CSS_CONTENT_MIN_W`, which is the number `.node { min-width }` declares in
   `src/styles.css`, instead of a third number invented here; the harness reads
   BOTH sides and fails if they drift apart.

     HORIZONTAL — CSS_CONTENT_MIN_W (190) + the 10px slack below = 200.
     The slack is not decoration: the tallest natural CONTENT measured across the
     shapes that share this resizer is `queue` at 199px, i.e. 9px WIDER than the
     CSS floor, so the CSS floor ALONE would still clip it. 200 is the first value
     that clears both sources — 10px above the CSS floor, 1px above the worst
     measured content, and above the other two (168, 183).

     VERTICAL — there is no vertical CSS content floor to derive from (`.node`
     declares only `min-height: 100%`, a FILL rule, not a content floor), so the
     floor comes from the worst-case measured CONTENT: `queue` at 131px, which is
     the `.node.shape-queue .node-body` padding (30px top + 16px bottom) plus its
     kicker + title + sub. 131 + the same 10px slack = 141. Every other measured
     shape is shorter and so covered: 114, 114.

   WHY THE SPILL IS NOW UNREACHABLE, IN ONE SENTENCE: React Flow's resizer computes
   `getSizeClamp(newWidth, minWidth, …) = max(0, minWidth - newWidth, …)` and folds
   it into the drag delta, so the width it writes back can never be under 200 (and
   likewise 141 vertically) — at or above every shape's natural content size AND
   above `.node`'s own 190px CSS floor, which therefore can never bind.

   WHAT THIS FLOOR DOES NOT COVER — `note` and `group`, the other two shapes in
   RESIZABLE. The measurement above covers `external` / `queue` / `service`; the
   floor is the worst of those three and is applied to the whole shared resizer.
   A separate floor for `group` (its `.group-head` banner is 44px and the class
   itself declares NO min-height, so it can still be dragged to a 10px wrapper)
   and for `note` would need per-shape values that were not measured here — so it
   is left as the honest residue rather than a second invented number. `note`'s
   CSS `min-width: 120px` (styles.css) still floors its WIDTH; `addNodeByLabel`'s
   90px default height is only reachable at insert time and is not a drag. */
/** `.node { min-width }` as declared in `src/styles.css`. Mirrored here for one
 *  reason: so the floor below can be EXPRESSED FROM it rather than invented
 *  beside it. `checks/round-r-label-resize.mjs` reads both and asserts they
 *  agree, which is what stops the two numbers drifting apart again. */
export const CSS_CONTENT_MIN_W = 190;
/** Worst-case natural content height measured across the shapes sharing this
 *  resizer — `queue` at 131px (see the header). */
const CONTENT_MIN_H = 131;
/** 10px of slack above the binding floor of each axis, for the reasons in the
 *  header: on W it is what lifts 190 clear of the 199px queue content. */
const FLOOR_SLACK_PX = 10;
/** The resizer floors. 200x141 — see the header for each number's derivation. */
export const NODE_MIN_W = CSS_CONTENT_MIN_W + FLOOR_SLACK_PX;
export const NODE_MIN_H = CONTENT_MIN_H + FLOOR_SLACK_PX;

/* ROUND BF (2026-10-23) — PER-SHAPE-CLASS FLOORS. The uniform 200x141 floor
   was applied to every class while the CSS exempts exactly one shape, so a
   152px connector took a 48px folded clamp on the FIRST drag event (the
   resize jerk), and `note` could never shrink below 200 despite its own
   120px CSS floor. Three classes:

   - text-card (every RESIZABLE shape except connector/note): the ROUND S
     AQ19c/e semantics, upgraded with the max() so the effective floor can
     never drop below the CSS content floor even when a measured natural is
     smaller.
   - connector: FLAT 64 = 2 × SHAPE_MIN_PX (the import path's own minimum
     box; the same derivation discipline as NODE_MIN_W from
     CSS_CONTENT_MIN_W). The label wraps and AQ15 auto-grow handle overflow —
     the floor is the silhouette, not the label.
   - note (slice C): FLAT 130/44. W derives from `.note-node`'s own CSS
     min-width the same way NODE_MIN_W derives from `.node`'s, so JS and CSS
     agree BY CONSTRUCTION (the 120/200 argument ends: both sides derive from
     one number). H is 44, the LabelNode one-line precedent floor
     (round-r R5); measured on a real one-line note at default text style the
     stacked height is 43px (21 text + 10+12 padding), so 44 covers it.

   `resizeFloorsFor` is PURE (no React, no DOM): the harnesses bundle and
   EXECUTE it, and App-level callers can reuse it unchanged. */
/** Silhouette minimum for the exempted symbol class: 2 × SHAPE_MIN_PX. */
export const SYMBOL_FLOOR_PX = 2 * SHAPE_MIN_PX;
/** Mirrors `.note-node { min-width }` (styles.css) so the note floor derives
 *  from the CSS number instead of inventing a second one beside it. */
export const NOTE_CSS_MIN_W = 120;
export const NOTE_MIN_W = NOTE_CSS_MIN_W + FLOOR_SLACK_PX;
/** The LabelNode resizer's one-line precedent floor (round-r R5); a measured
 *  one-line note is 43px, so 44 covers it (§2.3 probe, in the harness log). */
export const NOTE_MIN_H = 44;

/** Effective resizer floors for one node. See the ROUND BF header above. */
export type Floors = {w: number; h: number};
export function resizeFloorsFor(shape: NodeShape, naturalW: number, naturalH: number): Floors {
  if (shape === 'connector') return {w: SYMBOL_FLOOR_PX, h: SYMBOL_FLOOR_PX};
  if (shape === 'note') return {w: NOTE_MIN_W, h: NOTE_MIN_H};
  return {
    w: Math.max(CSS_CONTENT_MIN_W, Math.min(NODE_MIN_W, naturalW || NODE_MIN_W)),
    h: Math.min(NODE_MIN_H, naturalH || NODE_MIN_H),
  };
}

/* CORE-STEP4A-FIX — HandleMode + NodeKind moved to the package
 * (@techgoblin/gobi-core model/nodeData.ts): the palette/presets need the data
 * shapes and the package must not import a React component file. Re-exported
 * so every existing importer (`import DiagramNode, {type NodeKind}`) is
 * unchanged. */
export type {HandleMode, NodeKind} from '../../packages/gobi/src/model/nodeData';
import type {NodeKind} from '../../packages/gobi/src/model/nodeData';

/* ITEM 2 (2026-09-17) — THE AUTO-SHOW NODE TOOLBAR IS GONE.

   Harvey: "và tool tip khi chọn các element hiển thị, tôi nghĩ k cần hiện tại. vì
   các cái đó đều có hot key làm được" — the strip that appears when you select an
   element is not needed, because those actions all have hot keys.

   WHAT USED TO BE HERE: `NodeToolbarActions` (onDuplicate / onDelete / onCopy /
   onNote / onFront), injected into every node's `data` as `__toolbar` by App's
   `rfNodes` memo and rendered as a floating `<NodeToolbar>` strip above a
   selected node by `<Toolbar>`. Removed across all three node kinds.

   NO CAPABILITY WAS LOST — every one of the six buttons already had a second
   route, verified against the real handlers:

     toolbar button          non-toolbar route
     ----------------------  ------------------------------------------------
     Duplicate  (Copy)       ⌘/Ctrl+D — App.tsx:2420 `duplicateSelection()`
                             ALSO the node context menu → "Duplicate"
     Copy (ClipboardCopy)    ⌘/Ctrl+C — App.tsx:2418 `copySelection()`
                             ALSO the node context menu → "Copy"
     Add note   (StickyNote) node context menu → "Add note here"
     Bring to front          node context menu → "Bring to front"
                             (and "Send to back", which the toolbar never had)
     Connection hint (Link2) DEAD BUTTON — it called `actions.onNote(id)`, i.e.
                             literally the same handler as the note button beside
                             it. Not a capability, so nothing to preserve; the
                             connection hint is what you get from the note.
     Delete     (Trash2)     Del / Backspace — App.tsx:3568 `deleteKeyCode`
                             ALSO the node context menu → "Delete" (danger)

   The context menu (`ContextMenu.tsx`, opened by right-click / long-press) is
   the documented home for the four that needed one, and it already listed all of
   them before this pass — nothing had to be added to it. */

/**
 * One generic node. `data.shape` selects the notation
 * (service / database / … / terminator / process / decision / …),
 * and every shape takes its outline, icon, metric and glow from the node's
 * accent — a symbolic key, resolved to `var(--c-*)` here so the theme cascades.
 */
export function IconGlyph({icon, size = 17}: {icon?: string; size?: number}) {
  const Ico = lucideByName(icon);
  if (Ico) return <Ico size={size} />;
  return <span className="glyph">{icon}</span>;
}

/**
 * G — the 4-point connection scheme. Every node exposes the four EDGE
 * MIDPOINTS only, and every one of them is a SOURCE handle.
 *
 * Why source-only. React Flow resolves the drag ORIGIN with
 * getHandleType(undefined, handleBelow), which reads the source / target CLASS
 * of the handle under the pointer, then builds the connection as
 *   source: isTarget ? handleNodeId : fromNodeId
 *   target: isTarget ? fromNodeId : handleNodeId
 * so landing on a target-classed handle makes the node the user dragged FROM
 * the edge's TARGET and the arrowhead stays behind on it. With a source handle
 * at every site the origin is always a source, so the edge is always built in
 * the direction the user drew it. App.tsx's onConnect carries a second guard.
 *
 * Four points, not eight. The four corner sites (and the four duplicated
 * mirror handles) are gone: a corner was reachable only through CSS offsets,
 * it doubled the dot count, and the four midpoints are what Harvey asked for.
 * A board that still stores a corner id in sourceHandle / targetHandle is
 * re-aimed onto the nearest surviving side by migrateEdge in App.tsx, not by a
 * handle that still exists here.
 *
 * B1 compatibility. The ids, positions and DOM order are exactly what B1 and
 * B2 already wrote into stored boards — left / right / top / bottom — so an
 * existing edge resolves to the pixel it always did. Under ConnectionMode.Loose
 * (App.tsx) a source handle serves BOTH ends of an edge, so a stored
 * `targetHandle: 'left'` still resolves: React Flow looks the target endpoint
 * up against the target bounds concatenated with the source bounds.
 *
 * All four are the SAME 12px dot; size, reveal and z-index are unchanged.
 */
/* HARVEY 2026-10-13 — dblclick a handle -> auto-connect to the NEAREST shape
   (within range, nearest sides). The handle has no access to the app's node
   store, so it dispatches a plain CustomEvent; App.tsx owns the search, the
   cycle check and the edge creation. */
function handleDblClick(nodeId: string) {
  return (handleId: string) => (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    window.dispatchEvent(new CustomEvent('gobi:handle-connect', {detail: {nodeId, handleId}}));
  };
}

function NodeHandles({nodeId}: {nodeId: string}) {
  const on = handleDblClick(nodeId);
  return (
    <>
      {/* The four edge midpoints — every one a SOURCE handle (see above). */}
      <Handle type="source" id="left" position={Position.Left} onDoubleClick={on('left')} />
      <Handle type="source" id="right" position={Position.Right} onDoubleClick={on('right')} />
      <Handle type="source" id="top" position={Position.Top} onDoubleClick={on('top')} />
      <Handle type="source" id="bottom" position={Position.Bottom} onDoubleClick={on('bottom')} />
    </>
  );
}

/* P3-24 — node ids whose CURRENT height this session knows came from the
   fitter, not a human resize. Populated three ways: the mount classification
   below (a saved height equal to the natural content height ±8px was written
   by an earlier fit), the live growth path (the fitter adds ids it fits
   itself), and NEVER by a resize gesture (onResizeStart deletes the id for
   good). Module-level on purpose: it must survive remounts within the
   session, and it must NOT live in node data — a transient marker reaching a
   saved document is a defect this project has already paid for once. */
const autoFit = new Set<string>();

/* Hidden content a child clips INTERNALLY (the title box clips its own
   lines: last.bottom then reads the BOX bottom, which sits above the body's
   bottom — the clip metric would false-negative "fits" while text is still
   hidden, measured run 5: the grow ladder stopped at 201 for content
   needing ~212). scrollHeight exposes what the box hides. */
const hiddenOf = (el: HTMLElement): number => Math.max(0, Math.ceil(el.scrollHeight - el.clientHeight));

/* RF zoom: rect distances live in SCREEN px (the viewport's CSS transform
   scales them), while computed-style insets/paddings are LAYOUT px. Mixing
   them misclassifies at zoom != 1 — measured: a genuinely fitted 216 read
   as |216 - 155| at zoom ~0.73 and was refused. Normalize rect distances
   by the viewport's transform scale so everything is layout px like H. */
const zoomScaleOf = (el: HTMLElement): number => {
  const vp = el.closest('.react-flow__viewport') as HTMLElement | null;
  if (!vp) return 1;
  const t = getComputedStyle(vp).transform;
  if (!t || t === 'none') return 1;
  const m = t.match(/^matrix\(([^,]+),/); /* matrix(a, b, ...) — a is the x scale */
  const a = m ? parseFloat(m[1]) : 1;
  return a > 0.01 ? a : 1;
};

/* P3-24 — the natural height AT THE CURRENT SCALE, in layout px. Clearing the wrapper
   height to measure does not work on this tree (measured, probe5): the
   body is absolutely positioned with px insets and a scale-coupled
   padding, so an unconstrained wrapper reads ~130 for content that needs
   ~210 at the fitted scale — every clear-based measure shrank the very
   fonts it was measuring. Instead read what the content occupies in the
   LIVE layout: each visible element's bottom from the body's top edge
   (a child hiding overflow counts at its scroll height — hiddenOf), plus
   the body's bottom padding and the two vertical insets. */
const naturalHeightOf = (body: HTMLElement): number | null => {
  const kids = [...body.children].filter((c) => (c as HTMLElement).offsetParent !== null);
  if (!kids.length) return null;
  const cb = getComputedStyle(body);
  const scale = zoomScaleOf(body);
  const bodyTop = body.getBoundingClientRect().top;
  let extent = 0;
  for (const k of kids) {
    const el = k as HTMLElement;
    const r = el.getBoundingClientRect();
    extent = Math.max(extent, hiddenOf(el) > 1
      ? (r.top + el.scrollHeight * scale + 2 - bodyTop) / scale
      : (r.bottom - bodyTop) / scale);
  }
  return Math.ceil(
    extent
    + (parseFloat(cb.top) || 0) + (parseFloat(cb.bottom) || 0)
    + (parseFloat(cb.paddingBottom) || 0) + (parseFloat(cb.borderBottomWidth) || 0));
};

/** P3-21 — a note's natural height is the CARD's, not the body's: the card
 *  carries the vertical padding (styles.css `.note-node`, 10px top + 12px
 *  bottom) and the body sits inside it. Reads the computed style, never writes. */
const notePadVOf = (card: HTMLElement): number => {
  const cb = getComputedStyle(card);
  return (parseFloat(cb.paddingTop) || 0) + (parseFloat(cb.paddingBottom) || 0);
};

const Node = memo(({id, data, selected, width, height}: NodeProps) => {
  const d = data as unknown as NodeKind;
  const shape = asShape(d.shape);
  const nc = resolveColor(d);
  /* PACKAGE-P §E.2 — the Text section's custom properties, on the node ROOT.
     ONE object spread covers kicker, title, sub and metric (they all read
     `var(--ts-*)`), and an untouched node contributes no key at all, so the
     sheet's own fallbacks apply and nothing is repainted. Same object literal
     that already carries `--nc`, so no second style attribute is introduced.

     The SECOND argument is the target's own align default: a `label-only`
     node renders `text-align: center` by design, so `center` — not `left` — is
     the value that renders anyway there. `alignForBody` is the single answer
     both this renderer and the panel use, so `mergeTextStyle` can never store a
     choice this function then refuses to paint.
     ROUND Z FIX 2 — the THIRD argument is the same idea on the vertical axis,
     and it is why this is a function of `d.body` rather than a constant.
     NODE-TEXT-CENTER (2026-11-03) — `d.body` is ABSENT on a card (only
     label-only nodes carry it), and `undefined` is the TEXT annotation kind's
     answer, not the card's: passing it raw made the card's no-write values
     `left`/`top` while the sheet (and the panel, which normalizes through
     `?? 'card'` in App) said `center`/`middle` — so an AUTHORED opt-out stored
     by one of those (a .gobi `valign:top`, an `align:left`) equalled the
     "default" here, emitted nothing, and the sheet's centred fallback silently
     outvoted it (measured live: a compiled `valign:top` node rendered centred).
     Normalizing with the same `?? 'card'` the inspector target uses makes this
     renderer, the panel and the sheet one truth. */
  const tsVars = textStyleVars(d.textStyle, alignForBody(d.body ?? 'card'), vAlignForBody(d.body ?? 'card'));

  /* AQ15 — AUTO-GROW ON CREATE. A fresh node has no explicit height, so a card
     whose text is taller than the shape's safe band clips its sub/metric
     (overflow: hidden from the text-fits pass). Once mounted AND once fonts
     settle, if the body is clipped and the WRAPPER carries no user-set height,
     grow the node to fit — exactly what a manual resize would have done. Runs
     at most a few times and stops the moment the user resizes (the wrapper
     then HAS an explicit height). */
  const innerRef = useRef<HTMLDivElement | null>(null);
  /* AQ19c — the node's NATURAL content height (its height with no explicit
     style). Measured whenever the grow-check finds the content fits; used as
     the resizer's vertical floor so "shrink back to minimum" lands on the SAME
     size a fresh drop produces, instead of the static worst-case NODE_MIN_H. */
  const naturalHRef = useRef<number>(0);
  /* AQ19e — same idea for WIDTH: the fresh-drop natural width (190 via the CSS
     floor) is BELOW the static NODE_MIN_W (200), so a stretch→shrink could
     never return to the dropped width. Measured alongside the height. */
  const naturalWRef = useRef<number>(0);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  /* ROUND BF §2.4 — MEASURE THE NATURAL FLOOR AT DRAG START. The AQ15 effect
     above bails the moment the wrapper carries an explicit size (`if
     (wrapper.style.height) return;`), so on a reloaded board — or after the
     first resize — `naturalWRef.current === 0` and the floor snaps back to
     the static class floor (the reload jerk: a 196px node GROWS to 200 on
     its first shrink event). This helper re-measures INTRINSICALLY for a
     sized wrapper, exactly like the AQ16 width probe: max-content width +
     insets, restored immediately; height from the stacked children's rects +
     vertical insets. It NEVER mutates the wrapper's own inline style (React
     Flow owns wrapper.style.width/height; clearing it mid-drag fights the
     model) — only the BODY is probed, and restored before returning. Called
     from the AQ15 effect's fit path AND from onResizeStart below, so the
     first drag event already clamps against the correct floor. */
  const measureNatural = useCallback(() => {
    const inner = innerRef.current, body = bodyRef.current;
    if (!inner || !body) return;
    const wrapper = inner.closest('.react-flow__node') as HTMLElement | null;
    if (!wrapper) return;
    const cb = getComputedStyle(body);
    /* WIDTH ONLY (spec deviation, recorded in the slice B commit message):
       §2.4 also prescribes an intrinsic height re-measure, but a one-line
       label measures ~22px of stacked content (measured this session), which
       would make the text-card height floor min(141, 22) = 22 and AC8's
       "deliberate shrink stops at 141" unreachable — the ROUND S worst-case
       floor (queue at 131+10) would stop binding the moment a node carries an
       explicit size. The reload jerk §2.1 names is the WIDTH snap
       (naturalWRef.current === 0 → floor 200); the height axis keeps the
       AQ19c semantics (measured only while the wrapper has no explicit
       height, so a reloaded node floors at the class 141). */
    /* width: the content's natural single-line width + horizontal insets,
       exactly the AQ16 probe — set, read, restore, never leave it behind. */
    const prevW = body.style.width;
    body.style.width = 'max-content';
    const naturalW = body.scrollWidth;
    body.style.width = prevW;
    const sideIns = (parseFloat(cb.left) || 0) + (parseFloat(cb.right) || 0);
    if (naturalW > 0) naturalWRef.current = Math.ceil(naturalW + sideIns);
  }, []);
  /* P3-24 — classify a mount that arrives with an explicit height: if it
     equals the natural content height (±8px), the height IS a fit an earlier
     session's fitter wrote, so the two-way fit may own it (legacy boards heal
     without a persisted marker). naturalHeightOf reads the live layout and
     never touches the height, so nothing can paint; the unset-height measure
     it replaced was wrong on this tree — it shrank the fonts it measured
     (scale-coupled padding, measured probe5). */
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const inner = innerRef.current;
      if (!inner) return;
      const wrapper = inner.closest('.react-flow__node') as HTMLElement | null;
      if (!wrapper || !wrapper.style.height) return;
      const H = wrapper.offsetHeight;
      const body = bodyRef.current;
      if (!body) return;
      const natural = naturalHeightOf(body);
      if (natural === null) return;
      /* P3-21 — a note's natural is the CARD's (content + cardPadV); and a
         note still at the shape default (180x64) is a fresh note — a height
         no human chose — so the fitter owns it too. */
      const isNote = shape === 'note';
      const naturalCard = natural + (isNote ? notePadVOf(inner) : 0);
      if (Math.abs(H - naturalCard) <= 8 ||
          (isNote && H === SIZE_EXCEPTIONS.note.size.height)) autoFit.add(id);
    });
    return () => cancelAnimationFrame(raf);
  }, [id]);
  useEffect(() => {
    const inner = innerRef.current, body = bodyRef.current;
    if (!inner || !body) return;
    let raf = 0;
    const check = () => {
      const wrapper = inner.closest('.react-flow__node') as HTMLElement | null;
      if (!wrapper) return;
      // P3-24 — an explicit height is only ours to touch when autoFit holds
      // the id (written by this session's fitter, or classified at mount as
      // a legacy fit). A human resize deleted the id at onResizeStart: hands off.
      if (wrapper.style.height && !autoFit.has(id)) {
        /* ROUND BF §2.4 — the bail-out no longer discards the floors: the
           wrapper is sized, so measure the content INTRINSICALLY instead. */
        measureNatural();
        return;
      }
      /* The metric is the LAST CONTENT ELEMENT's bottom vs the body's bottom —
         scrollHeight misses glyph descenders (p/y paint below their line box
         with overflow:hidden, invisible to scroll metrics): Harvey's screenshot
         had "primary" sliced by exactly that — PLUS the title's internal clip
         (hiddenOf): a clipped title box ends above the body's bottom and the
         geometric check alone would false-negative "fits". */
      const kids = [...body.children].filter(c => (c as HTMLElement).offsetParent !== null);
      const last = kids[kids.length - 1];
      const titleEl = body.querySelector('.node-title, .lo-title') as HTMLElement | null;
      const hidden = titleEl ? hiddenOf(titleEl) : 0;
      const clipped = Math.max(
        last ? Math.ceil(last.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom + 2) : 0,
        hidden > 1 ? hidden : 0);
      /* P3-21 — NOTE FIT, both directions, from the CARD measurement
         (body content + the card's own vertical padding) through the
         existing both-directions writer. The generic paths below are
         wrong for a note: the 12px shrink gate would strand a grown
         note, and the band-ratio grow would ratchet it — a note's body
         carries no insets so bandRatio is 1 and every pass adds +4.
         The >1px delta guard plus onFit's own no-op bail bound writes. */
      if (shape === 'note' && wrapper.style.height) {
        /* The brief's formula names naturalHeightOf(body) as the content
           source; MEASURED DEVIATION (reported in the round notes): that
           helper reads a rect-based VISUAL extent. At scale 1 it still lands
           the fit 3px past the painted card, and the cause is the title
           element's +2.14px box overhang (100.14 read for 98 of content) —
           NOT the viewport: zoom only enters via hiddenOf's +2, a screen-px
           value the RF transform inflates. The body's own scrollHeight IS
           the layout-px content height the formula intends (98 exact for the
           five-line note), it is immune to the transform, and the body's
           min-height:100% resolves to auto (measured: body offsetHeight 20
           inside a 42px card), so the seed box cannot inflate it. */
        const natural = body.scrollHeight;
        if (natural > 0) {
          const target = Math.max(floors.h, Math.ceil(natural + notePadVOf(inner)));
          if (Math.abs(target - wrapper.offsetHeight) > 1) {
            if (d.__onFit) d.__onFit(id, target);
            else window.dispatchEvent(new CustomEvent('gobi:node-fit', {detail: {id, height: target}}));
          }
          return;
        }
      }
      if (clipped <= 0) {
        /* content fits: the current wrapper size IS this node's natural size —
           remembered as the resizer's floors (AQ19c/AQ19e). */
        naturalHRef.current = wrapper.offsetHeight;
        naturalWRef.current = wrapper.offsetWidth;
        /* P3-24 — two-way fit, only on a height the fitter itself owns (the
           autoFit check above bailed everyone else). naturalHeightOf reads the
           live layout and is only trustworthy HERE: when the content fits the
           box it is not hiding extent behind internal clipping. 12px of slack
           so a 1-2px font/metric wobble cannot oscillate. floors.h — anchored
           at the last FIT (naturalHRef above), never demoted by the shrink —
           is the deliberate floor (AQ19c: shrink stops at the fit's 141-class
           minimum, not at the scale-coupled compact fixed point). */
        if (wrapper.style.height) {
          const natural = naturalHeightOf(body);
          if (natural !== null && natural <= wrapper.offsetHeight - 12) {
            const target = Math.max(floors.h, Math.ceil(natural));
            if (d.__onFit) d.__onFit(id, target);
            else window.dispatchEvent(new CustomEvent('gobi:node-fit', {detail: {id, height: target}}));
          }
        }
        return;
      }
      /* PERCENT INSETS: the band is a fixed FRACTION of the node, so the node
         must grow by MORE than the clip — dividing by the band's height share
         (1 - topInset - bottomInset, read from the computed insets) converts
         the clip into the real node growth. Cylinders: clip / 0.45 ≈ 2.2x.
         AQ16 — WIDTH too: measure the text's natural single-line width
         (max-content probe) so a long title/sub widens the node instead of
         over-wrapping into a taller one. Capped at 340px (the cheatsheet cap)
         to keep boards tidy. */
      const cb = getComputedStyle(body);
      const topIns = parseFloat(cb.top) || 0;
      const botIns = parseFloat(cb.bottom) || 0;
      const nodeH = wrapper.offsetHeight;
      const bandRatio = nodeH > 0 ? Math.max(0.2, (nodeH - topIns - botIns) / nodeH) : 0.55;
      const grow = Math.ceil((clipped + 2) / bandRatio);
      const target = Math.ceil(nodeH + grow);
      // natural single-line width of the content
      body.style.width = 'max-content';
      const naturalW = body.scrollWidth;
      body.style.width = '';
      const sideIns = (parseFloat(cb.left) || 0) + (parseFloat(cb.right) || 0);
      const targetW = Math.min(340, Math.max(0, Math.ceil(naturalW + sideIns + 8)));
      naturalHRef.current = target;
      if (targetW) naturalWRef.current = targetW;
      autoFit.add(id); /* P3-24 — the height this fit is about to write is the fitter's own */
      if (d.__onGrow) d.__onGrow(id, target, targetW);
      else window.dispatchEvent(new CustomEvent('gobi:node-grow', {detail: {id, height: target, width: targetW}}));
    };
    const ro = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(check); });
    ro.observe(body);
    check();
    /* AQ15b — webfonts land AFTER first paint: the first check measured with
       fallback metrics and could clear a clip that the real font then recreates
       (Harvey's screenshot: sub half-sliced at 150px). The body box does not
       resize on a font swap, so the observer alone misses it — re-check when
       fonts settle and on a short settle ladder. */
    document.fonts?.ready.then(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(check); });
    /* fonts.loadingdone fires per webfont batch — a slow font landing at 2s+
       still triggers a re-check (Harvey's first-create clip). */
    document.fonts?.addEventListener?.('loadingdone', onFontDone);
    const timers = [60, 150, 400, 900, 2000].map(ms => window.setTimeout(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(check); }, ms));
    function onFontDone() { cancelAnimationFrame(raf); raf = requestAnimationFrame(check); }
    return () => {
      ro.disconnect(); cancelAnimationFrame(raf); timers.forEach(t => clearTimeout(t));
      document.fonts?.removeEventListener?.('loadingdone', onFontDone);
    };
  }, [id, d]);
  /* AQ16 — text edits (title/sub/metric) change the content WITHOUT resizing
     the body box, so the RO stays silent; re-run the grow check when data
     changes, and listen for the check's report at App level. */
  useEffect(() => {
    const inner = innerRef.current, body = bodyRef.current;
    if (!inner || !body) return;
    /* P3-21 — notes are out of this arm entirely: its over>0 metric reads a
       PHANTOM clip on every note (a note's body hugs its title, so
       last.bottom - body.bottom sits at ~0 and the +2 slack rounds to 2),
       and the arm then grows AND autoFit-adds a HUMAN-sized note, which the
       RO note fit then collapses to content height. The RO note branch
       owns both directions for notes. */
    if (shape === 'note') return;
    const wrapper = inner.closest('.react-flow__node') as HTMLElement | null;
    if (!wrapper) return;
    const kids = [...body.children].filter(c => (c as HTMLElement).offsetParent !== null);
    const last = kids[kids.length - 1];
    if (!last) return;
    /* same two-part metric as the RO check: geometric overflow PLUS the
       title's internal clip (hiddenOf) — the clipped title box ends above
       the body's bottom and the geometric part alone reads "fits". */
    const titleEl = body.querySelector('.node-title, .lo-title') as HTMLElement | null;
    const hidden = titleEl ? hiddenOf(titleEl) : 0;
    const over = Math.max(
      Math.ceil(last.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom + 2),
      hidden > 1 ? hidden : 0);
    if (over > 0) {
      /* P3-24 — the height this event is about to write is the fitter's own:
         grant membership so the shrink path can later lower it. Without this
         an event-grown node can grow forever and never shrink (measured
         probe 7: retype-short left the height frozen at 216 for 1s+). */
      autoFit.add(id);
      window.dispatchEvent(new CustomEvent('gobi:node-grow', {
        detail: {id, height: wrapper.offsetHeight + Math.ceil(over / 0.45) + 4},
      }));
      return;
    }
    /* P3-24 — no clip: the height may now be TOO TALL. Only a height the
       fitter itself owns (autoFit) may shrink; a user resize (id deleted at
       onResizeStart) or an unclassified explicit height stays untouched.
       naturalHeightOf reads the live layout (no height mutation, nothing
       can paint); 12px slack so a 1-2px wobble cannot oscillate. */
    if (!wrapper.style.height || !autoFit.has(id)) return;
    const H = wrapper.offsetHeight;
    const natural = naturalHeightOf(body);
    if (natural === null) return;
    /* floors stay anchored at the fit (AQ19c) — never demoted by a shrink */
    if (natural <= H - 12) {
      const target = Math.max(floors.h, Math.ceil(natural));
      if (d.__onFit) d.__onFit(id, target);
      else window.dispatchEvent(new CustomEvent('gobi:node-fit', {detail: {id, height: target}}));
    }
  }, [id, d?.title, d?.sub, d?.metric, d?.textStyle]);

  // Container shapes get React Flow's resize affordance when selected (C3).
  // React Flow writes width/height back into node.style, so the size persists.
  /* AQ19c — the floor is this node's MEASURED natural height when known
     (fresh-drop fit), falling back to the static worst-case NODE_MIN_H.
     Harvey: stretch → shrink-to-min must land on the fresh-drop size.
     ROUND BF — the derivation moved into `resizeFloorsFor` (per-class floors);
     this call site passes the same refs. */
  const floors = resizeFloorsFor(shape, naturalWRef.current, naturalHRef.current);
  /* LOCK-CHROME (t_63bd6f5d): the card no longer draws a padlock — a locked,
   * selected node shows one on the SELECTION chrome (LockChip in NodeChrome). */
  /* BADGE-ON-SELECT: review mode now allows sole selection (the desc badge
     reveals through it) — the resizer stays OFF there via the injected
     `__review` token (UNISURF-S4's "no resize handle can appear"). NOT the
     `readOnly` token: under the STALE lock the handles must stay on screen
     and the seam refuses the write (unisurf-lock-seam C2a's contract). */
  const resizer = selected && !(d as {__review?: boolean}).__review && !(d as any).__locked && RESIZABLE.has(shape) ? (
    <NodeResizer
      minWidth={floors.w}
      minHeight={floors.h}
      lineClassName="resize-line"
      handleClassName="resize-handle"
      /* ROUND BF §2.4 — re-measure the natural floors at DRAG START. Fires
         BEFORE any clamping, so the very first drag event clamps against the
         re-measured floor instead of the static class floor. Verified in the
         installed @xyflow/react: XYResizer.update() swaps the SHARED outer
         `params` object, and the active d3 gesture reads `params.boundaries`
         at every drag event, so a re-render between onResizeStart and the
         first drag event re-clamps mid-gesture. measureNatural only writes
         refs (no re-render by itself); the re-render comes from React Flow's
         own selection/dimension state updates at gesture start, and even on
         the same render the NEXT render (the first drag frame writes
         node.style) picks the refs up — by frame two the clamp is corrected,
         and for the text-card W axis the intrinsic measure at selection time
         (the §2.4 effect above) has already set the refs before the grip is
         even grabbed. */
      onResizeStart={() => { autoFit.delete(id); measureNatural(); }}
    />
  ) : null;

  // K5 — post-it chrome, applied ONLY to actor / note.
  const postit = POSTIT.has(shape) ? (
    <>
      <span className="ds-postit-fold" aria-hidden="true" />
      {d.icon && (
        <span className="ds-postit-mark" aria-hidden="true">
          <IconGlyph icon={d.icon} size={30} />
        </span>
      )}
    </>
  ) : null;

  /* ROUND ROTATE — the geometry rotation + the K5 tilt, ONE inline transform
     on the ROOT (never the wrapper: NodeWrapper overwrites style.transform,
     and the CSS `rotate` property would compose before the wrapper's
     translate and orbit the canvas origin). null at 0° keeps the style key
     off untouched nodes entirely. The four NodeHandles are DOM children, so
     their client rects rotate with this transform — but a DATA change never
     re-measures them, so App's rotation writer (useRotation) calls React
     Flow's updateNodeInternals after every write; without that call the
     handleBounds (and therefore every edge endpoint) stay at the unrotated
     port, which is exactly the "arrow does not follow the rotation" report. */
  /* ROUND ROTATE — the transform rides the SAME style object tsVars fills
     (extending the door's result, not adding a second read), so the exact
     `style={{'--nc': nc, ...tsVars}` literal every renderer uses is kept. */
  const rotT = rotateTransform(paintRotation(d as {rotation?: number; shape?: string}));
  if (rotT) (tsVars as Record<string, string>).transform = rotT;
  /* CHROME-ABOVE (t_31a9bec9, 2026-11-13): the rotate grip and the desc
     badge no longer mount in the node subtree — a node is ONE stacking
     context, so a higher-z neighbour covered them (measured red,
     unisurf-chrome-layer C1). Both now render in App's NodeChrome, a
     popover host in the browser's TOP LAYER, from the same local CSS. */

  /* INLINE-TITLE (t_cb9335df) — the in-place title editor for this kind.
     Armed two ways: the TITLE ELEMENT's own onDoubleClick (the handler lives
     on the title div itself, so a double-click on a handle, a resize grip or
     the desc badge — all SIBLINGS, never children of the title — cannot reach
     it; the handle keeps its auto-connect meaning), and App's F2 token
     `__editTitle`, render-injected into the selected node's data exactly like
     `__rotate` (never written into nodes state, never persisted). The commit
     writer `onCommitTitle` rides the same injection; an empty commit never
     reaches it (the caller reverts instead — a card with no title is not a
     valid state). TABLE nodes are out of scope by the card's own decision. */
  const [editTitle, setEditTitle] = useState(false);
  useEffect(() => { if ((d as any).__editTitle) setEditTitle(true); }, [(d as any).__editTitle]);
  const openTitleEdit = (e: React.MouseEvent) => {
    e.stopPropagation();
    /* Review/stale lock: `readOnly` is injected only while SELECTED, but a
       double-click can land on an unselected node too — the flow WRAPPER
       carries .ds-read-only for the whole lock, so the ancestor check covers
       the unselected case (the inert-editor hole). */
    if ((d as any).readOnly || e.currentTarget.closest('.ds-read-only')) return;
    setEditTitle(true);
  };
  const titleEdit = editTitle ? (
    <InlineTitle
      key={String((d as any).__editTitle ?? 'dbl')}
      value={d.title ?? ''}
      onCommit={v => { setEditTitle(false); if (v.trim()) (d as any).onCommitTitle?.(id, v); }}
      onCancel={() => setEditTitle(false)}
    />
  ) : null;
  /* EDIT-BALANCE (t_864a8e0c): while editing, the title ROW fills its layout
     band — .lo-title is a column-flex child that SHRINKS to the old title's
     text (Harvey's ~25px editor in a big circle) — stretched to 100% (a no-op
     for block rows), 80px floor. The CARD never reflows (W3): definite band. */
  const editRowStyle: React.CSSProperties | undefined = editTitle ? {position: 'relative', width: '100%', minWidth: 80} : undefined;

  if (shape === 'note') {
    return (
      <div
        className={`note-node${selected ? ' selected' : ''}`}
        style={{'--nc': nc, ...tsVars} as React.CSSProperties}
        ref={innerRef}
      >
        {resizer}
        <NodeHandles nodeId={id} />
        {postit}
        {/* ROUND V — the text lives in its own box so the root's border can stay
            unclipped: the four connect dots and, when selected, the four resize
            grips are centred ON that border. */}
        <div className="note-body" ref={bodyRef}>
          {d.kicker && <div className="node-kicker">{d.kicker}</div>}
          {d.title && (
            <div className="note-title" onDoubleClick={openTitleEdit} style={editRowStyle}>
              {d.title}
              {titleEdit}
            </div>
          )}
          {d.sub && <div className="node-sub">{d.sub}</div>}
        </div>
      </div>
    );
  }

  if (shape === 'group') {
    // K5: 44px header banner + a 32px circular icon badge overlapping above it.
    return (
      <div className={`group-node${selected ? ' selected' : ''}${d.icon ? ' has-badge' : ''}`} style={{'--nc': nc, ...tsVars} as React.CSSProperties}>
        {resizer}
        <NodeHandles nodeId={id} />
        <div className="group-head" aria-hidden="true" />
        {d.icon && (
          <span className="group-badge" aria-hidden="true"><IconGlyph icon={d.icon} size={16} /></span>
        )}
        <div className="group-label">
          <span>{d.title}</span>
          {d.sub && <small>{d.sub}</small>}
        </div>
      </div>
    );
  }

  // L3a: label-only body — one centered sentence, no kicker / sub / metric.
  if (d.body === 'label-only') {
    return (
      <div
        /* body-inset covers the label-only branch too — Harvey's screenshot was
           a label-only Decision with the text parked top-left, outside the
           diamond once the node grew. The .lo-body below must obey the band. */
        className={`node body-inset shape-${shape} label-only${selected ? ' selected' : ''}`}
        ref={innerRef}
        style={{'--nc': nc, ...tsVars} as React.CSSProperties}
      >
        {resizer}
        <NodeHandles nodeId={id} />
        <ShapeFrame shape={shape} plain={d.plainCylinder !== false} />
        {postit}
        <div className="node-body lo-body" ref={bodyRef}>
          <div className="lo-title" onDoubleClick={openTitleEdit} style={editRowStyle}>
            {d.icon && <span className="node-ico"><IconGlyph icon={d.icon} /></span>}
            <span>{d.title}</span>
            {titleEdit}
          </div>
          {d.sub && <div className="lo-sub">{d.sub}</div>}
        </div>
      </div>
    );
  }

  /* HARVEY 2026-10-14 — body-inset: every goblin shape's text lives inside a
     percent-inset band matched to that shape's silhouette (styles.css audit
     block). Tables/labels/notes keep their own layout. */
  return (
    <div ref={innerRef} className={`node body-inset shape-${shape}${selected ? ' selected' : ''}`} style={{'--nc': nc, ...tsVars} as React.CSSProperties}>
      {resizer}
      <NodeHandles nodeId={id} />
      <ShapeFrame shape={shape} plain={d.plainCylinder !== false} />
      {postit}
      <div className="node-body" ref={bodyRef}>
        {d.kicker && <div className="node-kicker">{d.kicker}</div>}
        <div className="node-title" onDoubleClick={openTitleEdit} style={editRowStyle}>
          {d.icon && <span className="node-ico"><IconGlyph icon={d.icon} /></span>}
          <span title={d.title}>{d.title}</span>
          {titleEdit}
        </div>
        {d.sub && <div className="node-sub">{d.sub}</div>}
        {d.metric && (
          <div className="node-metric">
            {d.metric}
            {d.metricUnit && <small>{d.metricUnit}</small>}
          </div>
        )}
      </div>
    </div>
  );
});

export default Node;
