/* P6 (t_d96961b5) — THE MINDMAP PASS: `kind mindmap` selects the TWO-SIDED
 * tidy tree (Markmap's model — research/R4-mindmap-swimlane-timeline.md,
 * amended plan §2 P6): the root sits on a centre line, its first-level
 * branches split into LEFT/RIGHT units that each stay a tidy subtree, and
 * depth maps to the distance from the centre line. A true radial needs an
 * angle pass AND a radius budget (2πr ≥ n·w); the two-sided projection
 * needs neither, so it ships first — the radial is the SECOND release
 * (mockup §F5 states this itself).
 *
 * Units are GROUP-AWARE: consecutive root children that share a container
 * form one unit, so a group's box — drawn as the bbox of its members plus
 * the compiled banner geometry (PAD 40 / TOP banner, the layered pack's
 * own numbers) — actually CONTAINS its members and never straddles the
 * centre line (the EVAL F5 defect: five empty boxes parked at x=764).
 *
 * Qualification mirrors the org pass: the tree runs over NON-GROUP nodes;
 * any cycle, second parent, disconnected node, group-level edge or
 * missing container falls back with a `note` and the layered geometry.
 */

import type {FlowNode, FlowEdge} from './model/flowTypes';
import {GROUP_TITLE_H} from './model/layoutConstants';
import type {GobiAst, GobiError} from './gobiTypes';

/** The layered pack's own numbers (gobiCompiler 5a) — one group grammar. */
const PAD = 40;
const INNER = 24;
const TOP = GROUP_TITLE_H + INNER;
/** Air between the root and the first columns, and between columns. */
const SIDE_GAP = 72;
const COL_GAP = 56;
/** Vertical air between stacked siblings. */
const ROW_GAP = 24;

const isGroup = (n: FlowNode) => (n.data as {shape?: string} | undefined)?.shape === 'group';

export function layoutMindmapDoc(
  ast: GobiAst,
  build: {nodes: FlowNode[]; edgeShells: FlowEdge[]},
  notesOut: string[],
): {errors: GobiError[]; applied: boolean} {
  const errors: GobiError[] = [];
  const nodes = build.nodes;
  /* membership comes off the AST — parentId is stamped only later (5b). */
  const memberOf = new Map<string, string>();
  for (const s of ast.statements) if (s.kind === 'membership') for (const m of s.members) memberOf.set(m.id, s.group);
  const fail = (why: string) => {
    notesOut.push(`note[gobi/mindmap-fallback]  kind mindmap — ${why}; the default layered pass laid this board out`);
    return {errors, applied: false};
  };

  /* TREE OVER NON-GROUP NODES — groups are containers, not participants. */
  const tree = nodes.filter((n) => !isGroup(n));
  if (nodes.some((n) => isGroup(n) && memberOf.has(n.id))) return fail('a group is nested inside a group');
  const treeIds = new Set(tree.map((n) => n.id));
  const parentOf = new Map<string, string>();
  const kidsOf = new Map<string, string[]>();
  for (const e of build.edgeShells) {
    if (!treeIds.has(e.source) || !treeIds.has(e.target)) return fail('a mindmap edge must join two branches, not a group');
    if (parentOf.has(e.target)) return fail(`${e.target} has two parents`);
    parentOf.set(e.target, e.source);
    if (!kidsOf.has(e.source)) kidsOf.set(e.source, []);
    if (!kidsOf.has(e.target)) kidsOf.set(e.target, []);
    kidsOf.get(e.source)!.push(e.target);
  }
  const roots = tree.filter((n) => !parentOf.has(n.id));
  if (roots.length !== 1) return fail(`the graph has ${roots.length} roots — a mindmap needs exactly one`);
  const root = roots[0];
  const seen = new Set<string>([root.id]);
  const stack = [...(kidsOf.get(root.id) ?? [])];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) return fail('the graph has a cycle');
    seen.add(id);
    for (const k of kidsOf.get(id) ?? []) stack.push(k);
  }
  if (seen.size !== tree.length) return fail('the graph is disconnected');

  /* UNITS — consecutive root children sharing a container stay together;
   * unit 0 fans RIGHT, unit 1 LEFT, alternating in authored order. */
  const unitOf = new Map<string, number>();
  const units: string[][] = [];
  for (const kid of kidsOf.get(root.id) ?? []) {
    const key = memberOf.get(kid) ?? kid;
    let u = units.findIndex((members) => members.some((m) => (memberOf.get(m) ?? m) === key));
    if (u < 0) {
      u = units.length;
      units.push([]);
    }
    unitOf.set(kid, u);
    units[u].push(kid);
  }

  /* GEOMETRY — per side: depth -> column (widest box), authored order ->
   * stacked rows, a parent centred over its children. Positions stay
   * relative to the root's top-left; normalised once at the end. */
  const wOf = new Map(nodes.map((n) => [n.id, n.width as number]));
  const hOf = new Map(nodes.map((n) => [n.id, n.height as number]));
  const depthOf = new Map<string, number>([[root.id, 0]]);
  {
    const q: string[][] = [[root.id]];
    for (let d = 0; q[d]?.length; d++) {
      const next: string[] = [];
      for (const id of q[d]) for (const k of kidsOf.get(id) ?? []) {
        depthOf.set(k, d + 1);
        next.push(k);
      }
      if (next.length) q.push(next);
    }
  }
  const pos = new Map<string, {x: number; y: number}>();
  const sideH: number[] = [0, 0];
  const colW = new Map<string, number>(); /* `${side}:${depth}` */
  for (const side of [0, 1]) {
    const ids = units.map((u, i) => (i % 2 === side ? u : [])).flat();
    for (const id of ids) {
      const key = `${side}:${depthOf.get(id)}`;
      colW.set(key, Math.max(colW.get(key) ?? 0, wOf.get(id) ?? 0));
    }
    /* column x-offset per depth (relative to the centre line) */
    const colX = new Map<number, number>();
    let acc = 0;
    for (let d = 1; ; d++) {
      if (!colW.has(`${side}:${d}`)) break;
      colX.set(d, acc);
      acc += (colW.get(`${side}:${d}`) ?? 0) + COL_GAP;
    }
    let y = 0;
    for (const u of units) {
      if (units.indexOf(u) % 2 !== side) continue;
      for (const kid of u) y += place(kid, y, side, colX);
    }
    sideH[side] = y;
  }
  function place(id: string, yTop: number, side: number, colX: Map<number, number>): number {
    const kids = kidsOf.get(id) ?? [];
    const xCol = colX.get(depthOf.get(id) ?? 1) ?? 0;
    const w = wOf.get(id) ?? 0;
    const rootRight = wOf.get(root.id) ?? 0;
    const x = side === 0
      ? rootRight + SIDE_GAP + xCol + ((colW.get(`${side}:${depthOf.get(id) ?? 1}`) ?? 0) - w) / 2
      : -SIDE_GAP - xCol - (colW.get(`${side}:${depthOf.get(id) ?? 1}`) ?? 0) + ((colW.get(`${side}:${depthOf.get(id) ?? 1}`) ?? 0) - w) / 2;
    if (!kids.length) {
      pos.set(id, {x, y: yTop});
      return (hOf.get(id) ?? 0) + ROW_GAP;
    }
    let total = 0;
    let first = 0, last = 0;
    for (const [i, k] of kids.entries()) {
      if (i === 0) first = yTop + total;
      total += place(k, yTop + total, side, colX);
      last = pos.get(k)!.y;
    }
    const cy = (first + last) / 2;
    const y = Math.max(yTop, cy - (hOf.get(id) ?? 0) / 2);
    pos.set(id, {x, y});
    return Math.max(total, y + (hOf.get(id) ?? 0) - yTop + ROW_GAP);
  }

  /* NORMALISE — root on the centre line, everything in positive space. */
  const sideMax = Math.max(sideH[0], sideH[1], hOf.get(root.id) ?? 0);
  const rootY = (sideMax - (hOf.get(root.id) ?? 0)) / 2;
  let minX = Infinity, minY = Infinity;
  pos.set(root.id, {x: 0, y: rootY});
  for (const [id, p] of pos) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
  }
  for (const [id, p] of pos) pos.set(id, {x: p.x - minX, y: p.y - minY});

  /* GROUPS — bbox of members + the compiled banner geometry; the pass
   * stamps parentId itself (the layered 5b stamp never runs for this kind),
   * members go parent-relative (the React Flow model), the box CONTAINS. */
  for (const g of nodes.filter((n) => isGroup(n))) {
    const members = nodes.filter((n) => memberOf.get(n.id) === g.id && pos.has(n.id));
    if (!members.length) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const m of members) {
      const p = pos.get(m.id)!;
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x + (wOf.get(m.id) ?? 0));
      y1 = Math.max(y1, p.y + (hOf.get(m.id) ?? 0));
    }
    pos.set(g.id, {x: x0 - PAD, y: y0 - TOP});
    g.width = x1 - x0 + 2 * PAD;
    g.height = y1 - y0 + TOP + PAD;
    for (const m of members) {
      m.parentId = g.id;
      const p = pos.get(m.id)!;
      pos.set(m.id, {x: p.x - (x0 - PAD), y: p.y - (y0 - TOP)});
    }
  }

  for (const n of nodes) {
    const p = pos.get(n.id);
    if (p) n.position = {x: Math.round(p.x), y: Math.round(p.y)};
  }
  /* t_e098e326 R6: the side test once compared the child's RAW pos entry —
   * which for members is parent-RELATIVE after the group pass — against the
   * parent's ABSOLUTE x, so every right-side child read as left and the
   * connector left the root's LEFT face, crossed the root's own box and
   * swung a control point past the canvas edge (pinned: core->seq painted
   * from x=252 with a control at 939.5 on a 922-wide canvas). Resolve the
   * parent chain before asking which side the child is on. */
  const absX = (id: string): number => {
    const n = nodes.find((t) => t.id === id)!;
    const p = pos.get(id);
    if (!p) return 0;
    return (n.parentId ? absX(n.parentId) : 0) + p.x;
  };
  for (const e of build.edgeShells) {
    const p = pos.get(e.source), c = pos.get(e.target);
    if (!p || !c) continue;
    const childRight = absX(e.target) >= absX(e.source) + (wOf.get(e.source) ?? 0) / 2;
    e.sourceHandle = childRight ? 'right' : 'left';
    e.targetHandle = childRight ? 'left' : 'right';
  }
  return {errors, applied: true};
}
