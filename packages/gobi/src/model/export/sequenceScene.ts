/* P5 (t_cf974fc2) — the SEQUENCE SCENE SYNTHESIS: doc.sequence → the export
 * input exportSvg already paints. NO second renderer: every piece of chrome
 * rides an EXISTING scene channel, in the mockup's own paint order
 * (chrome UNDER arrows):
 *
 *   lifelines / operand frames / activation bars / notes
 *     → shape-group nodes (`data.shape: 'group'`): the emitter paints them
 *       in the GROUPS stage (under every edge) with the app's own group
 *       language — dashed accent border + 7% tint + a small title row — and
 *       the obstacle pass already exempts groups, so arrows pierce the
 *       activation bar and cross lifelines the way the canvas draws groups.
 *       Their boxes join the scene bounds, so the tall lifelines size the
 *       viewBox honestly.
 *   message arrows
 *     → straight scene edges anchored at INVISIBLE anchor nodes: a logical
 *       group (type 'group', no data.shape) paints nothing (GROUP-LOGICAL)
 *       but stays in the byId/abs tables the routers read — a 4×4 box
 *       centred on (lifeline x, row y) makes a side handle anchor land ON
 *       the lifeline at the message's own row. Two fresh anchors per
 *       message mean no other box ever sits on an arrow's path, so the
 *       obstacle pass returns the route untouched.
 *   labels
 *     → the pinned labelOffset the label-anchor path already honours:
 *       midpoint − 12px vertically = the baseline 8px above the line.
 *
 * Everything here is a pure function of (doc, board) — the corpus pins the
 * bytes, and the same doc synthesises the same scene twice.
 */

import type {GobiDocument, GobiDocSequence} from '../../gobiTypes';
import type {BoardDoc} from '../boardDoc';
import {EDGE_DASH} from '../presets/basic';
import type {ExportEdge, ExportNode} from './exportSvg';

/** A synthesised group's common shape: the scene's group branch reads
 * data.shape, data.title and data.colorKey; the box comes from style. */
const group = (
  id: string, title: string, colorKey: string,
  x: number, y: number, w: number, h: number,
): ExportNode => ({
  id,
  type: 'goblin',
  position: {x, y},
  style: {width: w, height: h},
  data: {shape: 'group', title, colorKey},
} as unknown as ExportNode);

/** The INVISIBLE anchor: a logical group paints nothing but routes. */
const anchor = (id: string, x: number, y: number): ExportNode => ({
  id,
  type: 'group',
  position: {x: x - 2, y: y - 2},
  style: {width: 4, height: 4},
  data: {},
} as unknown as ExportNode);

export type SequenceScene = {
  nodes: ExportNode[];
  edges: ExportEdge[];
};

export function sequenceScene(doc: GobiDocument, board: BoardDoc, seq: GobiDocSequence): SequenceScene {
  const nodes: ExportNode[] = [];
  const edges: ExportEdge[] = [];

  /* The real actor headers — the board's own nodes, with TWO frame overrides
   * for the figure look (the doc kind stays 'actor'; the canvas is untouched):
   *  · the palette actor's text box reserves a 0.34-width rail for the person
   *    badge (RAIL_FRACTION) — sized for the 290px card. At the header's own
   *    132px the reserve would eat the box and the title would wrap per
   *    character. The sequence grammar's header is the mockup's plain labelled
   *    box, so the frame becomes the rail-less 'external' rect.
   *  · the factory tilt (data.rotate: -1) belongs to the architecture card;
   *    the mockup's headers are straight. */
  for (const n of board.nodes as unknown as (ExportNode & {data?: Record<string, unknown>})[]) {
    nodes.push({
      ...n,
      data: {...(n.data ?? {}), shape: 'external', rotate: 0},
    } as ExportNode);
  }

  /* chrome colour: an actor's own colourKey for its bar, slate for the
   * lifelines, amber for fragments (conditional logic), slate for notes. */
  const colorOf = new Map<string, string>(
    doc.nodes.map((n) => [n.id, n.color ?? 'cyan']),
  );

  for (const l of seq.lifelines) {
    nodes.push(group(`seq-ll-${l.id}`, '', 'slate', l.x - 2, l.top, 4, l.bottom - l.top));
  }
  for (const b of seq.bars) {
    nodes.push(group(b.id, '', colorOf.get(b.actor) ?? 'cyan', b.x - b.w / 2, b.top, b.w, b.bottom - b.top));
  }
  for (const f of seq.frames) {
    /* ONE group per fragment, spanning every operand — the UML reading: a
     * frame is one box, and its operand boundaries are DIVIDER LINES inside
     * it. (Splitting a frame into one box per operand painted two adjacent
     * rectangles whose shared border doubled up and whose titles both sat at
     * a box's top-left, so an `else` read as a separate step instead of the
     * second operand of the same `alt`.) */
    const w = f.x1 - f.x0;
    nodes.push(group(f.id, `${f.op} "${f.label}"`, 'amber', f.x0, f.top, w, f.bottom - f.top));
    f.dividers.forEach((d, i) => {
      /* the divider: a dashed straight edge between two invisible anchors at
       * the frame's two borders, label pinned near the LEFT end (the guard
       * belongs under the frame's leading edge, not at the midline). */
      const sId = `seq-div-${f.id}-${i + 1}-s`;
      const tId = `seq-div-${f.id}-${i + 1}-t`;
      nodes.push(anchor(sId, f.x0 + 1, d.y));
      nodes.push(anchor(tId, f.x1 - 1, d.y));
      const guard = d.label === 'else' ? 'else' : `else "${d.label}"`;
      edges.push({
        id: `seq-div-${f.id}-${i + 1}`,
        source: sId,
        target: tId,
        sourceHandle: 'right',
        targetHandle: 'left',
        type: 'straight',
        label: guard,
        style: {strokeDasharray: EDGE_DASH.dashed},
        data: {markerEndKind: 'none', labelOffset: {x: -(w / 2 - 70), y: -8}, labelPinned: true},
      } as unknown as ExportEdge);
    });
  }
  for (const n of seq.notes) {
    nodes.push(group(n.id, n.text, 'slate', n.x, n.y, n.w, n.h));
  }

  /* message arrows: two fresh invisible anchors + one straight edge. */
  const edgeById = new Map(doc.edges.map((e) => [e.id, e]));
  for (const m of seq.messages) {
    const src = edgeById.get(m.id);
    if (!src) continue;
    const self = src.from === src.to;
    const sId = `seq-anch-${m.id}-s`;
    const tId = `seq-anch-${m.id}-t`;
    nodes.push(anchor(sId, m.x1, m.y));
    nodes.push(anchor(tId, m.x2, m.y));
    const forward = m.x2 >= m.x1;
    const dash = src.dash !== 'solid' ? (EDGE_DASH[src.dash] ?? undefined) : undefined;
    edges.push({
      id: `seq-edge-${m.id}`,
      source: sId,
      target: tId,
      /* the anchors straddle the lifeline, so the side handles aim inward */
      sourceHandle: forward ? 'right' : 'left',
      targetHandle: forward ? 'left' : 'right',
      type: 'straight',
      label: src.label ?? undefined,
      ...(dash ? {style: {strokeDasharray: dash}} : {}),
      data: {
        labelOffset: {x: 0, y: -12},
        labelPinned: true,
        /* a self-message's loop rides the lane router: travel right, drop
         * ROW_H·0.6, return — the one route the straight path cannot make. */
        ...(self ? {lane: [{x: m.x1 + 60, y: m.y + 31.2}]} : {}),
      },
    } as unknown as ExportEdge);
  }

  return {nodes, edges};
}
