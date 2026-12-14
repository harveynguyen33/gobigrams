/* GOBI-CONNECT (task t_c911fabb) — THE HEADLESS ROUTE.
 *
 * WHY THIS FILE EXISTS. `exportScene` routes an edge through the live clone's
 * own SVG path when a DOM element is present (`measurer.edgePath`), and fell to
 * `stubEdgePath` otherwise — literally centre-to-centre. The headless doors
 * (`scripts/gobi-render.mjs`, the blog fence, the /embed route, any export with
 * no mounted canvas) have no element, so EVERY edge there was a segment from
 * one box centre to the other: the arrowhead landed in the middle of the target
 * and the line ran across both boxes' text. Measured on the sample document:
 * `M 95,47.5 L 435,47.5` where the boxes are `0..190` and `340..530`.
 *
 * So the fallback now derives the REAL route from geometry the board already
 * carries — each edge's `sourceHandle`/`targetHandle` (the four midpoint ids the
 * canvas ships) and each node's absolute box — and hands it to the path
 * generators `GoblinEdge` uses (`getBezierPath` / `getSmoothStepPath` /
 * `getStraightPath`). CORE-STEP1: those now come from `src/gobi/paths.ts`, the
 * local attributed copy of @xyflow/system's generators — byte-identical output
 * to the library is PROVEN (round-gobi-core-decouple P2, >= 1000 randomized
 * cases, max deviation <= 0.001 px), so there is still no second curve
 * implementation here: the generator that paints the canvas and the generator
 * that paints the file emit the same `d` for the same geometry.
 *
 * WHAT IT DELIBERATELY DOES NOT DO. A dragged bend (`data.bendX`/`bendY`) is
 * not replayed: the bend routes live in `edgeBend.ts`, they need both
 * coordinates AND `App`'s axis decision, and a bend only exists after a pointer
 * gesture on a mounted canvas — a board that carries one is exported from that
 * canvas, where the measurer reads the painted path. Unknown/compound handle
 * ids (the ERD column handles `right_rel_o_id`…) return null, and the caller
 * keeps its own stub: a wrong guess would be worse than the honest fallback.
 */

import {getBezierPath, getSmoothStepPath, getStraightPath, Position} from '../../paths';
import {type Side4} from '../edgeBend';

export type RouteBox = {x: number; y: number; w: number; h: number;
  /** P1-ROUTING (t_87028cdf): the table's column rows' centre y, from the box
   *  top — where the canvas paints each rel handle. Absent for non-tables. */
  relRowY?: number[]};

export type RoutedPath = {
  d: string;
  /** The anchors themselves, in the path's own coordinate space — the caller
   *  derives the edge label from them, exactly as it does from a measured
   *  route's endpoints. */
  start: {x: number; y: number};
  end: {x: number; y: number};
  /** ERD-CARDINALITY — a self-loop's label point. The start/end midpoint is
   *  INSIDE the node box; a loop routes the label to a clear rail instead. */
  label?: {x: number; y: number};
};

/** The edge fields the route reads (a structural subset of `ExportEdge`, so
 *  this module stays independent of the emitter's own types). */
export type RouteEdge = {
  type?: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  data?: Record<string, unknown> | null;
};

const POSITION: Record<Side4, Position> = {
  left: Position.Left,
  right: Position.Right,
  top: Position.Top,
  bottom: Position.Bottom,
};

/** The point a connector leaves the box from: the MIDDLE of that side, ON the
 *  border. This is the anchor the canvas paints its handle at, and React Flow's
 *  own `getHandlePosition` measures to the same border. */
export function handleAnchor(b: RouteBox, side: Side4): {x: number; y: number} {
  switch (side) {
    case 'right': return {x: b.x + b.w, y: b.y + b.h / 2};
    case 'left': return {x: b.x, y: b.y + b.h / 2};
    case 'top': return {x: b.x + b.w / 2, y: b.y};
    case 'bottom': return {x: b.x + b.w / 2, y: b.y + b.h};
  }
}

/** The kind selector `GoblinEdge` applies: the stored `data.shape` first (that
 *  is what the inspector writes), the edge's own `type` as the legacy fallback,
 *  and `goblinEdge` IS the bezier kind (`makeEdge` maps path 'bezier' → it). */
function kindOf(e: RouteEdge): string {
  const shape = e.data ? e.data.shape : undefined;
  const kind = typeof shape === 'string' && shape ? shape : e.type;
  /* `goblinEdge` is `makeEdge`'s id for path 'bezier', and `custom` is the
     legacy alias the inspector still maps to it — both are the curved kind. */
  if (!kind || kind === 'goblinEdge' || kind === 'custom') return 'bezier';
  return kind;
}

/**
 * The route the canvas would draw for this edge, from model geometry alone.
 * Returns null when either handle is missing or not one of the four midpoint
 * ids — the caller then keeps its own stub.
 */
const relColumnIndex = (h: string | null | undefined): number | null => {
  const m = typeof h === 'string' ? /_(c\d+)$/.exec(h) : null;
  if (!m) return null;
  const i = Number(m[1].slice(1)) - 1;
  return i >= 0 ? i : null;
};

/** P1-ROUTING (t_87028cdf): a table rel handle anchors at ITS COLUMN's row —
 *  where the canvas paints the handle — not the side midpoint. */
const relAnchor = (b: RouteBox, h: string | null | undefined, side: Side4): {x: number; y: number} => {
  const i = relColumnIndex(h);
  const y = i !== null && b.relRowY?.[i] != null ? b.y + b.relRowY[i] : null;
  if (y === null) return handleAnchor(b, side);
  return {x: side === 'left' ? b.x : side === 'right' ? b.x + b.w : b.x + b.w / 2, y};
};

export function edgeRoute(e: RouteEdge, src: RouteBox, tgt: RouteBox): RoutedPath | null {
  const sh = e.sourceHandle, th = e.targetHandle;
  /* P1-ROUTING (t_87028cdf): rel ids ARE side4s once sideOfHandle translates
   * them (`right_rel_c1` -> right) — rejecting them here kept every table edge
   * on the centre-to-centre stub. The side4 precondition is now a SUPERSET of
   * the old one, so every previously-routed edge routes byte-identically. */
  const ss = sideOfHandle(sh), ts = sideOfHandle(th);
  if (!ss || !ts) return null;
  const start = relAnchor(src, sh, ss);
  const end = relAnchor(tgt, th, ts);
  const opts = {
    sourceX: start.x, sourceY: start.y, sourcePosition: POSITION[ss],
    targetX: end.x, targetY: end.y, targetPosition: POSITION[ts],
  };
  const kind = kindOf(e);
  /* The two radii are GoblinEdge's own (0 for the sharp `step`, 12 for
     `smoothstep`); `stepPosition` stays undefined so the generator's own 0.5
     applies exactly as it does on the canvas. */
  let d: string;
  if (kind === 'straight') {
    [d] = getStraightPath(opts);
  } else if (kind === 'step') {
    [d] = getSmoothStepPath({...opts, borderRadius: 0});
  } else if (kind === 'smoothstep') {
    [d] = getSmoothStepPath({...opts, borderRadius: 12});
  } else {
    [d] = getBezierPath(opts);
  }
  return {d, start, end};
}

/* ------------------------------------------------- ERD-CARDINALITY (self) */

/** The side a handle id names, including the table node's compound ids
 *  (`left_rel_c2`, `right_rel_c1`, `target_rel_0_c3`). A table renders no
 *  generic side handles, so the adapter translates BEFORE this reads one. */
export function sideOfHandle(h: string | null | undefined): Side4 | null {
  if (['left', 'right', 'top', 'bottom'].includes(h!)) return h as Side4;
  return h && h.startsWith('left_rel_') ? 'left' : h && h.startsWith('right_rel_') ? 'right' : null;
}

/** The marker kind an edge end declares (a CrowFoot word, or the RF arrow
 *  sentinels). Shared by the scene builder and the emitted glyph picker. */
export function markerKindOf(m: unknown): string | undefined {
  const t = m && typeof m === 'object' ? (m as {type?: unknown}).type : undefined;
  return typeof t === 'string' && t ? t : undefined;
}

const n2 = (v: number) => Math.round(v * 100) / 100;
const LOOP_GAP = 36;
/* SELF-LOOP BOW (t_0405002f) — rungs tried per rail, preferred rail first. The
 * corpus lays nodes 24px apart, so LOOP_GAP=36 bows can never clear a packed
 * neighbour; 18 (half-gap) and 12 (floor) are the retreat rungs. */
const LOOP_LADDER = [LOOP_GAP, LOOP_GAP / 2, 12];
/* SELFLOOP-OCCUPANCY (t_43cb13eb) — the candidate side pairs swept AFTER the
 * handle's own pair has failed its whole ladder, ordered by port occupancy. */
const LOOP_PAIRS: [Side4, Side4][] = [
  ['left', 'right'], ['top', 'bottom'], ['left', 'top'],
  ['right', 'top'], ['left', 'bottom'], ['right', 'bottom'],
];

/** The occupancy context a caller can hand the bow: `busy` lists the sides of
 *  THIS node that already carry another edge's handle (a busy port is not a
 *  free anchor), `segs` holds the other edges' flattened routes (a bow may not
 *  touch one — a shared anchor counts, which is exactly the a->b defect). */
export type LoopAvoid = {busy?: Side4[]; segs?: {x: number; y: number}[][]};

/** An axis-aligned segment's OPEN interior crossing a box — a border touch is
 * clear, matching the acceptance probe's INSET semantics. */
const segHits = (p: {x: number; y: number}, q: {x: number; y: number}, o: RouteBox): boolean => {
  const v = p.x === q.x;
  const lo = v ? Math.min(p.y, q.y) : Math.min(p.x, q.x);
  const hi = v ? Math.max(p.y, q.y) : Math.max(p.x, q.x);
  const cross = v ? p.x : p.y;
  return v
    ? cross > o.x && cross < o.x + o.w && hi > o.y && lo < o.y + o.h
    : cross > o.y && cross < o.y + o.h && hi > o.x && lo < o.x + o.w;
};

/** Inclusive segment x segment test (CLRS form): proper crossings, plus the
 * degenerate cases — a shared endpoint or a collinear OVERLAP counts (a bow
 * anchoring where another edge anchors IS the crossing this module exists to
 * avoid), while collinear segments that merely share a line do not. */
export function segsCross(
  p1: {x: number; y: number}, p2: {x: number; y: number},
  q1: {x: number; y: number}, q2: {x: number; y: number},
): boolean {
  const ccw = (a: {x: number; y: number}, b: {x: number; y: number}, c: {x: number; y: number}) =>
    (c.y - a.y) * (b.x - a.x) - (b.y - a.y) * (c.x - a.x);
  const on = (a: {x: number; y: number}, b: {x: number; y: number}, c: {x: number; y: number}) =>
    c.x >= Math.min(a.x, b.x) && c.x <= Math.max(a.x, b.x) &&
    c.y >= Math.min(a.y, b.y) && c.y <= Math.max(a.y, b.y);
  const d1 = ccw(q1, q2, p1), d2 = ccw(q1, q2, p2), d3 = ccw(p1, p2, q1), d4 = ccw(p1, p2, q2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  if (d1 === 0 && on(q1, q2, p1)) return true;
  if (d2 === 0 && on(q1, q2, p2)) return true;
  if (d3 === 0 && on(p1, p2, q1)) return true;
  if (d4 === 0 && on(p1, p2, q2)) return true;
  return false;
}

/** Flattens an absolute M/L/C/Q path into a polyline (24 samples per curve) —
 * the exporter feeds other edges' routes through this so the bow can test
 * against them. Unparsable commands are skipped, not thrown: a coarse
 * polyline only ever makes the test MISS a graze, never invent one. */
export function flattenRoutePts(d: string): {x: number; y: number}[] {
  const pts: {x: number; y: number}[] = [];
  let cur = {x: 0, y: 0};
  for (const t of d.match(/[MLCQ][^MLCQ]*/g) ?? []) {
    const n = (t.slice(1).match(/[-.\d]+/g) ?? []).map(Number);
    if (t[0] === 'M' || t[0] === 'L') {
      for (let i = 0; i + 1 < n.length; i += 2) { cur = {x: n[i], y: n[i + 1]}; pts.push(cur); }
    } else if (t[0] === 'C' || t[0] === 'Q') {
      const k = t[0] === 'C' ? 6 : 4;
      for (let i = 0; i + k - 1 < n.length; i += k) {
        const c = n.slice(i, i + k), p2 = {x: c[k - 2], y: c[k - 1]};
        for (let s = 1; s <= 24; s++) {
          const u = s / 24, v = 1 - u;
          pts.push(t[0] === 'C'
            ? {x: v * v * v * cur.x + 3 * v * v * u * c[0] + 3 * v * u * u * c[2] + u * u * u * p2.x,
               y: v * v * v * cur.y + 3 * v * v * u * c[1] + 3 * v * u * u * c[3] + u * u * u * p2.y}
            : {x: v * v * cur.x + 2 * v * u * c[0] + u * u * p2.x,
               y: v * v * cur.y + 2 * v * u * c[1] + u * u * p2.y});
        }
        cur = p2;
      }
    }
  }
  return pts;
}

/**
 * A self-edge's route: a rectangular detour OUTSIDE the node box, never a
 * line through it. `variant` 0/1 picks the two bow directions (up/down for a
 * left/right anchor pair, right/left for a top/bottom pair), so two self-edges
 * between the same node are two distinct visible loops. The label rides the
 * outer rail, clear of the box, and is returned on `label` because the
 * start/end midpoint would sit inside it.
 *
 * SELFLOOP-OCCUPANCY (t_43cb13eb): the handle pair keeps priority
 * across the whole gap ladder, but when `avoid` is given and every rung of it
 * is blocked, the OTHER side pairs are swept widest-rung-first, ordered by how
 * many of their sides already carry another edge's handle (busy first out).
 * A bow is blocked by any other node's box, the node's OWN box (this is what
 * makes a mixed top/right rail legal while its mirror would paint through the
 * body), or — with `avoid.segs` — any touch of another edge's route.
 */
export function selfLoopRoute(
  b: RouteBox, sh: string | null | undefined, th: string | null | undefined, variant = 0,
  obstacles?: RouteBox[],
  avoid?: LoopAvoid,
): RoutedPath | null {
  const ss = sideOfHandle(sh), ts = sideOfHandle(th);
  if (!ss || !ts) return null;
  /* One bow for the side pair (`ss` out of `A`, `ts` out of `B`) at gap `g`:
   * stubs out of the anchors, one rail across (up/down for a left/right pair,
   * right/left for a top/bottom pair). A mixed pair keeps the historical
   * zero-stub geometry at B — its rail lands on B's stub line, which reads as
   * the corner detour. The label rides the rail. Duplicate points collapse so
   * a zero-length stub never prints a doubled `L`. */
  const bow = (ss: Side4, ts: Side4, first: boolean, g: number):
    {p: {x: number; y: number}[]; label: {x: number; y: number}} => {
    const A = handleAnchor(b, ss), B = handleAnchor(b, ts);
    const p: {x: number; y: number}[] = [A];
    let label: {x: number; y: number};
    if (ss === 'left' || ss === 'right') {
      const xa = A.x + (ss === 'right' ? g : -g);
      const xb = B.x + (ts === 'right' ? g : ts === 'left' ? -g : 0);
      const railY = first ? b.y - g : b.y + b.h + g;
      p.push({x: xa, y: A.y}, {x: xa, y: railY}, {x: xb, y: railY}, {x: xb, y: B.y});
      label = {x: (xa + xb) / 2, y: railY};
    } else {
      const ya = A.y + (ss === 'bottom' ? g : -g);
      const yb = B.y + (ts === 'bottom' ? g : ts === 'top' ? -g : 0);
      const railX = first ? b.x + b.w + g : b.x - g;
      p.push({x: A.x, y: ya}, {x: railX, y: ya}, {x: railX, y: yb}, {x: B.x, y: yb});
      label = {x: railX, y: (ya + yb) / 2};
    }
    p.push(B);
    return {p: p.filter((q, i) => i === 0 || q.x !== p[i - 1].x || q.y !== p[i - 1].y), label};
  };
  const blocked = (c: {p: {x: number; y: number}[]}) =>
    [b, ...(obstacles ?? [])].some((o) => c.p.some((q, i) => i > 0 && segHits(c.p[i - 1], q, o)))
    || !!avoid?.segs?.some((line) => {
      for (let i = 1; i < c.p.length; i++) for (let j = 1; j < line.length; j++)
        if (segsCross(c.p[i - 1], c.p[i], line[j - 1], line[j])) return true;
      return false;
    });
  const pref = variant % 2 === 0;
  const rails = pref ? [true, false] : [false, true];
  let win: {p: {x: number; y: number}[]; label: {x: number; y: number}} | undefined;
  const ladder = (s1: Side4, s2: Side4) => {
    for (const g of LOOP_LADDER) for (const first of rails) {
      const c = bow(s1, s2, first, g);
      if (!blocked(c)) { win = c; return true; }
    }
    return false;
  };
  if (!ladder(ss, ts) && avoid) {
    const busy = avoid.busy ?? [];
    const others = LOOP_PAIRS.filter(([s1, s2]) => !(s1 === ss && s2 === ts))
      .map((pr) => ({pr, n: pr.reduce((acc, s) => acc + (busy.includes(s) ? 1 : 0), 0)}))
      .sort((x, y) => x.n - y.n); /* stable: equal occupancy keeps LOOP_PAIRS order */
    sweep: for (const g of LOOP_LADDER) for (const {pr} of others) for (const first of rails) {
      const c = bow(pr[0], pr[1], first, g);
      if (!blocked(c)) { win = c; break sweep; }
    }
  }
  const {p, label} = win ?? bow(ss, ts, pref, LOOP_GAP);
  const d = p.map((q, i) => `${i ? 'L' : 'M'} ${n2(q.x)},${n2(q.y)}`).join(' ');
  return {d, start: handleAnchor(b, ss), end: handleAnchor(b, ts), label};
}

/* ------------------------------------------------- P1 DUMMY RANKS (t_87028cdf) */

/** A long edge's route through the lane the layout assigned it (`data.lane`,
 *  the compiler's per-gap cut points — internal, never in the language). The
 *  chain is orthogonal: the across move happens INSIDE each empty gap, the
 *  between-gap run happens at the lane's across coordinate, so the edge never
 *  crosses a rank that holds nodes. LR layout records {x: cut, y: across}; TB
 *  records {x: across, y: cut} — the gap axis is detected geometrically. */
export function laneRoute(e: RouteEdge, src: RouteBox, tgt: RouteBox): RoutedPath | null {
  const lane = e.data ? e.data.lane : undefined;
  const pts = Array.isArray(lane) ? lane : [];
  if (!pts.length || !pts.every((p) => p && typeof p.x === 'number' && typeof p.y === 'number')) return null;
  const ss = sideOfHandle(e.sourceHandle), ts = sideOfHandle(e.targetHandle);
  if (!ss || !ts) return null;
  const start = relAnchor(src, e.sourceHandle, ss);
  const end = relAnchor(tgt, e.targetHandle, ts);
  const inSpan = (v: number, a: number, b: number) => v > Math.min(a, b) && v < Math.max(a, b);
  const axis = inSpan(pts[0].x, src.x + src.w, tgt.x) ? 'x'
    : inSpan(pts[0].y, src.y + src.h, tgt.y) ? 'y'
      : Math.abs(end.x - start.x) >= Math.abs(end.y - start.y) ? 'x' : 'y';
  const isX = axis === 'x';
  const mk = (along: number, across: number): {x: number; y: number} =>
    isX ? {x: along, y: across} : {x: across, y: along};
  const alongOf = (q: {x: number; y: number}) => (isX ? q.x : q.y);
  const acrossOf = (q: {x: number; y: number}) => (isX ? q.y : q.x);
  const p: {x: number; y: number}[] = [start];
  let across = acrossOf(start);
  for (const q of pts) {
    p.push(mk(alongOf(q), across), mk(alongOf(q), acrossOf(q)));
    across = acrossOf(q);
  }
  p.push(mk(alongOf(end), across), end);
  const d = p.filter((q, i) => i === 0 || q.x !== p[i - 1].x || q.y !== p[i - 1].y)
    .map((q, i) => `${i ? 'L' : 'M'} ${n2(q.x)},${n2(q.y)}`).join(' ');
  return {d, start, end};
}
