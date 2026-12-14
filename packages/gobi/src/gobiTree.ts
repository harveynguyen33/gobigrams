/* P6 (t_d96961b5) — THE TIDY-TREE FAMILY: `kind org` selects Reingold–Tilford,
 * Buchheim's linear-time formulation (contour merging via threads; a parent
 * is ALWAYS the midpoint of its children's centres). One rank per depth, a
 * fixed sibling gap, and tree connectors parent-bottom → ONE shared rail →
 * child top, expressed as a single lane point per edge — the SAME mechanism
 * the canvas and exporter already paint, so the pass ships no renderer.
 *
 * ASPECT (t_e098e326 R4): rank-per-depth fixes the figure's shape, so the
 * ONE free parameter is the rank gap — a one-step solve picks it so the
 * canvas ratio lands inside BAND 0.8..1.6, clamped to 1x..6x ORG_RANK_GAP.
 * The P6 fold that stacked ROOT-SUBTREE rows is gone: stacking moves a
 * subtree DOWN, which broke one-rank-per-depth and one-leaf-row (measured:
 * root's children at y 217/651, leaves at 434/868, canvas ratio 0.635, and
 * no row count in band — unfolded 1642×579 = 2.836, folded 628×1013 =
 * 0.62). When the document is NOT a single-root tree
 * — multi-root, two parents, a cycle, a disconnected node, any group/member
 * container — the pass refuses to touch geometry and emits a `note`; the
 * layered pass lays the board out as if `kind` had not been written, so no
 * existing board can move. Every step is ordered by the authored statement
 * order and all positions round to whole pixels at one write-back point.
 */

import type {FlowNode, FlowEdge} from './model/flowTypes';
import {wrapViolations} from './model/wrapFold';
import type {GobiAst, GobiError} from './gobiTypes';

/* ------------------------------------------------------------ constants */

/** Minimum air between a box edge and its neighbour's edge (siblings and
 * across subtrees alike — the Buchheim separation is edge-to-edge). */
export const ORG_SIB_GAP = 48;
/** Rank-to-rank air; wide enough that the shared rail reads as a rail. */
export const ORG_RANK_GAP = 72;

/* --------------------------------------------------------- Buchheim core */

/** One node of the layout tree: authored id + the algorithm's working
 * state (preliminary x, modifier, apportion threads and ancestors). */
type TidyNode = {
  id: string;
  kids: TidyNode[];
  parent: TidyNode | null;
  num: number;
  prelim: number;
  mod: number;
  shift: number;
  change: number;
  thread: TidyNode | null;
  anc: TidyNode | null;
};

const tidy = (id: string): TidyNode => ({
  id, kids: [], parent: null, num: 0, prelim: 0, mod: 0, shift: 0, change: 0, thread: null, anc: null,
});

const prevSib = (v: TidyNode): TidyNode | null => (v.parent && v.num > 0 ? v.parent.kids[v.num - 1] : null);
const nextRight = (v: TidyNode): TidyNode | null => (v.kids.length ? v.kids[v.kids.length - 1] : v.thread);
const nextLeft = (v: TidyNode): TidyNode | null => (v.kids.length ? v.kids[0] : v.thread);

/* Centre-to-centre minimum separation from the boxes' real widths. */
type TidyCtx = {wOf: Map<string, number>; gap: number};
const sep = (ctx: TidyCtx, a: TidyNode, b: TidyNode): number =>
  ((ctx.wOf.get(a.id) ?? 0) + (ctx.wOf.get(b.id) ?? 0)) / 2 + ctx.gap;

/** Shift the subtree rooted at `wm`'s side right so the contours clear:
 * nodes between wm and wp take a linear share, wp its subtree the full
 * move (prelim/mod) — the Buchheim O(1) contour-merge write. */
function moveSubtree(wm: TidyNode, wp: TidyNode, shift: number): void {
  const subtrees = wp.num - wm.num;
  if (subtrees <= 0) return;
  wm.change -= shift / subtrees;
  wm.shift += shift;
  wp.change += shift / subtrees;
  wp.prelim += shift;
  wp.mod += shift;
}

/** Shift propagation (the Buchheim O(n) sweep — right to left). */
function executeShifts(v: TidyNode): void {
  let shift = 0, change = 0;
  for (let i = v.kids.length - 1; i >= 0; i--) {
    const w = v.kids[i];
    w.prelim += shift;
    w.mod += shift;
    shift += w.shift;
    change += w.change;
    w.prelim += change;
    w.mod += change;
  }
}

/** Merge the left contour of v's subtree against its left siblings'. */
function apportion(ctx: TidyCtx, v: TidyNode, ancestor: TidyNode): TidyNode {
  const ls = prevSib(v);
  if (!ls) return ancestor;
  let innerR: TidyNode = v, outerR: TidyNode = v;
  let innerL: TidyNode = ls;
  let outerL: TidyNode = v.parent!.kids[0];
  let sir = innerR.mod, sor = outerR.mod, sil = innerL.mod, sol = outerL.mod;
  while (nextRight(innerR) && nextLeft(innerL)) {
    /* inner walks the FACING contours (left sibling's right spine vs v's
     * left spine); outer walks the extreme pair for threading. */
    innerR = nextLeft(innerR)!;
    innerL = nextRight(innerL)!;
    outerL = nextLeft(outerL)!;
    outerR = nextRight(outerR)!;
    outerR.anc = v;
    const shift = innerL.prelim + sil - (innerR.prelim + sir) + sep(ctx, innerL, innerR);
    if (shift > 0) {
      moveSubtree(innerL.anc && innerL.anc.parent === v.parent ? innerL.anc : ancestor, v, shift);
      sir += shift;
      sor += shift;
    }
    sil += innerL.mod;
    sir += innerR.mod;
    sol += outerL.mod;
    sor += outerR.mod;
  }
  if (nextLeft(innerR) && !nextRight(outerR)) {
    outerR.thread = nextLeft(innerR);
    outerR.mod += sir - sor;
  }
  if (nextRight(innerL) && !nextLeft(outerL)) {
    outerL.thread = nextRight(innerL);
    outerL.mod += sil - sol;
    ancestor = v;
  }
  return ancestor;
}

function firstWalk(ctx: TidyCtx, v: TidyNode): void {
  if (!v.kids.length) {
    v.prelim = 0;
    const ls = prevSib(v);
    if (ls) v.prelim = ls.prelim + sep(ctx, ls, v);
    return;
  }
  let da = v.kids[0];
  for (const w of v.kids) {
    firstWalk(ctx, w);
    da = apportion(ctx, w, da);
  }
  executeShifts(v);
  const mid = (v.kids[0].prelim + v.kids[v.kids.length - 1].prelim) / 2;
  const ls = prevSib(v);
  if (ls) {
    v.prelim = ls.prelim + sep(ctx, ls, v);
    v.mod = v.prelim - mid;
  } else {
    v.prelim = mid;
  }
}

function secondWalk(v: TidyNode, m: number, out: Map<string, number>): void {
  out.set(v.id, v.prelim + m);
  for (const w of v.kids) secondWalk(w, m + v.mod, out);
}

/* -------------------------------------------------------------- the pass */

export type TreeShell = {
  nodes: FlowNode[];
  edgeShells: FlowEdge[];
};

export type TreeLayoutResult = {
  errors: GobiError[];
  /** false = the document did not qualify; geometry untouched, a note is in. */
  applied: boolean;
};

export function layoutOrgDoc(
  ast: GobiAst,
  build: TreeShell,
  notesOut: string[],
): TreeLayoutResult {
  const errors: GobiError[] = [];
  const nodes = build.nodes;
  const isGroup = (n: FlowNode) => (n.data as {shape?: string} | undefined)?.shape === 'group';
  const fail = (why: string): TreeLayoutResult => {
    notesOut.push(`note[gobi/org-fallback]  kind org — ${why}; the default layered pass laid this board out`);
    return {errors, applied: false};
  };

  /* QUALIFY — containers have no meaning in a bare tidy tree; leave them to
   * the layered pass rather than guess. parentId is stamped only later (5b),
   * so membership is read straight from the AST. */
  if (nodes.some((n) => isGroup(n)) || ast.statements.some((s) => s.kind === 'membership')) {
    return fail('a tidy tree has no group containers');
  }
  const roots = nodes.filter((n) => !build.edgeShells.some((e) => e.target === n.id));
  if (roots.length !== 1) return fail(`the graph has ${roots.length} roots — a tidy tree needs exactly one`);
  const parentOf = new Map<string, string>();
  const kidsOf = new Map<string, string[]>();
  for (const e of build.edgeShells) {
    if (parentOf.has(e.target)) return fail(`${e.target} has two parents`);
    parentOf.set(e.target, e.source);
    if (!kidsOf.has(e.source)) kidsOf.set(e.source, []);
    if (!kidsOf.has(e.target)) kidsOf.set(e.target, []);
    kidsOf.get(e.source)!.push(e.target);
  }
  const root = roots[0];
  /* cycle + connectivity: one walk from the root must reach every node. */
  const seen = new Set<string>([root.id]);
  const stack = [...(kidsOf.get(root.id) ?? [])];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) return fail('the graph has a cycle');
    seen.add(id);
    for (const k of kidsOf.get(id) ?? []) stack.push(k);
  }
  if (seen.size !== nodes.length) return fail('the graph is disconnected');

  /* DEPTHS — BFS in authored child order. */
  const depthOf = new Map<string, number>([[root.id, 0]]);
  const order: string[][] = [[root.id]];
  for (let d = 0; order[d]?.length; d++) {
    const next: string[] = [];
    for (const id of order[d]) for (const k of kidsOf.get(id) ?? []) {
      depthOf.set(k, d + 1);
      next.push(k);
    }
    if (next.length) order.push(next);
  }

  /* RANKS — one y per depth from the tallest box in the rank; the GAP is
   * the aspect solve below, so rankY is built after the tidy fixes x. */
  const hOf = new Map(nodes.map((n) => [n.id, n.height as number]));
  const rankH: number[] = order.map((row) => Math.max(...row.map((id) => hOf.get(id) ?? 0)));

  /* TIDY X — Buchheim, in px, centres. */
  const mkTree = (id: string, parent: TidyNode | null): TidyNode => {
    const v = tidy(id);
    v.parent = parent;
    for (const k of kidsOf.get(id) ?? []) v.kids.push(mkTree(k, v));
    for (let i = 0; i < v.kids.length; i++) v.kids[i].num = i;
    return v;
  };
  const tree = mkTree(root.id, null);
  const wOf = new Map(nodes.map((n) => [n.id, n.width as number]));
  const ctx: TidyCtx = {wOf, gap: ORG_SIB_GAP};
  firstWalk(ctx, tree);
  const cxOf = new Map<string, number>();
  secondWalk(tree, 0, cxOf);

  /* ASPECT GAP (t_e098e326 R4) — the tidy fixes the figure's width and
   * rank-per-depth fixes its shape, so the ONE free parameter is the rank
   * gap. A one-step solve targets the BAND mid; clamped to 1x..6x
   * ORG_RANK_GAP so a modest tree keeps the shipped rhythm and a very wide
   * tree narrows as far as the pass allows. The P6 fold that stacked
   * root-subtree rows is deleted: it moved a subtree DOWN (root's children
   * on two ranks for one depth, leaves on two rows) and no row count was
   * in band anyway (unfolded 2.836, folded 0.62, band 0.8..1.6). Nothing
   * wraps, so no connector ever leaves the canvas. */
  const BAND = {lo: 0.8, hi: 1.6};
  let xLo = Infinity, xHi = -Infinity;
  for (const n of nodes) {
    const cx = cxOf.get(n.id) ?? 0, w = n.width as number;
    xLo = Math.min(xLo, cx - w / 2);
    xHi = Math.max(xHi, cx + w / 2);
  }
  const depths = order.length;
  const mid = (BAND.lo + BAND.hi) / 2;
  const need = depths > 1 ? ((xHi - xLo) / mid - rankH.reduce((a, b) => a + b, 0)) / (depths - 1) : 0;
  const rankGap = Math.max(ORG_RANK_GAP, Math.min(ORG_RANK_GAP * 6, Math.round(need)));
  const rankY: number[] = [];
  for (let d = 0; d < depths; d++) {
    rankY.push(d === 0 ? 0 : rankY[d - 1] + rankH[d - 1] + rankGap);
  }

  /* WRITE. */
  const pos = new Map<string, {x: number; y: number}>(nodes.map((n) => [
    n.id, {x: (cxOf.get(n.id) ?? 0) - (n.width as number) / 2, y: rankY[depthOf.get(n.id) ?? 0]},
  ]));

  /* FINAL GATE — nothing may ship with a violation; restore + fall back. */
  const snap = new Map(pos);
  const lanes = railLanes(build.edgeShells, pos, wOf, hOf);
  /* R3 GUARD — a connector may never leave the figure: every lane point
   * inside the node bbox' x-range (rail points ride child centres, so ±1
   * only absorbs the rounding at the write-back). This is the gate the old
   * trunk channel would have failed at x = minX - 54. */
  for (const pts of lanes.values()) for (const p of pts) {
    if (p.x < xLo - 1 || p.x > xHi + 1) return fail('an org connector lane point left the figure');
  }
  if (wrapViolations(nodes, build.edgeShells, pos, lanes, (n) => n.width as number, (n) => n.height as number) > 0) {
    for (const [id, p] of snap) pos.set(id, {...p});
    return fail('the tidy figure did not pass the shared overlap gate');
  }

  for (const n of nodes) n.position = {x: Math.round(pos.get(n.id)!.x), y: Math.round(pos.get(n.id)!.y)};
  for (const e of build.edgeShells) {
    e.sourceHandle = 'bottom';
    e.targetHandle = 'top';
    (e.data as {lane?: {x: number; y: number}[]}).lane = lanes.get(e.id);
  }
  return {errors, applied: true};
}

/** Connector lane points, bottom→top through laneRoute: one rail point
 * {child centre x, shared rail y} — the SAME y for every child of a parent,
 * which is what makes it read as one rail. (t_e098e326 R3: the P6 cross-row
 * TRUNK channel is gone with the fold that created it — its trunkX sat at
 * minX - 54, which painted 54px off the canvas' left edge on the pinned
 * org svg. Nothing wraps any more, and the final gate below refuses any
 * lane point outside the figure's x-range.) */
function railLanes(
  edges: FlowEdge[],
  pos: Map<string, {x: number; y: number}>,
  wOf: Map<string, number>,
  hOf: Map<string, number>,
): Map<string, {x: number; y: number}[]> {
  const lanes = new Map<string, {x: number; y: number}[]>();
  const railOf = new Map<string, number>();
  for (const e of edges) {
    const s = pos.get(e.source), t = pos.get(e.target);
    if (!s || !t) continue;
    let rail = railOf.get(e.source);
    if (rail === undefined) {
      rail = (s.y + (hOf.get(e.source) ?? 0) + t.y) / 2;
      railOf.set(e.source, rail);
    }
    const tcx = t.x + (wOf.get(e.target) ?? 0) / 2;
    lanes.set(e.id, [{x: Math.round(tcx), y: Math.round(rail)}]);
  }
  return lanes;
}