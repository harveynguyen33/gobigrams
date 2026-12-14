/* P1-ROUTING commit 3 (t_87028cdf) — THE POST-ROUTE OBSTACLE PASS.
 *
 * Commits 1 and 2 anchored the edges on the border and gave long edges their
 * own lane, but a lane cut still rides ONE fixed across-coordinate: when an
 * unrelated box sits on that line the edge paints through it (measured: the
 * C-erd lane y=85 crosses the `orders` body for ~210 px; 6 more edges in the
 * 26-node O-stress board do the same). This pass runs AFTER any of the
 * routers (laneRoute / edgeRoute / stub) produced a `d`: it samples the path
 * the way `research/probes/edge-vs-node.py` does (strict interior, 3 px
 * inset, 160 bezier subdivisions), finds the FIRST contiguous run of samples
 * inside a non-endpoint box, and rebuilds the path with one jog through the
 * nearest free gutter.
 *
 * THE CONTRACT (pinned by R8 in checks/round-gobi-p1-routing.mjs):
 * - a clean path comes back BY IDENTITY (===, write-nothing);
 * - gutters are tried in the FIXED order above, below, left, right at
 *   `DETOUR_CLEAR_PX` off the obstacle cluster's bbox edge;
 * - a gutter is accepted only when the WHOLE rebuilt path re-samples clean
 *   against every box, so an occupied gutter falls through to the next;
 * - at most one detour per path (the first hit run); the endpoints, start
 *   and end of `RoutedPath` are preserved verbatim;
 * - a bezier hit splits the C into [pre-piece][jog][post-piece] (de
 *   Casteljau), so at least one C command always remains;
 * - deterministic: pure function of (d, boxes), no state, no randomness.
 *
 * WHAT IT DOES NOT DO: it is not an obstacle-avoiding router (libavoid-class
 * stays out per the task), and it never touches a `measurer.edgePath` route —
 * the live clone's path lives in the edge's own SVG space, not in the scene's
 * absolute boxes, so the caller applies this pass only to OUR routers' output.
 */

import {type RouteBox, type RoutedPath} from './edgeRoute';

/** The gutter offset — R8 pins rails at box edge minus/plus 8. */
export const DETOUR_CLEAR_PX = 8;

/** Strict-interior inset; matches the acceptance probe's INSET. */
const INSET = 3;
/** Bezier subdivisions; matches the probe sampler. */
const C_SAMPLES = 160;
/** Px between samples on a straight segment (probe uses ~4 px steps). */
const L_STEP = 4;
/** THE HIT RUN SPANS THE WHOLE BLOCKING CORRIDOR (no gap merge limit).
 *  Measured 2026-12-09 (O-stress debugger): a vertical lane leg crosses
 *  SEVERAL stacked clusters separated by 24-200 px of clean gutter
 *  (`cron ord` crosses the `edge` node, then `catalog`; `auth pdb` crosses
 *  s3 then rdb). A run fragmented at the first clean gap rebuilds a jog
 *  that repairs only cluster #1, the whole-path re-validation then still
 *  hits cluster #2, and every gutter falls through -> honest untouched
 *  path. So the run extends to the LAST hitting sample: one jog through
 *  the union bbox clears the whole corridor, still <=1 extra bend. A
 *  single-cluster path scans identically; a path that ends inside a box
 *  still bails below. */

type Pt = {x: number; y: number};
type Cmd = {c: 'M' | 'L' | 'C'; p: number[]};
type Sample = Pt & {seg: number; t: number};

const n2 = (v: number): string => String(Math.round(v * 100) / 100);
const f = (p: Pt): string => `${n2(p.x)},${n2(p.y)}`;
const same = (a: Pt, b: Pt): boolean => Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;

/** Machine-written `d` only (M/L/C, explicit letters). Anything else —
 *  arcs, shorthands, implicit repeats — returns null and the pass is a
 *  no-op: a wrong guess would be worse than the honest untouched path. */
function parseD(d: string): Cmd[] | null {
  const re = /([MLCZmlcz])|(-?(?:\d*\.\d+|\d+)(?:e[-+]?\d+)?)/g;
  const cmds: Cmd[] = [];
  let cur: Cmd | null = null, want = 0, got = 0;
  for (let m = re.exec(d); m !== null; m = re.exec(d)) {
    if (m[1] !== undefined) {
      const c = m[1].toUpperCase();
      if (m[1] !== m[1].toUpperCase()) return null; /* relative form: no */
      if (c === 'Z') return null; /* our routers never close; don't guess */
      if (cur) cmds.push(cur);
      cur = {c: c as Cmd['c'], p: []};
      want = c === 'C' ? 6 : 2;
      got = 0;
    } else if (cur) {
      cur.p.push(parseFloat(m[2]));
      got++;
    }
  }
  if (cur) cmds.push(cur);
  if (!cmds || cmds[0].c !== 'M' || cmds.some((c) => c.p.length !== wantOf(c))) return null;
  return cmds;
}
const wantOf = (c: Cmd): number => (c.c === 'C' ? 6 : 2);

const cubicAt = (p0: Pt, c1: Pt, c2: Pt, p3: Pt, t: number): Pt => {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p3.y,
  };
};

/** de Casteljau split of one cubic at t. */
function splitCubic(p0: Pt, c1: Pt, c2: Pt, p3: Pt, t: number): {pre: Pt[]; post: Pt[]} {
  const lerp = (a: Pt, b: Pt, k: number): Pt => ({x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k});
  const q01 = lerp(p0, c1, t), q12 = lerp(c1, c2, t), q23 = lerp(c2, p3, t);
  const q012 = lerp(q01, q12, t), q123 = lerp(q12, q23, t);
  const s = lerp(q012, q123, t);
  return {pre: [p0, q01, q012, s], post: [s, q123, q23, p3]};
}

function samplesOf(cmds: Cmd[]): Sample[] {
  const out: Sample[] = [];
  let cur: Pt = {x: cmds[0].p[0], y: cmds[0].p[1]};
  for (let i = 1; i < cmds.length; i++) {
    const c = cmds[i];
    if (c.c === 'L') {
      const next = {x: c.p[0], y: c.p[1]};
      const len = Math.hypot(next.x - cur.x, next.y - cur.y);
      const n = Math.max(1, Math.ceil(len / L_STEP));
      for (let k = 0; k <= n; k++) out.push({...{x: cur.x + (next.x - cur.x) * (k / n), y: cur.y + (next.y - cur.y) * (k / n)}, seg: i, t: k / n});
      cur = next;
    } else if (c.c === 'C') {
      const p0 = cur, c1 = {x: c.p[0], y: c.p[1]}, c2 = {x: c.p[2], y: c.p[3]}, p3 = {x: c.p[4], y: c.p[5]};
      for (let k = 0; k <= C_SAMPLES; k++) out.push({...cubicAt(p0, c1, c2, p3, k / C_SAMPLES), seg: i, t: k / C_SAMPLES});
      cur = p3;
    }
  }
  return out;
}

const inside = (p: Pt, b: RouteBox): boolean =>
  p.x > b.x + INSET && p.x < b.x + b.w - INSET && p.y > b.y + INSET && p.y < b.y + b.h - INSET;

const endOf = (cmds: Cmd[], i: number): Pt => {
  const c = cmds[i];
  return {x: c.p[c.p.length - 2], y: c.p[c.p.length - 1]};
};

export function obstacleDetour(path: RoutedPath, ctx: {boxes: RouteBox[]}): RoutedPath {
  const boxes = ctx.boxes;
  if (!boxes || boxes.length === 0) return path;
  const cmds = parseD(path.d);
  if (!cmds) return path;
  const S = samplesOf(cmds);
  if (S.length < 3) return path;

  /* first hit, then THE RUN EXTENDS TO THE LAST HITTING SAMPLE (see the
   * corridor note above): gLast = index of the final sample inside a box. */
  let gFirst = -1;
  for (let i = 0; i < S.length; i++) if (boxes.some((b) => inside(S[i], b))) { gFirst = i; break; }
  if (gFirst < 1) return path; /* clean, or the path STARTS inside a box: no detour */
  let gLast = gFirst;
  for (let i = gFirst + 1; i < S.length; i++) if (boxes.some((b) => inside(S[i], b))) gLast = i;
  if (gLast >= S.length - 1) return path;
  const A = S[gFirst - 1], B = S[gLast + 1];

  /* the obstacle cluster: union bbox of the boxes this run touches. */
  const hitBoxes = boxes.filter((b) => {
    for (let i = gFirst; i <= gLast; i++) if (inside(S[i], b)) return true;
    return false;
  });
  if (hitBoxes.length === 0) return path;
  const cx0 = Math.min(...hitBoxes.map((b) => b.x));
  const cy0 = Math.min(...hitBoxes.map((b) => b.y));
  const cx1 = Math.max(...hitBoxes.map((b) => b.x + b.w));
  const cy1 = Math.max(...hitBoxes.map((b) => b.y + b.h));

  /* FIXED enumeration order (task): above, below, left, right. Each rail
   * is validated by a full re-sample of the rebuilt path — an occupied or
   * geometrically meaningless rail (e.g. "above" a vertical stack the jog
   * would still cross) simply fails and falls through to the next. */
  const rails: {ax: 'x' | 'y'; v: number}[] = [
    {ax: 'y', v: cy0 - DETOUR_CLEAR_PX},
    {ax: 'y', v: cy1 + DETOUR_CLEAR_PX},
    {ax: 'x', v: cx0 - DETOUR_CLEAR_PX},
    {ax: 'x', v: cx1 + DETOUR_CLEAR_PX},
  ];
  for (const rail of rails) {
    const d = rebuild(cmds, A, B, rail, boxes);
    if (d !== null && firstHit(parseD(d) ?? [], boxes) < 0) return {...path, d};
  }
  return path; /* no free gutter: the honest untouched path */
}

function firstHit(cmds: Cmd[], boxes: RouteBox[]): number {
  const S = samplesOf(cmds);
  for (let i = 0; i < S.length; i++) for (const b of boxes) if (inside(S[i], b)) return i;
  return -1;
}

/** The rebuilt d: original cmds up to A, one jog A->A'->B'->B, original
 *  cmds from B. Bezier pieces split at A/B; interior segments are dropped. */
function rebuild(cmds: Cmd[], A: Sample, B: Sample, rail: {ax: 'x' | 'y'; v: number}, boxes: RouteBox[]): string | null {
  const A2: Pt = rail.ax === 'y' ? {x: A.x, y: rail.v} : {x: rail.v, y: A.y};
  const B2: Pt = rail.ax === 'y' ? {x: B.x, y: rail.v} : {x: rail.v, y: B.y};
  const parts: string[] = [`M ${f({x: cmds[0].p[0], y: cmds[0].p[1]})}`];
  const jog = (same(A, A2) ? '' : ` L ${f(A2)}`) + (same(B, B2) ? '' : ` L ${f(B2)}`);
  const emitVerbatim = (c: Cmd): string => c.c === 'C'
    ? ` C ${n2(c.p[0])},${n2(c.p[1])} ${n2(c.p[2])},${n2(c.p[3])} ${n2(c.p[4])},${n2(c.p[5])}`
    : ` L ${n2(c.p[0])},${n2(c.p[1])}`;
  for (let i = 1; i < cmds.length; i++) {
    const c = cmds[i];
    if (i < A.seg || i > B.seg) { parts.push(emitVerbatim(c)); continue; }
    if (i === A.seg) {
      const cur = i === 1 ? {x: cmds[0].p[0], y: cmds[0].p[1]} : endOf(cmds, i - 1);
      if (c.c === 'C') {
        const p3 = endOf(cmds, i);
        const {pre} = splitCubic(cur, {x: c.p[0], y: c.p[1]}, {x: c.p[2], y: c.p[3]}, p3, A.t);
        parts.push(` C ${n2(pre[1].x)},${n2(pre[1].y)} ${n2(pre[2].x)},${n2(pre[2].y)} ${f(pre[3])}`);
      } else if (!same(cur, A)) {
        parts.push(` L ${f(A)}`);
      }
      parts.push(jog);
      if (i === B.seg) {
        if (c.c === 'C') {
          const p3 = endOf(cmds, i);
          const whole = splitCubic(cur, {x: c.p[0], y: c.p[1]}, {x: c.p[2], y: c.p[3]}, p3, A.t).post;
          const t2 = (B.t - A.t) / (1 - A.t);
          const {post} = splitCubic(whole[0], whole[1], whole[2], whole[3], t2);
          parts.push(` C ${n2(post[1].x)},${n2(post[1].y)} ${n2(post[2].x)},${n2(post[2].y)} ${f(post[3])}`);
        } else {
          /* the tail of THIS segment: B back to the segment's own end. */
          const end = endOf(cmds, i);
          parts.push(same(B, end) ? ` L ${f(end)}` : ` L ${f(B)} L ${f(end)}`);
        }
      }
      continue;
    }
    if (i === B.seg) {
      const cur = endOf(cmds, i - 1);
      if (c.c === 'C') {
        const p3 = endOf(cmds, i);
        const {post} = splitCubic(cur, {x: c.p[0], y: c.p[1]}, {x: c.p[2], y: c.p[3]}, p3, B.t);
        parts.push(` C ${n2(post[1].x)},${n2(post[1].y)} ${n2(post[2].x)},${n2(post[2].y)} ${f(post[3])}`);
      } else {
        /* ROUTE TAIL (t_ef325ba6): B may sit mid-segment (the run exits
         * the box before the segment ends) — `L B` THEN the tail to the
         * segment's own end, or the painted path ends short of its target. */
        const end = endOf(cmds, i);
        parts.push(same(B, end) ? ` L ${f(B)}` : ` L ${f(B)} L ${f(end)}`);
      }
      continue;
    }
    /* strictly between A.seg and B.seg: dropped (the run spans it) */
  }
  return parts.join('');
}
