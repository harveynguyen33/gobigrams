/* ROUND AY items 2+3 — the resolved SCENE (src/export/exportScene.ts).
 *
 * OPTION B's spine: ONE function turns (nodes, edges, theme, tokens,
 * measurer) into a fully-resolved Scene — absolute coordinates, literal
 * colours, per-line text with baked baseline y, no var()/color-mix()/
 * currentColor anywhere downstream. After buildScene returns, NOTHING reads
 * the DOM or CSS again: `emitSvg(scene)` (exportSvg.ts) is a pure function
 * of (Scene, ctx).
 *
 * What moves here (out of exportSvg's emit loop):
 * - the measurer passes (text rect, rows fonts, run x, baselineTops, icon,
 *   edgePath, edgeLabelFont) — they run ONCE per element, measured off the
 *   themed clone the caller mounted (D1: the clone stays the layout
 *   measurer);
 * - every colour resolution through the existing resolveVar/resolveColor/
 *   tokens chain (D3: resolved at scene build only);
 * - positions through absPosition (the parentId chain);
 * - each row's baselineY = measuredTop + cachedAscent(family, size, weight)
 *   from the item-1 cache, and each line's wrap from the cache (D2:
 *   measured once).
 *
 * Bounds (item 3, spec §3): from the emitted content group's getBBox when a
 * DOM is available (parse the emitted content, mount hidden, measure), union
 * with the ANALYTIC marker extents (markers are not getBBox geometry) and
 * half the max stroke width, inflated by pad. The stub/harness path (no
 * DOM) keeps the deterministic node-box arithmetic, recorded as
 * `boundsSource: 'boxes'` vs 'bbox' so a harness can assert which ran.
 *
 * Purveyance kept verbatim from the AR/AX emitter: the marker contract
 * (markerEnd w/h verbatim, markerUnits="strokeWidth"), the AR-2 label
 * storage (e.label only), the AV icon lift (resolved ink), the AX row model
 * (runs/baselineTops).
 */

import {resolveColor, COLOR_VAR, isColorKey} from '../colors';
import {asShape, SHAPE_TOP_FACE} from '../nodes/shapes';
import {rotatedExtent, paintRotation} from '../rotation';
import {labelAnchor, labelPlatePaint, type LabelPos} from '../edgeLabel';
import {
  type ExportNode, type ExportEdge, type ExportInput,
  type TextRect,
} from './exportSvg';
import {getTextMetrics, getTextAscent, type TextWidthFn, type TextAscentFn} from '../textMetrics';
/* ROUND GOBI-TEXT — the sheet's own edge-label font (11px semibold): the
 * headless door cannot measure it, so ONE leaf constant supplies it. */
import {EDGE_LABEL_FONT} from '../labelMetrics';
/* ROUND GOBI-TEXT — the align → SVG text-anchor mapping for the DOM-less path. */
import {alignAnchor} from '../textStyle';
/* GOBI-CONNECT — the headless route (handle-aware), the ONE owner of the
 * anchor arithmetic + the generator call for a DOM-less export. */
import {edgeRoute, selfLoopRoute, laneRoute, markerKindOf, sideOfHandle, flattenRoutePts, type RoutedPath, type RouteBox} from './edgeRoute';
import {type Side4} from '../edgeBend';
/* P1-ROUTING commit 3 (t_87028cdf) — the post-route obstacle pass. */
import {obstacleDetour} from './obstacle';
import {tableRelRowY, matrixRelRowY} from '../tableWidth';
/* ROUND GOBI-TEXT3 — the DOM-less vertical placement (a leaf: no cycle). */
import {vAlignRows, rowsExtent} from './textVAlign';

/* ------------------------------------------------------------------ types */

export type SceneTextRow = {
  x: number;
  baselineY: number;
  content: string;
  size: number;
  weight: number;
  fill: string;
  family?: string;
  spacing?: number;
  anchor?: string;
};

export type SceneIcon = {
  x: number; y: number; w: number; h: number;
  viewBox: string;
  primitives: Array<{tag: string; attrs: Record<string, string>}>;
  stroke: string; strokeWidth: number; fill: string;
};

export type SceneNode = {
  id: string;
  absX: number; absY: number;
  w: number; h: number;
  kind: string;               /* 'goblin' | 'label' | 'table' | 'note' | 'group' | 'customshape' */
  accent: string;             /* the node's resolved accent (fill/stroke/frame) */
  frame?: string;             /* pre-serialized shape-frame markup, literal colours */
  icon?: SceneIcon | null;
  title?: string;             /* label/group title text */
  /** P6 — a lane band's owner rail (data.lane from the compiler's pass). */
  laneRail?: {eyebrow: string; label: string};
  sub?: string;
  rows: SceneTextRow[];       /* per-line text rows, baselineY baked */
  rawSvg?: string;            /* customshape: the user SVG string, verbatim */
  textRect?: TextRect | null; /* the measured block (tableMarkup consumes it) */
  data?: Record<string, unknown> | null;
  /** P2 (R6 §d) — the MATRIX table's column tracks as proportions of the
   *  box width (each = its measured width over the total). Measured HERE,
   *  where the injected measurer lives; tableMarkup only paints. */
  matrixTracks?: number[];
  /** ROUND ROTATE — paint rotation in degrees, normalised (-180, 180].
   *  Undefined = 0 = the emitter writes no transform (byte-identical export
   *  for unrotated boards). Includes the K5 post-it tilt exactly like the
   *  canvas root's inline transform — ONE number, one painter. */
  rotation?: number;
};

export type SceneEdge = {
  id: string;
  d: string;
  color: string;
  strokeWidth: number;
  /** DASHED-EXPORT (t_4a50be14) — the edge's own stroke pattern, read from
   *  `style.strokeDasharray` (makeEdge's EDGE_DASH table) so the file paints
   *  the same dash the canvas does. Absent = solid. */
  dashArray?: string;
  marker: {w: number; h: number};
  /** ERD-CARDINALITY — the declared marker kind per end (a CrowFoot word or an
   *  RF arrow sentinel). The emitter paints a DISTINCT glyph per kind, so the
   *  exported file carries the same cardinality the canvas draws. */
  markerStartKind?: string;
  markerEndKind?: string;
  /** ROUND-AB item 4 — EDGE IDENTITY: the endpoint node ids, carried so the
   *  emitter can stamp `data-ar-edge="source target"` on the edge path (the
   *  opt-in interactive layer keys its hover rules off it; downstream tools
   *  can trace a path to its endpoints without recompiling the board).
   *  OPTIONAL: direct Scene builders without endpoints stay valid. */
  source?: string;
  target?: string;
  label?: {
    x: number; y: number; row: SceneTextRow;
    /** ROUND GOBI-TEXT — the plate, resolved from the SAME three states the
     *  canvas declares as classes (`.edge-label.lb-none|lb-surface|lb-outline`):
     *  `transparent`/`transparent` for `none` (the DEFAULT), `--surface` (or the
     *  stored `labelBgKey`) for `surface`, and the stored colour / `transparent`
     *  fill with a `--border-strong` hairline for `outline`.
     *  ROUND GOBI-TEXT3 — `halo` is the literal `--bg` and is present ONLY for
     *  `none`, the state that draws no plate: the canvas keeps such a label
     *  legible with a `--bg` text-shadow, and the emitter paints the same ring
     *  as a `paint-order="stroke"` stroke on the glyphs (SVG has no
     *  text-shadow). `plateFill`/`plateStroke` are meaningless when a halo is
     *  set — nothing is painted behind it. */
    plateFill?: string; plateStroke?: string; halo?: string;
  };
};

export type Bounds = {minX: number; minY: number; maxX: number; maxY: number};

export type Scene = {
  theme: string;
  bg: string;
  surface: string;
  dim: string;
  fg: string;
  nodes: SceneNode[];
  edges: SceneEdge[];
  groups: SceneNode[];
  /** Where the bounds came from: 'bbox' = the mounted content group's
   *  getBBox + analytic marker extents + half stroke; 'boxes' = the
   *  deterministic node-box arithmetic (the harness/stub path). */
  boundsSource: 'bbox' | 'boxes';
  bounds: Bounds;
  pad: number;
};

export type BuildSceneCtx = {
  /** Mount a serialized content-group string hidden in the document and
   *  measure its getBBox. Supplied by the browser caller; absent in the
   *  Node harness (→ 'boxes' bounds). Returns null when no DOM is usable. */
  measureContentBounds?: (contentGroup: string) => Bounds | null;
  /** Await document.fonts readiness, bounded (spec §1: race a 2 s timeout,
   *  then measure anyway). Optional — the harness passes nothing. */
  awaitFonts?: () => Promise<void>;
  /** Max marker extent box per edge (analytic). Default: the AU-3 numbers. */
  fontFamilyOf?: (kind?: 'mono' | 'sans') => string | undefined;
};

/* ------------------------------------------------------------------ utils */

const num = (v: unknown): number | null =>
  typeof v === 'number' && isFinite(v) ? v : null;

export function nodeSize(n: ExportNode): {w: number; h: number} {
  const w = num(n.measured?.width) ?? num(n.style?.width as number | undefined) ?? 180;
  const h = num(n.measured?.height) ?? num(n.style?.height as number | undefined) ?? 90;
  return {w: Math.max(w, 4), h: Math.max(h, 4)};
}

/** DEFECT-3's absolute-position resolver, moved here verbatim (parentId
 *  chain, cycle-guarded). */
export function absPosition(n: ExportNode, byId: Map<string, ExportNode>): {x: number; y: number} {
  let x = n.position.x, y = n.position.y;
  let pid = n.parentId ?? null;
  const guard = new Set<string>();
  while (pid && !guard.has(pid)) {
    guard.add(pid);
    const p = byId.get(pid);
    if (!p) break;
    x += p.position.x; y += p.position.y;
    pid = p.parentId ?? null;
  }
  return {x, y};
}

function resolveVar(value: string, tokens: Record<string, string>): string {
  const m = /^var\(\s*(--[A-Za-z0-9-]+)\s*(?:,\s*([^)]+))?\)$/.exec(value.trim());
  if (!m) return value;
  const fromMap = tokens[m[1]];
  if (fromMap) return fromMap;
  return m[2] ? m[2].trim() : value;
}

export function nodeAccent(n: ExportNode, tokens: Record<string, string>): string {
  return resolveVar(resolveColor(n.data), tokens);
}

/** The AU-3 route fallback when no live element exists (the harness path). */
export function stubEdgePath(e: ExportEdge, s: ExportNode, t: ExportNode,
  abs: Map<string, {x: number; y: number}>): {
    d: string; start: {x: number; y: number}; end: {x: number; y: number};
  } {
  const ss = nodeSize(s), ts = nodeSize(t);
  const sp = abs.get(s.id)!, tp = abs.get(t.id)!;
  const x1 = sp.x + ss.w / 2, y1 = sp.y + ss.h / 2;
  const x2 = tp.x + ts.w / 2, y2 = tp.y + ts.h / 2;
  return {d: `M ${x1},${y1} L ${x2},${y2}`, start: {x: x1, y: y1}, end: {x: x2, y: y2}};
}

/** `.node-body`'s horizontal padding (`styles.css: 'padding: 14px 18px 14px'`).
 *  The canvas centres node text inside this content box, so a DOM-less export
 *  must use it too; the number lives here and nowhere else in this path. */
const BODY_PAD_X = 18;

/* NODE-TEXT-CENTER (2026-11-03) — the side-rail fractions the sheet's
 * `--body-inset` registry reserves for the two DECORATED silhouettes (the
 *  queue's dot rail, divider x=62 of 200; the actor's person badge, ends
 *  x=58). Reserved on BOTH sides so the DOM-less text box stays centred in
 *  the node while clearing the decoration; at the palette width 290 that
 *  leaves >= 14px of air past each decoration. The sheet is the source of
 *  truth — checks/round-node-text-center.mjs (nt4a) asserts this table equals
 *  the sheet's queue/actor rows, so the two cannot drift. */
const RAIL_FRACTION: Partial<Record<string, number>> = {queue: 0.36, actor: 0.34};

/* GOBI-TEXT-FIT (R2) — where the decoration actually ENDS (the queue's
 * divider x=62 of 200; the actor's badge path x=58), as a width fraction.
 * The reserve alone does not guarantee AIR: at the 190px CSS floor
 * 0.36·w − 0.31·w = 9.5px < 12px of clearance, so the text box also takes a
 * hard 12px past the band end — whichever side is wider wins. */
const RAIL_END_FRACTION: Partial<Record<string, number>> = {queue: 0.31, actor: 0.29};

/* GOBI-WRAP-RULES N2 — the air a text block keeps BELOW a top face's rim
 * (SHAPE_TOP_FACE); the harness floor is rim + 4, this buys one more. */
const RIM_PAD = 5;

/* NOTE-TEXT-RENDER (t_8fbc6234) — the air a grown note keeps below its last
 * line, mirroring the canvas note's own bottom padding (`.note-node` 12px). */
const NOTE_FIT_PAD = 10;

/* ------------------------------------------------------- text row building */

/** The wrap for ONE block, served through the item-1 cache. `measure` is the
 *  injected width fn; the cache stops re-measuring on replays. */
function cachedWrap(
  text: string, maxWidth: number,
  font: {family: string; size: number; weight: number; spacing: number},
  widthOf: TextWidthFn, ascentOf: TextAscentFn,
): {lines: string[]; ascent: number} {
  const m = getTextMetrics(
    {text, family: font.family, size: font.size, weight: font.weight,
     spacing: font.spacing, maxWidth},
    widthOf, ascentOf);
  return {lines: m.lines, ascent: m.ascent};
}

const estimateTextWidth = (text: string, o: {size: number; spacing?: number}): number =>
  text.length * o.size * 0.6 + Math.max(0, text.length - 1) * (o.spacing ?? 0);

/** Node text rows (kicker / title(+wrap) / sub / metric) — the AX row model
 *  with the wrap and ascent served from the cache. Baselines bake as
 *  measuredTop + cachedAscent; x is the measured run x. */
export function buildNodeRows(
  n: ExportNode, box: {w: number; h: number}, t: TextRect,
  ink: {fg: string; dim: string}, accent: string,
  widthOf: TextWidthFn, ascentOf: TextAscentFn,
): SceneTextRow[] {
  const d = (n.data ?? {}) as Record<string, unknown>;
  /* ACTIVATION-LABEL (LEDGER-2 S1) — a 30px bar has no label band; without this
     the DOM-less door wrapped the title into a 14px column. The sheet hides the
     same elements (.node.shape-activation .lo-title/.lo-sub). */
  if (String((n.data as Record<string, unknown> | null)?.shape ?? '') === 'activation') return [];
  const title = String(d.title ?? d.label ?? n.id);
  const rows: SceneTextRow[] = [];
  const titleTop = t.baselineTops?.title;
  const yTitleStart = titleTop
    ? titleTop.top + titleTop.ascent
    : t.y + Math.min(t.size, box.h > 60 ? 16 : box.h * 0.3) + 4;
  const xRow = t.x;
  /* ROUND GOBI-TEXT — with NO measurement (`t.runs` absent: the headless door
     and every stub) the exporter must place the runs itself, and the node's own
     `textStyle.align` is exactly what the canvas would honour: centre anchors
     the text block's MIDDLE, right anchors its END. A measured rect already
     reflects the CSS, so the derivation is skipped there.
     FIRST-VISIT (2026-11-01) — the fallback is now CENTER: the card body's
     no-write value moved from left to center (alignForBody), so an UNALIGNED
     node must anchor middle here too or the headless export would disagree
     with the canvas it cannot see. */
  const storedAlign = (d.textStyle as {align?: string} | undefined)?.align;
  const anchor = t.runs ? undefined : alignAnchor(storedAlign ?? 'center');
  const place = (x: number) => (anchor === 'middle' ? x + t.w / 2 : anchor === 'end' ? x + t.w : x);
  const runOf = (row: 'kicker' | 'title' | 'sub' | 'metric'): number =>
    place(t.runs?.[row]?.x ?? xRow);
  const topOf = (row: 'kicker' | 'sub' | 'metric', legacyOffset: number): number => {
    const bt = t.baselineTops?.[row];
    return bt ? bt.top + bt.ascent : yTitleStart + legacyOffset;
  };
  let y = yTitleStart;
  const hasSub = d.sub && typeof d.sub === 'string';
  const hasMetric = d.metric && typeof d.metric === 'string';
  /* GOBI-TEXT-FIT (R3) — a label-only body renders NO kicker row (the canvas'
     label-only branch paints one centred sentence; the kind label is not
     prose). The MEASURED path agrees by construction: that branch renders no
     .node-kicker element, so the measurer reports no kicker row at all. */
  const hasKicker = d.body !== 'label-only' && d.kicker && typeof d.kicker === 'string' && d.kicker !== title;

  const kickerFont = t.rows?.kicker;
  const subFont = t.rows?.sub;
  const metricFont = t.rows?.metric;
  const titleFamily = t.family || '';

  if (hasKicker) {
    /* GOBI-TEXT-FIT (R1) — a long authored kicker WRAPS like the title (one
       long line painted past the box borders before). A kicker that already
       fits emits BYTE-IDENTICAL rows, so no existing board changes. Extra
       lines step the kicker's own line pitch and push the title down: the
       trailing `y =` already carries the shift, exactly as the canvas' flex
       column stacks a wrapped kicker above the title. */
    const kickSize = kickerFont?.size ?? 9.5;
    const kickWeight = kickerFont?.weight ?? 500;
    const kickSpacing = kickerFont?.spacing ?? 1.1;
    const kickLine = Math.round(kickSize * 1.35);
    const kickX = runOf('kicker');
    const kickText = String(d.kicker).toUpperCase();
    const kickAvail = t.runs ? Math.max(12, t.x + t.w - kickX) : Math.max(12, t.w);
    const kickLines = widthOf(kickText, {size: kickSize, weight: kickWeight, spacing: kickSpacing, family: kickerFont?.family}) <= kickAvail
      ? [kickText]
      : cachedWrap(kickText, kickAvail, {family: kickerFont?.family ?? '', size: kickSize, weight: kickWeight, spacing: kickSpacing}, widthOf, ascentOf).lines;
    const yKick0 = t.baselineTops?.kicker
      ? t.baselineTops.kicker.top + t.baselineTops.kicker.ascent
      : yTitleStart - 15;
    kickLines.forEach((ln, i) => {
      rows.push({
        x: kickX, baselineY: yKick0 + i * kickLine, content: ln,
        size: kickSize, weight: kickWeight,
        /* ROUND-AB A2 — the kicker is a DIM row (styles.css .node-kicker
           color: var(--dim)), never the title's fg: read the ladder row's
           resolved fill first, then the ink's dim literal. */
        fill: kickerFont?.fill || ink.dim, spacing: kickSpacing,
        family: kickerFont?.family,
      });
    });
    y = Math.max(y, yKick0 + (kickLines.length - 1) * kickLine + 15);
  }

  const availW = Math.max(12, t.titleW ?? t.w);
  const {lines: wrapped} = cachedWrap(
    title, availW,
    {family: titleFamily, size: t.size, weight: t.weight, spacing: t.spacing ?? 0},
    widthOf, ascentOf);
  const lineHeight = Math.round(t.size * 1.35);
  const otherRows = (hasSub ? lineHeight : 0) + (hasMetric ? 20 : 0);
  let useWrapped = wrapped;
  if (t.h > 0 && otherRows > 0) {
    const budget = (t.y + t.h) - (y - lineHeight * 0.35);
    const maxLines = lineHeight > 0 ? Math.max(1, Math.floor(budget / lineHeight)) : 1;
    if (useWrapped.length > maxLines) useWrapped = useWrapped.slice(0, maxLines);
  }

  useWrapped.forEach((ln, i) => {
    const baseline = titleTop
      ? titleTop.top + titleTop.ascent + i * lineHeight
      : y + i * lineHeight;
    rows.push({
      x: runOf('title'), baselineY: baseline, content: ln,
      size: t.size, weight: t.weight, fill: t.fill || ink.fg,
      family: titleFamily || undefined,
      spacing: t.spacing ? t.spacing : undefined,
    });
  });
  y += (useWrapped.length - 1) * lineHeight;

  if (hasSub) {
    /* GOBI-TEXT-FIT (R1/R2) — the sub WRAPS like the title. It used to be one
       long line: centred over its box it painted past both borders (measured
       +7.3px each side on a 39-char sub) and straight across the queue's dot
       rail (463px² on a 20-char sub at width 290). A line that already fits
       emits BYTE-IDENTICAL rows. The wrap width is the row's own box: the
       derived (DOM-less) box already reserves the rail band on both sides, a
       measured box wraps from the sub's run x to the body's right edge — the
       same width the DOM wraps .node-sub at. Extra lines clamp to the box's
       remaining height (the canvas clips at the body bottom, so lines past
       the budget are painted nowhere); ONE line always renders. */
    const subSize = subFont?.size ?? 11.5;
    const subWeight = subFont?.weight ?? 450;
    const subLine = Math.round(subSize * 1.35);
    const subX = runOf('sub');
    const subAvail = t.runs ? Math.max(12, t.x + t.w - subX) : Math.max(12, t.w);
    const subText = String(d.sub);
    const subLines = widthOf(subText, {size: subSize, weight: subWeight, family: subFont?.family}) <= subAvail
      ? [subText]
      : cachedWrap(subText, subAvail, {family: subFont?.family ?? '', size: subSize, weight: subWeight, spacing: 0}, widthOf, ascentOf).lines;
    /* A measured box clips at its own bottom (the real DOM body); the DOM-less
       box's h is the stub's GUESS (61px, no element to read), so the node's own
       height is the honest clip — vAlignRows re-centres the block in it. The
       legacy first baseline sits one line under the TITLE'S LAST line (a
       wrapped title or kicker pushes it down, exactly as the canvas' flex
       column does); a 1-line block keeps today's exact number. */
    y = t.baselineTops?.sub
      ? t.baselineTops.sub.top + t.baselineTops.sub.ascent
      : Math.max(y, yTitleStart) + lineHeight;
    const subBudget = (t.runs ? t.y + t.h : box.h) - (y - subLine * 0.35);
    const subMax = Math.max(1, Math.floor(subBudget / subLine));
    subLines.slice(0, subMax).forEach((ln, i) => {
      rows.push({
        x: subX, baselineY: y + i * subLine, content: ln,
        size: subSize, weight: subWeight,
        fill: ink.dim, family: subFont?.family,
      });
    });
  }
  if (hasMetric) {
    y = topOf('metric', hasSub ? 20 : lineHeight + 20);
    rows.push({
      x: runOf('metric'), baselineY: y,
      content: String(d.metric) + (d.metricUnit ? ` ${d.metricUnit}` : ''),
      size: metricFont?.size ?? 20, weight: metricFont?.weight ?? 700,
      fill: accent, family: metricFont?.family,
    });
  }
  /* ROUND GOBI-TEXT — the derived anchor rides on every row (the emitter only
     writes `text-anchor` when it is not `start`, so an unaligned node is
     byte-identical). */
  return anchor && anchor !== 'start' ? rows.map((r) => ({...r, anchor})) : rows;
}

/* ------------------------------------------------------------- buildScene */

/** The synchronous scene BODY: no awaits inside — the async entry below is
 *  the fonts-aware wrapper. Every measurer pass runs ONCE here (D1), every
 *  colour resolves through the token chain (D3), every wrap/baseline goes
 *  through the item-1 cache (D2). */
export function buildSceneBody(input: ExportInput): Scene {
  const pad = input.pad ?? 24;
  const tokens = input.tokens;
  const measurer = input.measurer;
  const nodes = input.nodes.filter(n => n && typeof n.id === 'string');
  const byId = new Map(nodes.map(n => [n.id, n]));
  const edges = input.edges.filter(e => e && byId.has(e.source) && byId.has(e.target));
  const abs = new Map(nodes.map(n => [n.id, absPosition(n, byId)]));
  const widthOf: TextWidthFn = measurer.measureText
    ? (s, o) => measurer.measureText!(s, o)
    : (s, o) => estimateTextWidth(s, o);
  const ascentOf: TextAscentFn = ({size, weight, family}) => {
    /* the domMeasurer's real Mg-probe rides the measurer as the ROUND AY
     * `ascentOf` extension (optional); stub measurers fall to the 0.78em
     * floor the domMeasurer itself uses as its last resort. */
    const hook = (measurer as {ascentOf?: (o: {size: number; weight: number; family?: string}) => number}).ascentOf;
    if (hook) return hook({size, weight, family});
    return size * 0.78;
  };
  const ink = {
    fg: tokens['--fg'] || '#e8e8ea',
    dim: tokens['--dim'] || '#8a8a92',
    surface: tokens['--surface'] || '#141417',
    bg: tokens['--bg'] || '#0b0b0d',
  };

  const isGroup = (n: ExportNode) => asShape(n.data?.shape) === 'group';

  /** A node's TEXT BOX. A measurer with a DOM reports the element's rect; one
   *  without (`runs` absent — the `alignAnchor` signal) cannot, and a fixed box
   *  centres EVERY node at the same x (measured: -6px at 190, -56px at 290).
   *  So the SCENE derives it from the node's own width; BODY_PAD_X is the ONE
   *  number. Every shape body is inset symmetrically, so this centres them all.
   *
   *  NODE-TEXT-CENTER (2026-11-03) — the two DECORATED silhouettes reserve
   *  their side rail on BOTH sides, exactly as the sheet's `--body-inset`
   *  registry does (RAIL_FRACTION below mirrors its queue/actor rows; the
   *  harness round-node-text-center nt4a asserts the two tables agree), so the
   *  DOM-less door never paints text across the queue's dot rail or the
   *  actor's badge. The vertical default is the rect band's own top (2%) —
   *  where the canvas starts a `valign:top` block; a MIDDLE block is
   *  re-centred by `vAlignRows` either way. */
  const textBox = (n: ExportNode, s: {w: number; h: number}): TextRect | null => {
    const t = measurer.text(n.el);
    if (t && t.runs) return t;
    const shp = String(asShape(n.data?.shape) ?? '');
    const rail = RAIL_FRACTION[shp] ?? null;
    const side = rail != null
      ? Math.max(Math.round(rail * s.w), Math.round((RAIL_END_FRACTION[shp] ?? rail) * s.w) + 12)
      : BODY_PAD_X;
    /* GOBI-WRAP-RULES N2 — a shape whose outline spends height on a TOP FACE
       (the cylinder's rim, the storage lid: SHAPE_TOP_FACE) starts its text
       band BELOW the rim (rim + RIM_PAD), not where the rect band starts —
       the kicker otherwise sits on the cylinder's front arc (measured 47.8 vs
       rim bottom 50.8 on a 145 px node). Shapes without a top face keep the
       box they already had. */
    const faceFrac = SHAPE_TOP_FACE[shp];
    const faceTop = faceFrac != null ? Math.max(s.h * 0.02, faceFrac * s.h + RIM_PAD) : null;
    const base = t ?? {y: s.h * 0.02, h: s.h * 0.96, size: 14.5, weight: 650, fill: ink.fg, anchor: 'start'};
    return {...base,
      y: faceTop ?? base.y, h: faceTop != null ? Math.max(12, s.h - faceTop - s.h * 0.02) : base.h,
      x: side, w: Math.max(12, s.w - side * 2)};
  };

  /** ROUND GOBI-TEXT3 — a DOM-LESS block is placed ARITHMETICALLY, from the
   *  node's own stored `vAlign` (see textVAlign.ts: the sheet's
   *  `justify-content` needs a layout engine the headless door has not got).
   *  A measured rect already reflects the CSS, so it is left untouched.
   *  GOBI-WRAP-RULES N2 — a top-face shape centres its block in the band
   *  BELOW the rim (bandTop), not the full box, so the first row clears the
   *  rim's arc by RIM_PAD. */
  const placeRows = (n: ExportNode, s: {w: number; h: number}, t: TextRect | null, rows: SceneTextRow[]): SceneTextRow[] => {
    if (t && t.runs) return rows;
    const shp = String(asShape(n.data?.shape) ?? '');
    const bandTop = SHAPE_TOP_FACE[shp] != null ? SHAPE_TOP_FACE[shp]! * s.h + RIM_PAD : 0;
    return vAlignRows(rows, s.h, (n.data?.textStyle as {vAlign?: string} | undefined)?.vAlign, ascentOf, bandTop);
  };

  /* ---- nodes */
  const sceneNodes: SceneNode[] = [];
  const sceneGroups: SceneNode[] = [];
  for (const n of nodes) {
    /* GROUP-LOGICAL (t_eb8fab7e): the React Flow logical group (type 'group', NOT the palette's shape:'group' frame) paints nothing on the canvas and exports NOTHING — its members alone define the scene and the bounds, so an export is byte-identical with and without it. */
    if (n.type === 'group' && !(n.data as any)?.shape) continue;
    const s = nodeSize(n);
    const p = abs.get(n.id)!;
    const accent = nodeAccent(n, tokens);
    const type = n.type ?? (n.data?.columns ? 'table' : 'goblin');
    const kind = isGroup(n) ? 'group' : type;
    const sn: SceneNode = {
      id: n.id, absX: p.x, absY: p.y, w: s.w, h: s.h,
      kind, accent, rows: [], data: n.data ?? null,
      /* NOTE-PARITY — the PAINTED angle via paintRotation, the SAME function
       * the canvas paints (geometry + the K5 postit tilt, ONE definition in
       * rotation.ts). The emitter turns 0 back into no transform, and the
       * BOUNDS pass below uses the same painted angle, so a tilted note's
       * rotated footprint stays inside the viewBox. */
      rotation: paintRotation(n.data ?? {}),
    };
    if (kind === 'group') {
      /* ROUND GOBI-GROUP-BANNER — no childBounds re-fit here any more: the
       * emitter paints the AUTHORED box (absX/absY + nodeSize), matching the
       * canvas, so the compiled 68px banner inset survives every export door.
       * The old members-bounds ± 12 computation is deleted with its only
       * reader; a memberless group also paints its authored box. */
      const gt = measurer.text(n.el);
      const title = String(n.data?.title ?? n.id);
      const gtf = gt?.rows?.groupTitle;
      sn.title = title;
      sn.textRect = gt ?? null;
      /* P6 (t_d96961b5) — a lane band paints its label INTO the owner rail
       * (left strip, GOBI_LANE_RAIL wide) instead of the top banner: the
       * eyebrow row ("LANE n") over the band's name, both rail-centred. */
      const lane = (n.data as {lane?: number} | undefined)?.lane;
      if (lane !== undefined) {
        sn.laneRail = {eyebrow: `LANE ${lane}`, label: title};
        sn.rows = [
          {x: 50, baselineY: 42, content: sn.laneRail.eyebrow, size: 9, weight: 550, fill: ink.dim, spacing: 1, anchor: 'middle'},
          {x: 50, baselineY: 60, content: title, size: gtf?.size ?? 11, weight: gtf?.weight ?? 650, fill: gt?.fill || ink.fg, spacing: gtf && gtf.spacing ? gtf.spacing : 1, anchor: 'middle'},
        ];
      } else {
        sn.rows = [{
          x: 10, baselineY: 14, content: title,
          size: gtf?.size ?? 10.5, weight: gtf?.weight ?? 550,
          fill: gt?.fill || ink.dim, family: gtf?.family,
          spacing: gtf && gtf.spacing ? gtf.spacing : 1,
        }];
      }
      sceneGroups.push(sn);
      continue;
    }
    if (kind === 'label') {
      const lt = measurer.text(n.el);
      /* NOTE-TEXT-RENDER (bug 2, t_8fbc6234) — a label node's text lives in
       * data.text (adapter + canvas LabelNode read it); the id used to win. */
      sn.title = String(n.data?.text ?? n.data?.title ?? n.id);
      sn.sub = n.data?.sub ? String(n.data.sub) : undefined;
      sn.textRect = lt ?? null;
      sn.rows = [{
        x: s.w / 2, baselineY: lt ? lt.y + lt.size + 4 : s.h / 2,
        content: sn.title,
        size: lt?.size ?? 14.5, weight: lt?.weight ?? 650,
        fill: lt?.fill || ink.fg, anchor: 'middle',
      }];
      if (sn.sub) {
        sn.rows.push({
          x: s.w / 2, baselineY: (lt ? lt.y + lt.size + 4 : s.h / 2) + 18,
          content: sn.sub, size: 11.5, weight: 450, fill: ink.dim, anchor: 'middle',
        });
      }
      sceneNodes.push(sn);
      continue;
    }
    if (kind === 'customshape') {
      const svg = typeof n.data?.svg === 'string' && n.data.svg ? n.data.svg : '';
      sn.rawSvg = svg || undefined;
      sceneNodes.push(sn);
      continue;
    }
    if (asShape(n.data?.shape) === 'note') {
      const nt = measurer.text(n.el);
      const noteText = nt
        ? (nt.family || measurer.defaultFamily
            ? {...nt, family: nt.family ?? measurer.defaultFamily!('sans')}
            : nt)
        : nt;
      sn.frame = 'note';
      /* NOTE-PARITY — the note's canvas glyph (`.ds-postit-mark svg`) joins
       * the export via the same measurer the generic channel uses. */
      sn.icon = measurer.icon?.(n.el) ?? null;
      sn.textRect = noteText ?? null;
      if (noteText?.runs) {
        /* NOTE-TEXT-RENDER — a MEASURED note: the rows are the truth, but the
         * canvas paints the post-it at CONTENT height, so the rect grows. */
        const rows = buildNodeRows(n, s, noteText, {fg: ink.fg, dim: ink.dim}, accent, widthOf, ascentOf);
        sn.h = Math.max(s.h, Math.ceil(rowsExtent(rows, ascentOf).bottom) + NOTE_FIT_PAD);
        sn.rows = placeRows(n, s, noteText, rows);
      } else {
        /* NOTE-TEXT-RENDER (bug 1, t_8fbc6234) — the DOM-less note's box was
         * sized (180x64) BEFORE any wrap existed, so wrapped lines painted
         * below the rect. Build UNCLAMPED, grow to the painted extent
         * (+NOTE_FIT_PAD), rebuild against the FINAL box (a clamped-away sub
         * line comes back), re-centre; a fitting note keeps its box. */
        const base: TextRect = noteText ?? {x: 10, y: 8, w: s.w - 20, h: s.h - 16, size: 12, weight: 500, fill: ink.fg, anchor: 'start'};
        const noteInk = {fg: ink.fg, dim: ink.dim};
        const unclamped = buildNodeRows(n, {w: s.w, h: 1e6}, {...base, h: 1e6}, noteInk, accent, widthOf, ascentOf);
        const h = Math.max(s.h, Math.ceil(rowsExtent(unclamped, ascentOf).bottom) + NOTE_FIT_PAD);
        const text = h > s.h ? {...base, h: Math.max(base.h, h - base.y)} : base;
        sn.h = h;
        sn.rows = placeRows(n, {w: s.w, h}, text, buildNodeRows(n, {w: s.w, h}, text, noteInk, accent, widthOf, ascentOf));
      }
      sceneNodes.push(sn);
      continue;
    }
    if (kind === 'table') {
      const tt = measurer.text(n.el);
      sn.textRect = tt ?? null;
      sn.title = String(n.data?.name ?? n.data?.title ?? n.id);
      /* P2 — a MATRIX table's tracks, measured by the ONE injected measurer
       * (the metrics table — zero guessed strings), as proportions of the
       * box so the painted grid fills the node width exactly. */
      const mx = n.data?.matrix as {header?: unknown[]; rows?: {cells?: unknown[]; band?: boolean}[]} | undefined;
      if (mx && Array.isArray(mx.header) && mx.header.length > 0) {
        const size = tt?.rows?.tcol?.size ?? 10.5;
        const weight = tt?.rows?.tcol?.weight ?? 450;
        const family = tt?.rows?.tcol?.family;
        const colCount = mx.header.length;
        const measured = Array<number>(colCount).fill(0);
        const bump = (i: number, cell: unknown) => {
          if (i < 0 || i >= colCount) return;
          const w = measurer.measureText?.(String(cell ?? ''), {size, weight, family});
          /* QUANTIZE to the metrics table's own 0.01px grid BEFORE deriving
             proportions — the DOM measurer (full precision) and the table
             (0.01-rounded) must derive IDENTICAL geometry or the generator's
             cross-surface byte check fails. */
          const wq = Math.round((w ?? String(cell ?? '').length * 0.6 * size) * 100) / 100;
          measured[i] = Math.max(measured[i], wq);
        };
        mx.header.forEach((c, i) => bump(i, c));
        for (const r of mx.rows ?? []) (Array.isArray(r.cells) ? r.cells : []).forEach((c, i) => bump(i, c));
        const total = measured.reduce((a, b) => a + b, 0) || 1;
        sn.matrixTracks = measured.map((mW) => mW / total);
      }
      sceneNodes.push(sn);
      continue;
    }
    /* goblin: the ShapeFrame geometry is serialized by the EMITTER from the
     * shape kind (it is a pure table lookup); the scene carries the kind +
     * accent + icon + text rows. */
    const plain = n.data?.plainCylinder !== false;
    (sn as SceneNode & {plain?: boolean}).plain = plain;
    sn.icon = measurer.icon?.(n.el) ?? null;
    const t = textBox(n, s);
    sn.textRect = t;
    sn.rows = placeRows(n, s, t, buildNodeRows(n, s, t as TextRect, {fg: ink.fg, dim: ink.dim}, accent, widthOf, ascentOf));
    sceneNodes.push(sn);
  }

  /* ---- edges */
  const sceneEdges: SceneEdge[] = [];
  let selfN = 0; /* ERD-CARDINALITY — self-edges alternate bow direction by board order (the canvas reads the same array). */
  /* SELFLOOP-OCCUPANCY (t_43cb13eb) — the self-loop bow's seg-block list: the
   * flattened routes of the edges routed BEFORE it (generated routes only — a
   * measured clone path lives in the live edge's own SVG space and would
   * poison the test). Grows by one per edge below. */
  const routedPts: {x: number; y: number}[][] = [];
  /* CONTAINMENT (t_79f1262a) — every GENERATED edge path's painted ink, in
   * scene space. The canvas size used to come from node boxes + pad alone, so
   * the SELFLOOP-OCCUPANCY bow pushed cycles-orphans' right rail 12 px outside
   * the viewBox (the two horizontal runs cut by the frame) and the a->a loop
   * above edges' first rank cut its top. Unioned into the bounds below. */
  const edgeInk = {minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity};
  /* P1 COMMIT 3 (t_87028cdf) — obstacle-pass inputs: every NON-GROUP node's
   * absolute box. Group frames never block (an edge may legitimately ride
   * inside its own container's frame, and the probe counts bodies only);
   * the endpoints themselves are excluded per edge below. */
  const bodyBoxes: {id: string; box: RouteBox}[] = nodes.filter((n) => !isGroup(n))
    .map((n) => ({id: n.id, box: {...abs.get(n.id)!, ...nodeSize(n)} as RouteBox}));
  for (const e of edges) {
    const src = byId.get(e.source)!;
    const tgt = byId.get(e.target)!;
    const color = resolveVar(resolveColor(e.data), tokens);
    /* GOBI-CONNECT — the headless route rebuilds the canvas's own anchors from
     * the edge's handles + the nodes' absolute boxes; the stub stays LAST. */
    /* P1-ROUTING (t_87028cdf): hand the router the table's column rows so a
     * rel handle anchors at its own column, not the side midpoint.
     * P2-REPAIR (t_b4d49c8d, B1): a MATRIX node's `columns` is ALWAYS empty
     * (adapterCanvas writes `columns: []` unconditionally) and tableRelRowY([])
     * returns `[]` — truthy and not nullish, so the `??` fallback below never
     * fired and every matrix edge anchored at the box centre. Guard on the
     * array's LENGTH, not its nullishness. */
    const relRowYFor = (n: typeof src) =>
      (Array.isArray(n.data?.columns) && n.data.columns.length > 0
        ? tableRelRowY(n.data.columns)
        : undefined)
        ?? matrixRelRowY((n.data as {matrix?: {header: string[]; rows: {cells: string[]}[]} | undefined}).matrix);
    const boxS = {...abs.get(src.id)!, ...nodeSize(src), relRowY: relRowYFor(src)};
    const boxT = {...abs.get(tgt.id)!, ...nodeSize(tgt), relRowY: relRowYFor(tgt)};
    /* The measured clone path lives in the LIVE edge's own SVG space, not the
     * scene's absolute boxes — the obstacle pass only ever sees OUR routers'
     * output; self-loops keep their deliberate cardinality bow. */
    const measured = e.el ? measurer.edgePath(e.el) : null;
    /* SELF-LOOP BOW (t_0405002f) — the bow tries the gap ladder against the
     * OTHER nodes' boxes (never obstacleDetour: the pass would rewrite the bow
     * into rail geometry and destroy the cardinality labels' anchor bow). */
    const obstacles = bodyBoxes.filter((b) => b.id !== src.id && b.id !== tgt.id).map((b) => b.box);
    /* SELFLOOP-OCCUPANCY (t_43cb13eb) — the sides of this node already carrying
     * another edge's handle (a busy port is not a free anchor), plus every
     * prior edge's flattened route. Only consulted on a DOM-less self edge. */
    const busySides = e.source === e.target && !measured
      ? edges.filter((e2) => e2 !== e && (e2.source === e.source || e2.target === e.source))
          .map((e2) => e2.source === e.source ? sideOfHandle(e2.sourceHandle) : sideOfHandle(e2.targetHandle))
          .filter((x): x is Side4 => !!x)
      : [];
    let route: RoutedPath = measured
      ?? (e.source === e.target ? selfLoopRoute(boxS, e.sourceHandle, e.targetHandle, selfN++, obstacles,
        {busy: busySides, segs: routedPts}) : null)
      /* P1 DUMMY RANKS — a lane edge rides its own per-gap cut points. */
      ?? laneRoute(e, boxS, boxT)
      ?? edgeRoute(e, boxS, boxT)
      ?? stubEdgePath(e, src, tgt, abs);
    /* P1 COMMIT 3 — the pass: a path entering a non-endpoint box detours
     * through the nearest free gutter (fixed order above/below/left/right,
     * ≤1 extra bend, full re-sample validation per rail). Clean paths come
     * back BY IDENTITY, so a violation-free document renders byte-identical. */
    if (!measured && e.source !== e.target && obstacles.length > 0) {
      route = obstacleDetour(route, {boxes: obstacles});
    }
    /* SELFLOOP-OCCUPANCY — generated routes join the seg-block list AFTER the
     * detour pass, so the next self-loop tests against the final geometry. */
    const me = (typeof e.markerEnd === 'object' && e.markerEnd !== null ? e.markerEnd : {}) as {width?: unknown; height?: unknown};
    const mw = typeof me.width === 'number' && isFinite(me.width) && me.width > 0 ? me.width : 14;
    const mh = typeof me.height === 'number' && isFinite(me.height) && me.height > 0 ? me.height : 14;
    /* CONTAINMENT (t_79f1262a) — the SAME flattened polyline feeds the
     * seg-block list and the ink union: one flatten, one truth. Generated
     * routes are in scene space; a measured clone path lives in the live
     * edge's own SVG space and must NOT join absolute bounds. */
    if (!measured) {
      const pts = flattenRoutePts(route.d);
      routedPts.push(pts);
      const reach = Math.max(mw, mh) / 20 * 5 + 0.9; /* AU-3 analytic marker cap + half max stroke */
      for (const p of pts) {
        edgeInk.minX = Math.min(edgeInk.minX, p.x); edgeInk.minY = Math.min(edgeInk.minY, p.y);
        edgeInk.maxX = Math.max(edgeInk.maxX, p.x); edgeInk.maxY = Math.max(edgeInk.maxY, p.y);
      }
      /* the end marker reaches BACK from the endpoint along the end tangent,
       * a start marker (ERD crow foot) back from the FIRST point; bound both
       * conservatively with the max reach in every direction, exactly like
       * bboxBounds does for the measured pass. */
      for (const p of [pts[0], pts[pts.length - 1]]) {
        if (!p) continue;
        edgeInk.minX = Math.min(edgeInk.minX, p.x - reach); edgeInk.minY = Math.min(edgeInk.minY, p.y - reach);
        edgeInk.maxX = Math.max(edgeInk.maxX, p.x + reach); edgeInk.maxY = Math.max(edgeInk.maxY, p.y + reach);
      }
    }
    /* DASHED-EXPORT (t_4a50be14) — the canvas stroke pattern travels ON the
     * edge (style.strokeDasharray, written by makeEdge's EDGE_DASH table and
     * by the gobi adapter); the scene carries it verbatim so the emitter
     * paints the same dash the canvas does. Absent/empty = solid. */
    const rawDash = e.style?.strokeDasharray;
    const dashArray = rawDash == null || rawDash === '' ? undefined : String(rawDash);
    const se: SceneEdge = {
      id: e.id, d: route.d, color, strokeWidth: 1.8, marker: {w: mw, h: mh},
      /* ROUND-AB item 4 — the endpoints ride the scene edge (see SceneEdge). */
      source: e.source, target: e.target,
      ...(dashArray ? {dashArray} : {}),
      /* P5 — `data.markerEndKind: 'none'` flows through as the scene kind
       * 'none': a divider line is a boundary, not a flow, and the emitter
       * paints NO marker for that kind (every other edge keeps its arrow). */
      ...((e.data as Record<string, unknown> | undefined)?.markerEndKind === 'none'
        ? {markerEndKind: 'none'}
        : {
            ...(markerKindOf(e.markerStart) ? {markerStartKind: markerKindOf(e.markerStart)} : {}),
            ...(markerKindOf(e.markerEnd) ? {markerEndKind: markerKindOf(e.markerEnd)} : {}),
          }),
    };
    const label = e.label;
    if (typeof label === 'string' && label) {
      const degenerate = route.start.x === 0 && route.start.y === 0 && route.end.x === 0 && route.end.y === 0;
      const d = (e.data ?? {}) as Record<string, unknown>;
      const L = route.label ? {x: route.label.x, y: route.label.y}
        : degenerate
        ? {x: (abs.get(src.id)!.x + abs.get(tgt.id)!.x + nodeSize(src).w - nodeSize(tgt).w) / 2,
           y: (abs.get(src.id)!.y + abs.get(tgt.id)!.y + nodeSize(src).h - nodeSize(tgt).h) / 2}
        : labelAnchor({
            sourceX: route.start.x, sourceY: route.start.y,
            targetX: route.end.x, targetY: route.end.y,
            labelX: (route.start.x + route.end.x) / 2,
            labelY: (route.start.y + route.end.y) / 2,
            offset: (typeof d.offset === 'string' ? d.offset : undefined) as LabelPos | undefined,
            labelOffset: (d.labelOffset ?? undefined) as {x: number; y: number} | undefined,
            labelPinned: d.labelPinned === true,
          });
      const lf = measurer.edgeLabelFont?.(e.id)
        ?? {family: measurer.defaultFamily?.('mono'), size: EDGE_LABEL_FONT.size, weight: EDGE_LABEL_FONT.weight, spacing: 0};
      /* ROUND GOBI-TEXT — the canvas label's OWN colours, resolved to literals.
         The ink is `--label-fg` (data.labelTextKey) falling back to `--fg`; the
         plate is `labelPlatePaint` (src/edgeLabel.ts), the ONE owner of "which
         plate state paints what" — the canvas reads the same states as classes. */
      const inkOf = (v: unknown): string | undefined => (isColorKey(v) ? resolveVar(COLOR_VAR[v], tokens) : undefined);
      const plate = labelPlatePaint(d.labelBg, inkOf(d.labelBgKey),
        {surface: ink.surface, border: tokens['--border-strong'] || ink.dim, bg: ink.bg});
      se.label = {
        x: L.x, y: L.y,
        plateFill: plate.fill, plateStroke: plate.stroke, halo: plate.halo,
        row: {
          x: 0, baselineY: 4, content: label,
          size: lf?.size ?? EDGE_LABEL_FONT.size, weight: lf?.weight ?? EDGE_LABEL_FONT.weight,
          fill: inkOf(d.labelTextKey) ?? ink.fg, family: lf?.family,
          spacing: lf?.spacing ? lf.spacing : undefined,
        },
      };
    }
    sceneEdges.push(se);
  }

  /* ---- bounds: the node-box arithmetic is the FALLBACK (D4's deterministic
   * harness path). When the caller can measure the mounted content group,
   * the bbox replaces it — the emitter hands buildScene the emitted content
   * through ctx.measureContentBounds in a SECOND pass (see emitSvg's compose
   * in exportSvg.ts).
   * NOTE-TEXT-RENDER (t_8fbc6234) — reads the SCENE's nodes: a grown note is
   * taller than its compiled box, and the viewBox must contain its rect. */
  let bounds: Bounds = {minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity};
  for (const cn of [...sceneGroups, ...sceneNodes]) {
    const s = {w: cn.w, h: cn.h};
    const p = {x: cn.absX, y: cn.absY};
    /* NOTE-PARITY — the same painted angle the emitter paints, so the
     * tilted footprint stays inside the viewBox. */
    const rotDeg = paintRotation(cn.data ?? {});
    if (rotDeg === 0) {
      bounds.minX = Math.min(bounds.minX, p.x);
      bounds.minY = Math.min(bounds.minY, p.y);
      bounds.maxX = Math.max(bounds.maxX, p.x + s.w);
      bounds.maxY = Math.max(bounds.maxY, p.y + s.h);
    } else {
      /* ROUND SELBOX — the ONE shared extent (src/rotation.ts rotatedExtent):
       * the inline |cos|/|sin| arithmetic this file used to carry is gone; the
       * export path and the canvas selection box now share the same function. */
      const e = rotatedExtent(p.x, p.y, s.w, s.h, rotDeg);
      bounds.minX = Math.min(bounds.minX, e.x);
      bounds.minY = Math.min(bounds.minY, e.y);
      bounds.maxX = Math.max(bounds.maxX, e.x + e.w);
      bounds.maxY = Math.max(bounds.maxY, e.y + e.h);
    }
  }
  if (!nodes.length) bounds = {minX: 0, minY: 0, maxX: 800, maxY: 400};
  /* edges can stick out beyond the boxes (label boxes, long routes): union
   * the label anchors too */
  for (const e of sceneEdges) {
    if (!e.label) continue;
    bounds.minX = Math.min(bounds.minX, e.label.x);
    bounds.minY = Math.min(bounds.minY, e.label.y);
    bounds.maxX = Math.max(bounds.maxX, e.label.x);
    bounds.maxY = Math.max(bounds.maxY, e.label.y);
  }
  /* CONTAINMENT (t_79f1262a) — union the edge ink LAST: pure growth over the
   * node boxes + label anchors, so the viewBox always contains every loop
   * rail plus its marker reach. An edge whose ink already sits inside the
   * boxes leaves the bounds — and the rendered bytes — untouched. */
  bounds.minX = Math.min(bounds.minX, edgeInk.minX);
  bounds.minY = Math.min(bounds.minY, edgeInk.minY);
  bounds.maxX = Math.max(bounds.maxX, edgeInk.maxX);
  bounds.maxY = Math.max(bounds.maxY, edgeInk.maxY);

  return {
    theme: input.theme, bg: ink.bg, surface: ink.surface, dim: ink.dim, fg: ink.fg,
    nodes: sceneNodes, edges: sceneEdges, groups: sceneGroups,
    boundsSource: 'boxes', bounds, pad,
  };
}

/** Item 3's real bounds: the mounted content group's getBBox + per-edge
 *  analytic marker extents + half max stroke, inflated by pad. `content`
 *  is the emitted content-group markup (groups + edges + nodes, pre-
 *  viewBox); the caller measures it in the DOCUMENT (hidden mount —
 *  detached nodes have no layout). Returns null when measurement is not
 *  possible (the caller keeps the 'boxes' fallback). */
export function bboxBounds(
  content: string,
  edges: SceneEdge[],
  measure: (contentGroup: string) => {x: number; y: number; width: number; height: number} | null,
): Bounds | null {
  const bb = measure(content);
  if (!bb) return null;
  /* half max stroke: the content's widest stroke is 1.8 (edges; frames are
   * ≤1.5) — inflate by half of it (spec: 0.9 px at stroke 1.8) */
  const halfStroke = 0.9;
  let b: Bounds = {
    minX: bb.x - halfStroke, minY: bb.y - halfStroke,
    maxX: bb.x + bb.width + halfStroke, maxY: bb.y + bb.height + halfStroke,
  };
  /* markers are NOT getBBox geometry: union their analytic extents. The
   * marker (AU-3 contract: viewBox -10 -10 20 20, markerUnits=strokeWidth,
   * refX=0 refY=0, w×h at the edge's own numbers) extends BACKWARDS along
   * the route's end tangent from the endpoint. The polyline's extreme
   * points in marker space are (±5, ±4) in a 20-unit box scaled to w/20;
   * the dominant extent is 5*(w/20) behind the tip along the tangent, with
   * the 4*(h/20) lateral span. To stay honest WITHOUT re-deriving tangents
   * from the `d` string (a path parser here would duplicate the measurer's
   * truth), use the route endpoint + the conservative max extent in every
   * direction: maxExtent = max(w,h)/20 * 5 + half stroke — the marker can
   * never paint farther than that from the endpoint (its own geometry is
   * bounded by |x|≤5, |y|≤4 in the 20-unit viewBox). */
  const maxHalfSpan = Math.max(
    ...edges.map(e => Math.max(e.marker.w, e.marker.h)), 14) / 20 * 5;
  for (const e of edges) {
    /* the endpoint: the LAST coordinate pair in the path's data — parse
     * trailing "L x,y" (stub routes) or the final numbers of any command */
    const nums = e.d.match(/-?\d+(?:\.\d+)?/g);
    if (!nums || nums.length < 2) continue;
    const ex = parseFloat(nums[nums.length - 2]);
    const ey = parseFloat(nums[nums.length - 1]);
    if (!isFinite(ex) || !isFinite(ey)) continue;
    const r = maxHalfSpan + halfStroke;
    b = {
      minX: Math.min(b.minX, ex - r), minY: Math.min(b.minY, ey - r),
      maxX: Math.max(b.maxX, ex + r), maxY: Math.max(b.maxY, ey + r),
    };
  }
  return b;
}

/* ------------------------------------------------------ legacy sync bridge */

/** The synchronous scene build for exportSvg's legacy compose (harness
 *  measurers: DOM-free, deterministic). The scene body is fully synchronous
 *  once the fonts await is resolved — the ASYNC entry is a thin wrapper that
 *  awaits fonts and then calls this. Wires itself into exportSvg's legacy
 *  compose on FIRST call (the harness entry module is loaded before the
 *  first export runs). */
export function buildSceneSync(input: ExportInput): Scene {
  return syncScene(input);
}
const syncScene = (input: ExportInput): Scene => buildSceneBody(input);

/** The ASYNC app path (item 2): fonts settle BEFORE any measurement
 *  (spec §1's bounded await — the caller's ctx.awaitFonts), then the same
 *  synchronous body runs. */
export async function buildScene(input: ExportInput, ctx: BuildSceneCtx = {}): Promise<Scene> {
  if (ctx.awaitFonts) await ctx.awaitFonts();
  return buildSceneBody(input);
}
