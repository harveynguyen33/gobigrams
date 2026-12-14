/* P6 (t_d96961b5) — LANE GROUPS: `lane: N` on a group declaration turns the
 * top-level groups into ordered HORIZONTAL BANDS with a left owner rail
 * (label + colour, painted in the SVG door through data.lane → the scene's
 * laneRail). Declaring NO lane leaves every board byte-identical: the pass
 * returns null and the layered engine runs untouched.
 *
 * The layered pass runs INSIDE each band (direction LR — steps stay
 * left-to-right, exactly the plan's wording), so a band reuses the whole
 * Sugiyama engine on its own members; a CROSS-LANE edge leaves the source's
 * right face and gets exactly ONE vertical elbow — a single lane point at
 * (target centre x, source centre y) — through the same laneRoute stack.
 *
 * Structural misuse (a group without a lane when another has one, duplicate
 * values, a loose node) is refused by validateGobi with the offending line —
 * never a silent mix. The pass itself is pure geometry.
 */

import type {FlowNode, FlowEdge} from './model/flowTypes';
import {layoutDiagram} from './model/layout';
import {GROUP_TITLE_H} from './model/layoutConstants';
import type {GobiAst, GobiError} from './gobiTypes';

/** The owner rail's width: label + colour live in this strip. */
export const GOBI_LANE_RAIL = 100;
/** The group banner's compiled numbers (the layered pack's own). */
const PAD = 40;
const INNER = 24;
const TOP = GROUP_TITLE_H + INNER;
const BAND_GAP = 48;

const isGroup = (n: FlowNode) => (n.data as {shape?: string} | undefined)?.shape === 'group';

export type LaneShell = {
  nodes: FlowNode[];
  specs: Map<string, {lane?: number}>;
  edgeShells: FlowEdge[];
};

export function layoutLaneDoc(
  ast: GobiAst,
  build: LaneShell,
  notesOut: string[],
): {errors: GobiError[]; applied: boolean} | null {
  const nodes = build.nodes;
  const memberOf = new Map<string, string>();
  for (const s of ast.statements) if (s.kind === 'membership') for (const m of s.members) memberOf.set(m.id, s.group);
  const laneOf = new Map<string, number>();
  for (const n of nodes) {
    const lane = build.specs.get(n.id)?.lane;
    if (lane !== undefined) laneOf.set(n.id, lane);
  }
  /* no lane anywhere → not a lane board; the layered pass is byte-identical */
  if (!laneOf.size) return null;

  const groups = nodes.filter((n) => isGroup(n));
  const bands = [...laneOf.entries()]
    .map(([id, lane]) => ({id, lane, node: nodes.find((n) => n.id === id)!}))
    .sort((a, b) => a.lane - b.lane);

  /* a lane board is FULL-WIDTH bands: every node lives in one. */
  const loose = nodes.filter((n) => !isGroup(n) && !memberOf.has(n.id));
  const errors: GobiError[] = loose.map((n) => ({
    line: 0, col: 0,
    message: `lane: every node on a lane board belongs to a lane band — ${n.id} is loose; declare it inside a group with lane:`,
  }));
  if (errors.length) return {errors, applied: false};

  /* PER BAND — the layered pass runs INSIDE: LR members + internal edges. */
  let y = 0;
  let bandW = 0;
  const memberRel = new Map<string, {x: number; y: number}>();
  const bandBox = new Map<string, {x: number; y: number; w: number; h: number}>();
  const bandTop = new Map<string, number>();
  for (const band of bands) {
    const members = nodes.filter((n) => memberOf.get(n.id) === band.id);
    const ids = new Set(members.map((m) => m.id));
    const internal = build.edgeShells.filter((e) => ids.has(e.source) && ids.has(e.target));
    const placed = layoutDiagram(members, internal, {direction: 'LR'});
    let w = 0, h = 0;
    for (const m of members) {
      const p = placed.get(m.id) ?? {x: 0, y: 0};
      w = Math.max(w, p.x + (m.width as number));
      h = Math.max(h, p.y + (m.height as number));
    }
    bandTop.set(band.id, y);
    bandBox.set(band.id, {x: 0, y, w: GOBI_LANE_RAIL + PAD + w + PAD, h: TOP + h + PAD});
    bandW = Math.max(bandW, GOBI_LANE_RAIL + PAD + w + PAD);
    for (const m of members) {
      const p = placed.get(m.id) ?? {x: 0, y: 0};
      memberRel.set(m.id, {x: GOBI_LANE_RAIL + PAD + p.x, y: TOP + p.y});
    }
    y += TOP + h + PAD + BAND_GAP;
  }

  /* WRITE — bands as full-width rows (the widest band rules the width),
   * members parent-relative (React Flow), cross-band edges one elbow. */
  for (const band of bands) {
    const g = band.node;
    const box = bandBox.get(band.id)!;
    g.position = {x: 0, y: box.y};
    g.width = bandW;
    g.height = box.h;
    (g.data as {lane?: number}).lane = band.lane;
    for (const m of nodes.filter((n) => memberOf.get(n.id) === band.id)) {
      const rel = memberRel.get(m.id)!;
      m.parentId = band.id;
      m.position = {x: Math.round(rel.x), y: Math.round(rel.y)};
    }
  }
  const absOf = new Map<string, {x: number; y: number; w: number; h: number}>();
  const abs = (id: string): {x: number; y: number; w: number; h: number} => {
    const n = nodes.find((t) => t.id === id)!;
    const par = memberOf.get(id) ? abs(memberOf.get(id)!) : {x: 0, y: 0, w: 0, h: 0};
    return {x: par.x + (n.position?.x ?? 0), y: par.y + (n.position?.y ?? 0), w: n.width as number, h: n.height as number};
  };
  for (const n of nodes) absOf.set(n.id, abs(n.id));
  /* CROSS-BAND EDGES (t_e098e326 R1) — ONE vertical in the free space between
   * the two boxes, never through a neighbour; t sits BELOW s (bands stack
   * down). x-overlap: drop through the inter-band space on the target's
   * centre x (the horizontal rides s's bottom edge exactly like an org
   * connector); no overlap: leave s's facing face, cross at the mid of the
   * open gutter, enter t's facing face. laneRoute turns the single point into
   * that orthogonal chain — the bezier edgeRoute never sees a cross-band edge,
   * and the old point (target centre x, SOURCE centre y) is gone: it crossed
   * every box on the row and obstacleDetour rewrote + truncated the path
   * (measured: pay->tx died at y=213, 180px short of tx). */
  for (const e of build.edgeShells) {
    const s = absOf.get(e.source)!, t = absOf.get(e.target)!;
    if (memberOf.get(e.source) === memberOf.get(e.target)) {
      /* SAME-LANE EDGES (t_e098e326 R2) — flow along x: leave the facing
       * face, one straight run across the band's own gutter. The layered
       * pass lays members left-to-right, but the compiler stamps TB
       * bottom/top handles by default and edgeRoute answered with a bezier
       * that sagged 75px below the row with a control point ABOVE the
       * canvas (painted: C 645,-7.26). The one mid-gutter point hands the
       * route to laneRoute — the orthogonal chain — instead of the bezier. */
      const l2r = t.x + t.w / 2 > s.x + s.w / 2;
      e.sourceHandle = l2r ? 'right' : 'left';
      e.targetHandle = l2r ? 'left' : 'right';
      ((e.data as {lane?: {x: number; y: number}[]}).lane = []).push({
        x: l2r ? (s.x + s.w + t.x) / 2 : (t.x + t.w + s.x) / 2,
        y: s.y + s.h / 2,
      });
      continue;
    }
    const lane = (e.data as {lane?: {x: number; y: number}[]}).lane = [];
    if (t.x < s.x + s.w && s.x < t.x + t.w) {
      e.sourceHandle = 'bottom';
      e.targetHandle = 'top';
      /* unrounded: the anchors laneRoute derives are exact face centres — a
       * rounded point here left a 0.5px stub leg after the vertical. */
      lane.push({x: t.x + t.w / 2, y: s.y + s.h});
    } else if (t.x + t.w < s.x) {
      e.sourceHandle = 'left';
      e.targetHandle = 'right';
      lane.push({x: (t.x + t.w + s.x) / 2, y: t.y + t.h / 2});
    } else {
      e.sourceHandle = 'right';
      e.targetHandle = 'left';
      lane.push({x: (s.x + s.w + t.x) / 2, y: t.y + t.h / 2});
    }
  }
  notesOut.push(`note[gobi/lanes]  ${bands.length} bands stacked in lane order (${bands.map((b) => `lane:${b.lane} ${b.id}`).join(', ')})`);
  return {errors, applied: true};
}
