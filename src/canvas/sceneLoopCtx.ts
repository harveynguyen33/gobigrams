/* feature-map home: src/canvas/sceneLoopCtx.ts */
/* SELFLOOP-PARITY (t_3f163496) — the scene-level occupancy context for the
 * canvas self-loop bow. The exporter threads busySides + routedPts into
 * selfLoopRoute's 6-arg call (t_43cb13eb); this module computes the SAME
 * context canvas-side in ONE pass over the store's edges/nodes, mirroring
 * exportScene's route chain (boxS/boxT → per-edge obstacles →
 * laneRoute/edgeRoute/stubEdgePath → obstacleDetour → routedPts; a self edge
 * captures {busy, segs} BEFORE its own route joins the list) so GoblinEdge's
 * selfLoopRoute call sees the same inputs and paints the same bow bytes as
 * buildSceneBody. Identity-cached per (edges, nodes) arrays — the store
 * replaces those arrays rather than mutating them, so the per-edge selector
 * pays O(1) after the first pass on any render with unchanged scene. */
import type {Edge, Node} from '@xyflow/react';
import {
  type RouteBox, edgeRoute, flattenRoutePts, laneRoute, selfLoopRoute, sideOfHandle,
} from '../export/edgeRoute';
import {absPosition, nodeSize, stubEdgePath} from '../export/exportScene';
import type {ExportEdge, ExportNode} from '../export/exportSvg';
import type {Side4} from '../canvas/edgeBend';
import {obstacleDetour} from '../../packages/gobi/src/model/export/obstacle';
import {tableRelRowY, matrixRelRowY} from '../../packages/gobi/src/model/tableWidth';
import {asShape} from '../../packages/gobi/src/model/nodes/shapes';

export type SceneLoopCtx = {obstacles: RouteBox[]; busy: Side4[]; segs: {x: number; y: number}[][]};

let lastEdges: unknown = null;
let lastNodes: unknown = null;
let cache: Map<string, SceneLoopCtx> | null = null;

/** Selector helper — one SceneLoopCtx per self edge, keyed by edge id. */
export function selfLoopCtxFor(edges: Edge[], nodes: Node[], id: string): SceneLoopCtx | null {
  if (edges !== lastEdges || nodes !== lastNodes) {
    cache = buildLoopCtx(edges as unknown as ExportEdge[], nodes as unknown as ExportNode[]);
    lastEdges = edges;
    lastNodes = nodes;
  }
  return cache?.get(id) ?? null;
}

function buildLoopCtx(edges: ExportEdge[], nodes: ExportNode[]): Map<string, SceneLoopCtx> {
  const out = new Map<string, SceneLoopCtx>();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const abs = new Map(nodes.map((n) => [n.id, absPosition(n, byId)]));
  const isGroup = (n: ExportNode) => asShape(n.data?.shape) === 'group';
  /* P2-REPAIR (t_b4d49c8d): guard on the columns array's LENGTH, not its
   * nullishness — a matrix node's columns is ALWAYS [] (truthy). */
  const relRowYFor = (n: ExportNode) =>
    (Array.isArray(n.data?.columns) && (n.data?.columns as unknown[]).length > 0
      ? tableRelRowY(n.data?.columns)
      : undefined)
      ?? matrixRelRowY((n.data as {matrix?: {header: string[]; rows: {cells: string[]}[]} | undefined}).matrix);
  const bodyBoxes = nodes.filter((n) => !isGroup(n))
    .map((n) => ({id: n.id, box: {...abs.get(n.id)!, ...nodeSize(n)} as RouteBox}));
  const routedPts: {x: number; y: number}[][] = [];
  let selfN = 0; /* ERD-CARDINALITY — self-edges alternate bow direction by board order. */
  for (const e of edges) {
    const src = byId.get(e.source);
    const tgt = byId.get(e.target);
    if (!src || !tgt) continue;
    const boxS = {...abs.get(src.id)!, ...nodeSize(src), relRowY: relRowYFor(src)};
    const boxT = {...abs.get(tgt.id)!, ...nodeSize(tgt), relRowY: relRowYFor(tgt)};
    const obstacles = bodyBoxes.filter((b) => b.id !== src.id && b.id !== tgt.id).map((b) => b.box);
    if (e.source === e.target) {
      /* SELFLOOP-OCCUPANCY — sides of this node already carrying another
       * edge's handle, plus every prior edge's flattened route (snapshot at
       * call time; the exporter hands selfLoopRoute the live array, which is
       * read synchronously — identical contents). */
      const busy = edges.filter((e2) => e2 !== e && (e2.source === e.source || e2.target === e.source))
        .map((e2) => e2.source === e.source ? sideOfHandle(e2.sourceHandle) : sideOfHandle(e2.targetHandle))
        .filter((x): x is Side4 => !!x);
      out.set(e.id, {obstacles, busy, segs: routedPts.slice()});
      /* The bow never takes obstacleDetour (t_0405002f: the pass would rewrite
       * the bow into rail geometry) — but it still lands in routedPts. */
      const route = selfLoopRoute(boxS, e.sourceHandle, e.targetHandle, selfN++, obstacles,
        {busy, segs: routedPts})
        ?? laneRoute(e, boxS, boxT) ?? edgeRoute(e, boxS, boxT) ?? stubEdgePath(e, src, tgt, abs);
      routedPts.push(flattenRoutePts(route.d));
      continue;
    }
    let route = laneRoute(e, boxS, boxT) ?? edgeRoute(e, boxS, boxT) ?? stubEdgePath(e, src, tgt, abs);
    /* P1 COMMIT 3 — the detour pass joins the seg list AFTER the detour so the
     * next self-loop tests against the final geometry. */
    if (obstacles.length > 0) route = obstacleDetour(route, {boxes: obstacles});
    routedPts.push(flattenRoutePts(route.d));
  }
  return out;
}
