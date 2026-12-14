import type {FlowNode, FlowEdge} from './flowTypes';
import type {LayoutDirection, LayoutOptions, LayoutSpacing, LayoutWrap} from './layout';
import {DEFAULT_NODE_H, DEFAULT_NODE_W} from './layoutConstants';
import {edgeRoute, laneRoute, type RouteBox, type RouteEdge} from './export/edgeRoute';
import {obstacleDetour} from './export/obstacle';
import {detourEdgeHandles, handlePoint} from '../gobiLayout';
import {getBezierPath, Position} from '../paths';

/**
 * P3 — the shape directives (t_8bcd8886), logic REPLACED by P3-REPAIR
 * (t_b57828d8, 2026-12-09). Two pure pieces, both no-ops when the document
 * speaks no key:
 *
 *  - `resolveWrap` — `aspect <ratio>` resolves BEFORE layout runs. It
 *    enumerates (rows R in 1..ceil(n/2)) × the fixed spacing ladder through
 *    rows-mode runs MEASURED WITH their lane points and keeps the VALID
 *    candidate — no node-box overlap, no edge through a non-endpoint node
 *    (the review's INV-1) — whose ratio is closest to the target. No valid
 *    candidate: R=1 at the input spacing (the write-nothing contract). When
 *    even the best valid candidate misses the target or the band by more
 *    than ASPECT_TOLERANCE, an advisory `note[...]` rides out on
 *    `opts.notes` (R5, the metricsCoverageNote channel shape) — never an
 *    error, never a silent miss.
 *  - `rankFolds` + `applyFold` — the FOLD (REPAIR-2 T2, t_9a8d3e89): split
 *    the finished layer sequence into R contiguous chunks (sizes as equal
 *    as possible) and translate each rigidly with the existing gutter;
 *    empty layers ride with their chunk so the P1 lane cuts stay on the
 *    right chunk. rankFolds returns EVERY candidate that helps, best ratio
 *    distance first (stable in candidate order for determinism); applyFold
 *    mutates. The caller scores the ranked grid per-candidate and keeps the
 *    best CLEAN one — the all-or-nothing unfold gate is gone. REPAIR D1:
 *    the old bookkeeping scored maxAlong/sumAcross — true only for LR, where chunks
 *    stack on Y; on TB they stack on X and that fraction is the RECIPROCAL
 *    of the real ratio, so `rows:4` on an already-in-band TB board scored
 *    1.035 as 7.347 and folded it into a 4790×652 wall. The score is now the
 *    direction-true translated ratio, and a candidate ranks only when
 *    it HELPS: in the band and no worse than the unfolded layout (explicit
 *    rows included — a fold that cannot help is a no-op, not a regression).
 *  - `wrapViolations` — one geometry approximation shared by the aspect
 *    search and layout.ts's fold fallback: pairwise box overlap plus sampled
 *    edge polylines (source centre → lane cuts → target centre) crossing a
 *    non-endpoint node box. Deliberately approximate and cheap; the
 *    acceptance probe (research/probes/edge-vs-node.py, rendered SVG) stays
 *    the ground truth.
 */

/* P3 stage 1 — the fixed spacing ladder (tune the gap pair FIRST, then wrap;
 * the resolution order is briefed, not searched). The gaps move, the card
 * pitch and the algorithm's structure do not. */
export const ASPECT_LAYER_SCALES = [0.5, 0.75, 1, 1.5, 2];
export const ASPECT_SPREAD_SCALES = [1, 1.5, 2, 3, 4];

/* P3-REPAIR — the shape band from the brief and its decision constants. */
const BAND = {lo: 0.8, hi: 1.6};
const BAND_MID = 1.2;
const ASPECT_TOLERANCE = 0.15;

type RunLayout = (nodes: FlowNode[], edges: FlowEdge[], opts: LayoutOptions) => Map<string, {x: number; y: number}>;

/** Shared INV-1/overlap gate over FINAL geometry (see header).
 *  Routes every edge through the SAME stack the render paints —
 *  laneRoute/edgeRoute + obstacleDetour — then flattens the resulting `d`
 *  exactly as the acceptance probe samples it (4px lines, 160-step beziers,
 *  3px box inset). Returns node-node overlap count + one hit per edge whose
 *  painted path crosses a non-endpoint box. */
export function wrapViolations(
  participants: FlowNode[],
  edges: FlowEdge[],
  pos: Map<string, {x: number; y: number}>,
  lanes: Map<string, {x: number; y: number}[]>,
  width: (n: FlowNode) => number,
  height: (n: FlowNode) => number,
): number {
  const boxes: RouteBox[] = participants.map(nd => {
    const p = pos.get(nd.id)!;
    return {x: p.x, y: p.y, w: width(nd), h: height(nd)};
  });
  const boxOf = new Map(participants.map((nd, i) => [nd.id, boxes[i]]));
  let bad = 0;
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 3 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 3) bad++;
  }
  const side = (b: RouteBox, o: RouteBox): string => {
    const dx = o.x + o.w / 2 - (b.x + b.w / 2), dy = o.y + o.h / 2 - (b.y + b.h / 2);
    return Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'bottom' : 'top');
  };
  /* REPAIR D2: the compiler routes handle pairs in TWO passes over placed
   * boxes — routeEdgeHandles (dominant axis, mirrored by `side`) then
   * detourEdgeHandles, which flips a pair whose bezier crosses a body. A
   * back-edge's `top` exit comes from THAT second pass (o-stress e13); checking
   * the quadrant pair alone flags a crossing the real render fixes. Run the
   * REAL detourEdgeHandles on throwaway clones — never the compiler's edges,
   * whose handles are the doc's single source of truth. */
  const SIDE: Record<string, Position> = {
    left: Position.Left, right: Position.Right, top: Position.Top, bottom: Position.Bottom,
  };
  const bezNums = (s: RouteBox, t: RouteBox, sh: string, th: string): number[] | null => {
    const sp = handlePoint(s, sh), tp = handlePoint(t, th);
    const d = getBezierPath({
      sourceX: sp.x, sourceY: sp.y, targetX: tp.x, targetY: tp.y,
      sourcePosition: SIDE[sh] ?? Position.Right, targetPosition: SIDE[th] ?? Position.Left,
    })[0];
    const nums = (d.match(/-?[\d.]+/g) ?? []).map(Number);
    return nums.length === 8 ? nums : null;
  };
  const shells = edges.map((e) => {
    const bs = boxOf.get(e.source), bt = boxOf.get(e.target);
    return bs && bt
      ? {...e, sourceHandle: side(bs, bt), targetHandle: side(bt, bs)}
      : {...e};
  });
  detourEdgeHandles(participants, shells, boxOf, bezNums);
  const inside = (p: {x: number; y: number}, s: RouteBox, t: RouteBox) =>
    boxes.some(b => b !== s && b !== t && b.x + 3 < p.x && p.x < b.x + b.w - 3 && b.y + 3 < p.y && p.y < b.y + b.h - 3);
  for (let k = 0; k < edges.length; k++) {
    const e = edges[k], sh = shells[k];
    const s = boxOf.get(e.source), t = boxOf.get(e.target);
    if (!s || !t) continue;
    const pts = lanes.get(e.id);
    const re: RouteEdge = pts && pts.length
      ? {sourceHandle: sh.sourceHandle, targetHandle: sh.targetHandle, data: {lane: pts}}
      : {sourceHandle: sh.sourceHandle, targetHandle: sh.targetHandle};
    const route = laneRoute(re, s, t) ?? edgeRoute(re, s, t);
    if (!route) continue;
    const det = obstacleDetour(route, {boxes: boxes.filter(b => b !== s && b !== t)});
    const cmds = det.d.match(/[MLC][^MLC]*/g) ?? [];
    let cur = {x: NaN, y: NaN};
    let hit = false;
    const test = (p: {x: number; y: number}) => { if (!hit && inside(p, s, t)) hit = true; };
    for (const c of cmds) {
      const v = (c.slice(1).match(/-?[\d.]+/g) ?? []).map(Number);
      if (c[0] === 'C') {
        const p1 = {x: v[0], y: v[1]}, p2 = {x: v[2], y: v[3]}, p3 = {x: v[4], y: v[5]};
        for (let i = 0; i <= 160 && !hit; i++) {
          const u = i / 160, w = 1 - u;
          test({x: w * w * w * cur.x + 3 * w * w * u * p1.x + 3 * w * u * u * p2.x + u * u * u * p3.x,
            y: w * w * w * cur.y + 3 * w * w * u * p1.y + 3 * w * u * u * p2.y + u * u * u * p3.y});
        }
        cur = p3;
      } else {
        const nx = {x: v[0], y: v[1]};
        const steps = Math.max(1, Math.ceil((Math.abs(nx.x - cur.x) + Math.abs(nx.y - cur.y)) / 4));
        for (let i = 1; i <= steps && !hit; i++) {
          test({x: cur.x + ((nx.x - cur.x) * i) / steps, y: cur.y + ((nx.y - cur.y) * i) / steps});
        }
        cur = nx;
      }
      if (hit) break;
    }
    if (hit) bad++;
  }
  return bad;
}

/** Resolve `aspect <ratio>` into the concrete (spacing, rows-wrap) the one
 * final layout run will use. Pure arithmetic over recursive rows-mode runs —
 * rows mode never re-enters here, so the recursion depth is 1. Returns null
 * when there is nothing to resolve (keyless documents and explicit rows). */
export function resolveWrap(
  nodes: FlowNode[],
  edges: FlowEdge[],
  opts: LayoutOptions,
  runLayout: RunLayout,
): {spacing: LayoutSpacing; wrap: LayoutWrap} | null {
  const wrap = opts.wrap;
  if (!wrap || wrap.mode !== 'aspect') return null;
  const base = opts.spacing ?? {x: 70, y: 24};
  const participants = nodes.filter(n => !n.parentId && !(opts.bandGroups && (n.data as any)?.shape === 'group'));
  const n = participants.length;
  if (!n) return null;
  const width = (nd: FlowNode) => (nd.measured?.width ?? nd.width ?? DEFAULT_NODE_W) as number;
  const height = (nd: FlowNode) => (nd.measured?.height ?? nd.height ?? DEFAULT_NODE_H) as number;
  const ratioOf = (res: Map<string, {x: number; y: number}>): number => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const nd of participants) {
      const p = res.get(nd.id);
      if (!p) continue;
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + width(nd)); maxY = Math.max(maxY, p.y + height(nd));
    }
    return maxY > minY ? (maxX - minX) / (maxY - minY) : Infinity;
  };
  // REPAIR D2: the old search scored |ratio − target| only — the ×4 spread
  // ladder "won" 1.279 on O-stress by routing long edges THROUGH
  // non-endpoint nodes (INV-1 = 2). Every candidate is measured with its
  // lane points now; an invalid candidate is not a candidate.
  const attempt = (R: number, sx: number, sy: number) => {
    const lanes = new Map<string, {x: number; y: number}[]>();
    const res = runLayout(nodes, edges, {
      direction: opts.direction,
      spacing: {x: base.x * sx, y: base.y * sy},
      bandGroups: opts.bandGroups,
      minLayer: opts.minLayer,
      wrap: {mode: 'rows', rows: R},
      lanes,
    });
    return {res, lanes, ratio: ratioOf(res), bad: wrapViolations(participants, edges, res, lanes, width, height)};
  };
  const hi = Math.max(1, Math.ceil(n / 2));
  let best: {R: number; sx: number; sy: number; ratio: number; score: number} | null = null;
  for (let R = 1; R <= hi; R++) {
    for (const sx of ASPECT_LAYER_SCALES) {
      for (const sy of ASPECT_SPREAD_SCALES) {
        const t = attempt(R, sx, sy);
        if (t.bad > 0) continue;
        const score = Math.abs(t.ratio - wrap.aspect);
        if (!best || score < best.score) best = {R, sx, sy, ratio: t.ratio, score};
      }
    }
  }
  // REPAIR D5: an unreachable target still ships the closest valid layout,
  // but it says so — an advisory note, never an error and never a silent miss.
  if (opts.notes && (best == null || best.ratio < BAND.lo || best.ratio > BAND.hi || Math.abs(best.ratio - wrap.aspect) > ASPECT_TOLERANCE)) {
    const closest = best != null ? best.ratio : attempt(1, 1, 1).ratio;
    opts.notes.push(`note[gobi/aspect-target]  aspect ${wrap.aspect}: this board's closest reachable ratio is ${closest.toFixed(2)} — keep the key or set rows explicitly`);
  }
  return {spacing: {x: base.x * (best?.sx ?? 1), y: base.y * (best?.sy ?? 1)}, wrap: {mode: 'rows', rows: best?.R ?? 1}};
}

export type FoldCtx = {
  direction: LayoutDirection;
  /** The existing gutter — the fold never invents a gap of its own. */
  spreadGap: number;
  /** Node positions, mutated in place. */
  pos: Map<string, {x: number; y: number}>;
  /** Per-gap along-axis cut coordinates, mutated in place (P1 lane inputs). */
  cut: number[];
  /** The along-axis span each layer occupies (P3 fold input, layout.ts). */
  layerSpan: {start: number; end: number}[];
  /** participant id -> its layer index. */
  layerOf: Map<string, number>;
  participants: FlowNode[];
  width: (n: FlowNode) => number;
  height: (n: FlowNode) => number;
  wrap: LayoutWrap;
};

/** One scored fold candidate: R contiguous chunks plus everything applyFold
 * needs (chunk map, across heights, chunk along/across origins). */
export type FoldCand = {
  R: number;
  score: number;
  map: number[];
  h: number[];
  cAlongLo: number[];
  cAcrossLo: number[];
};

/** Rank every fold candidate that HELPS (REPAIR-2 T2, t_9a8d3e89): the grid
 * scored per-candidate on ratio distance, best first, stable in candidate
 * order for determinism. R=1 is the unfolded figure — it ranks so the caller
 * can keep the write-nothing contract when it wins. */
export function rankFolds(ctx: FoldCtx): FoldCand[] {
  const {direction, spreadGap, pos, layerSpan, layerOf, participants, width, height, wrap} = ctx;
  const layerCount = layerSpan.length;
  const n = participants.length;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const nd of participants) {
    const p = pos.get(nd.id)!;
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x + width(nd)); maxY = Math.max(maxY, p.y + height(nd));
  }
  const keyless = maxY > minY ? (maxX - minX) / (maxY - minY) : Infinity;
  const inBand = (r: number) => r >= BAND.lo && r <= BAND.hi;
  const bandDist = (r: number) => (inBand(r) ? 0 : r < BAND.lo ? BAND.lo - r : r - BAND.hi);
  // REPAIR D1: a fold helps only when the result is IN the band and no worse
  // than the unfolded layout. Already in band: any fold must not grow it
  // (the old code applied rows:N unconditionally — it broke a graph that was
  // already in band). Out of band: only a strict move toward the band counts.
  const helps = (ratio: number) => (inBand(keyless) ? inBand(ratio) && ratio <= keyless + 1e-9 : bandDist(ratio) < bandDist(keyless));
  // Chunk the layer sequence: floor(L/R) layers per chunk, the first L%R
  // chunks take one extra. map[l] = chunk of layer l (empty layers included
  // — they carry the cut that boundary edges ride).
  const chunkMapFor = (R: number): number[] => {
    const base = Math.floor(layerCount / R), extra = layerCount % R;
    const map: number[] = [];
    let l = 0;
    for (let c = 0; c < R; c++) {
      const size = base + (c < extra ? 1 : 0);
      for (let k = 0; k < size; k++) map[l++] = c;
    }
    return map;
  };
  // Direction-true translated ratio (REPAIR D1): chunks stack on the ACROSS
  // axis and every chunk's along origin rebases to 0, so for BOTH directions
  // the stacked extent is the sum of across spans plus gutters and the other
  // axis is the widest chunk's along span. The old score hard-coded the LR
  // orientation of that fraction and read the reciprocal on TB.
  const measure = (R: number) => {
    const map = chunkMapFor(R);
    const cAlongLo = new Array<number>(R).fill(Infinity);
    const cAlongHi = new Array<number>(R).fill(-Infinity);
    const cAcrossLo = new Array<number>(R).fill(Infinity);
    const cAcrossHi = new Array<number>(R).fill(-Infinity);
    for (let l = 0; l < layerCount; l++) {
      const c = map[l];
      cAlongLo[c] = Math.min(cAlongLo[c], layerSpan[l].start);
      cAlongHi[c] = Math.max(cAlongHi[c], layerSpan[l].end);
    }
    for (const nd of participants) {
      const c = map[layerOf.get(nd.id) ?? layerCount - 1];
      cAcrossLo[c] = Math.min(cAcrossLo[c], direction === 'LR' ? pos.get(nd.id)!.y : pos.get(nd.id)!.x);
      cAcrossHi[c] = Math.max(cAcrossHi[c], direction === 'LR' ? pos.get(nd.id)!.y + height(nd) : pos.get(nd.id)!.x + width(nd));
    }
    const h: number[] = [];
    let acrossTotal = 0;
    for (let c = 0; c < R; c++) { h[c] = cAcrossHi[c] - cAcrossLo[c]; acrossTotal += h[c]; }
    acrossTotal += (R - 1) * spreadGap;
    let alongMax = 0;
    for (let c = 0; c < R; c++) alongMax = Math.max(alongMax, cAlongHi[c] - cAlongLo[c]);
    const ratio = direction === 'LR'
      ? (acrossTotal > 0 ? alongMax / acrossTotal : Infinity)
      : (alongMax > 0 ? acrossTotal / alongMax : Infinity);
    return {ratio, map, h, cAlongLo, cAcrossLo};
  };
  const candidates: number[] = [];
  if (wrap.mode === 'rows') {
    candidates.push(Math.max(1, Math.min(wrap.rows, layerCount)));
  } else if (wrap.mode === 'auto') {
    // REPAIR D3: the old auto measured ONE sqrt-predicted row count (ELK
    // ARDCutIndexHeuristic shape) and shipped whatever it gave — 1.708 on
    // B-flowchart while rows:4 sits at 1.042. Enumerate pred−1/pred/pred+1
    // plus R=1 and let the `helps` gate pick; nothing beats R=1 stays R=1
    // (writing nothing is valid).
    const ws = participants.map(width).sort((a, b) => a - b);
    const hs = participants.map(height).sort((a, b) => a - b);
    const medW = ws[Math.floor(ws.length / 2)], medH = hs[Math.floor(hs.length / 2)];
    const pred = medW > 0 ? Math.round(Math.sqrt((BAND_MID * n * medH) / medW)) : 1;
    const clamp = (v: number) => Math.max(1, Math.min(Number.isFinite(v) ? v : 1, layerCount));
    const pool = new Set([1, clamp(pred - 1), clamp(pred), clamp(pred + 1)]);
    candidates.push(...[...pool].sort((a, b) => a - b));
  } else {
    // `aspect` never reaches the fold: resolveWrap rewrote it to rows.
    const hi = Math.min(Math.ceil(n / 2), layerCount);
    for (let r = 1; r <= hi; r++) candidates.push(r);
  }
  const ranked: FoldCand[] = [];
  for (const R of candidates) {
    const m = measure(R);
    if (!helps(m.ratio)) continue;
    ranked.push({R, score: Math.abs(m.ratio - (wrap.mode === 'aspect' ? wrap.aspect : BAND_MID)), ...m});
  }
  return ranked.sort((a, b) => a.score - b.score);
}

/** Apply one ranked candidate (mutates pos + cut): rigid chunk translations,
 * each chunk's along origin rebased to 0, cut[] riding its chunk so the P1
 * lane cuts stay on the right chunk. */
export function applyFold(ctx: FoldCtx, cand: FoldCand): void {
  const {direction, spreadGap, pos, cut, layerOf, participants, width, height} = ctx;
  const layerCount = ctx.layerSpan.length;
  const dAlong: number[] = [], dAcross: number[] = [];
  let cursor = 0;
  for (let c = 0; c < cand.R; c++) {
    dAlong[c] = -cand.cAlongLo[c];
    dAcross[c] = cursor - cand.cAcrossLo[c];
    cursor += cand.h[c] + spreadGap;
  }
  for (const nd of participants) {
    const p = pos.get(nd.id)!;
    const c = cand.map[layerOf.get(nd.id) ?? layerCount - 1];
    pos.set(nd.id, direction === 'LR'
      ? {x: p.x + dAlong[c], y: p.y + dAcross[c]}
      : {x: p.x + dAcross[c], y: p.y + dAlong[c]});
  }
  for (let g = 0; g < cut.length; g++) {
    if (cut[g] != null) cut[g] += dAlong[cand.map[g]];
  }
}
