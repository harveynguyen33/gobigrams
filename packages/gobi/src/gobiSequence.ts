/* P5 (t_cf974fc2) — the SEQUENCE LAYOUT PASS: `kind sequence` selects this
 * arithmetic over the SAME node model. No search, no Sugiyama: document order
 * IS the y axis (research/R1-sequence-diagram-model.md — UML 2.5.1 §17.3.3.1
 * makes the vertical distances semantically irrelevant, so the layout may
 * FIX them), and the columns are the actors' declaration order at a label-
 * driven pitch.
 *
 *   columns: x[i+1] - x[i] >= MIN_PITCH, widened just enough that every
 *            message's label fits its span with LABEL_PAD of air each side.
 *   rows:    y(i) = ROW0 + i*ROW_H — one row per message/note, in the order
 *            the author wrote them. A request and its reply can therefore
 *            NEVER share a row (the EVAL F1 defect is structurally gone).
 *   bars:    one stack per actor; `activate` opens a bar at the row that
 *            triggered it (the send event above the statement — the mockup's
 *            bar starts at the activating message's row), `deactivate` closes
 *            the innermost open bar of that actor. Nesting widens the bar.
 *   frames:  alt/loop/opt open a frame spanning the rows inside it; `else`
 *            cuts it with a labelled divider at the midpoint between the two
 *            operand rows; `end` closes the innermost frame.
 *   notes:   `note over <id>` takes its own row slot, centred on the actor.
 *
 * Determinism: pure arithmetic over the AST + the committed metrics table
 * (tableMeasurer over metrics.json — never a platform call), so the same
 * text compiles to byte-identical geometry everywhere.
 *
 * PAR/refused words never reach this pass (the parser refuses them by name),
 * so the one-row-per-message invariant has no exception to handle.
 */

import type {FlowNode, FlowEdge} from './model/flowTypes';
import {tableMeasurer} from './tableMeasure';
import {DEFAULT_METRICS} from './defaults';
import {
  type GobiAst,
  type GobiDocSequence,
  type GobiError,
  type GobiSeqNoteStmt,
} from './gobiTypes';

/* ------------------------------------------------------------ constants */

/** The actor header box (the plan's constants, the mockup's own numbers). */
export const SEQ_ACTOR_W = 132;
export const SEQ_ACTOR_H = 46;
/** The header row's top y. */
export const SEQ_HEADER_TOP = 28;
/** First column centre: header x0 = colX - ACTOR_W/2 = 24, the mockup's. */
export const SEQ_COL_X0 = 90;
/** Minimum column pitch; widened only when a label needs the room. */
export const SEQ_MIN_PITCH = 150;
/** Air on EACH side of a label when widening a span. */
export const SEQ_LABEL_PAD = 70;
/** The row pitch — the invariant's ROW_H. */
export const SEQ_ROW_H = 52;
/** Gap between the header boxes' bottom and the first row. */
export const SEQ_FIRST_GAP = 22;
/** Activation bar width, +4 per nesting level. */
export const SEQ_ACT_W = 8;
export const SEQ_ACT_NEST = 4;
/** Air around a bar's rows. */
export const SEQ_ACT_PAD = 10;
/** Fragment frame air: sides, above the first operand row, below the last. */
export const SEQ_FRAME_PAD_X = 14;
export const SEQ_FRAME_PAD_TOP = 32;
export const SEQ_FRAME_PAD_BOTTOM = 14;
/** Self-message travel (right) and drop (ROW_H·0.6), the R1 constants. */
export const SEQ_SELF_TRAVEL = 60;
export const SEQ_SELF_DROP = SEQ_ROW_H * 0.6;
/** A message label sits 8px above its line (baseline offset). */
export const SEQ_LABEL_DY = -8;
/** How far the lifelines run past the last row, and the figure margin. */
export const SEQ_LIFELINE_TAIL = 70;
export const SEQ_FIGURE_MARGIN = 30;
/** Note box sizing. */
export const SEQ_NOTE_MIN_W = 96;
export const SEQ_NOTE_H = 26;
export const SEQ_NOTE_PAD = 12;

/** The edge-label style the pitch measures with — the ONE style the render
 * path paints edge labels at (EDGE_LABEL_FONT: 11px semibold), so compile-
 * time pitch and render-time label width read the same metrics rows. */
export const SEQ_LABEL_STYLE = {size: 11, weight: 600, spacing: 0} as const;

/* --------------------------------------------------------------- layout */

/** Minimal structural view of the compiler's shells/specs (typed in
 * gobiCompiler.ts; imported there — the types travel, no cycle at runtime). */
export type SequenceShell = {
  nodes: FlowNode[];
  specs: Map<string, {label?: string; color?: string}>;
  edgeShells: FlowEdge[];
};

export type SequenceLayoutResult = {
  sequence: GobiDocSequence;
  errors: GobiError[];
};

/** One row slot: a message (by edge-shell index) or a note. */
type SeqRow =
  | {kind: 'message'; shell: number}
  | {kind: 'note'; over: string; text: string; line: number; col: number};

type OpenBar = {actor: string; startRow: number; depth: number};
type OpenFrame = {
  op: 'alt' | 'loop' | 'opt';
  label: string;
  startRow: number;
  dividers: {y: number; label: string}[];
};

export function layoutSequenceDoc(
  ast: GobiAst,
  build: SequenceShell,
  notesOut: string[],
): SequenceLayoutResult {
  const errors: GobiError[] = [];
  const measure = tableMeasurer(DEFAULT_METRICS);

  /* --- columns: declaration order (buildWork's node order IS statement order) */
  const actors: string[] = [];
  for (const s of ast.statements) if (s.kind === 'node') actors.push(s.id);
  const colOf = new Map(actors.map((id, i) => [id, i]));

  /* --- rows: one slot per message shell / note, in statement order. */
  const rows: SeqRow[] = [];
  let shellIdx = 0;
  for (const s of ast.statements) {
    if (s.kind === 'edge') {
      /* xN copies: buildEdgeWork expanded one shell per copy, in order. */
      const copies = (s as {x?: number}).x ?? 1;
      for (let k = 0; k < copies; k++) rows.push({kind: 'message', shell: shellIdx++});
    } else if (s.kind === 'seqNote') {
      const n = s as GobiSeqNoteStmt;
      rows.push({kind: 'note', over: n.over, text: n.text ?? '', line: n.line, col: n.col});
    }
  }

  /* --- column pitch: MIN_PITCH, widened per message span so the label fits
   *     with LABEL_PAD of air on each side. Forward pass over the messages in
   *     document order — deterministic. */
  const gaps: number[] = new Array(Math.max(actors.length - 1, 0)).fill(SEQ_MIN_PITCH);
  const spanSum = (a: number, b: number): number => {
    let t = 0;
    for (let g = a; g < b; g++) t += gaps[g]!;
    return t;
  };
  const rowY = (i: number): number => SEQ_HEADER_TOP + SEQ_ACTOR_H + SEQ_FIRST_GAP + i * SEQ_ROW_H;
  for (const r of rows) {
    if (r.kind !== 'message') continue;
    const sh = build.edgeShells[r.shell]!;
    const a = colOf.get(String(sh.source));
    const b = colOf.get(String(sh.target));
    if (a === undefined || b === undefined || a === b) continue;
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const label = typeof sh.label === 'string' ? sh.label : '';
    const needed = measure(label, {...SEQ_LABEL_STYLE}) + 2 * SEQ_LABEL_PAD;
    const have = spanSum(lo, hi);
    if (have < needed && hi > lo) {
      const add = (needed - have) / (hi - lo);
      for (let g = lo; g < hi; g++) gaps[g] = gaps[g]! + add;
    }
  }
  const colX: number[] = [];
  {
    let x = SEQ_COL_X0;
    for (let i = 0; i < actors.length; i++) {
      if (i > 0) x += gaps[i - 1]!;
      colX.push(x);
    }
  }

  /* --- bars + frames: one pass over the STATEMENTS (they carry the verbs). */
  const barStack: OpenBar[] = [];
  const closedBars: {actor: string; x: number; w: number; top: number; bottom: number}[] = [];
  const frameStack: OpenFrame[] = [];
  const closedFrames: NonNullable<GobiDocSequence['frames']>[number][] = [];
  let rowCursor = 0; /* rows.length at the current statement */
  const lastRowY = (clamped: number): number => rowY(Math.max(0, Math.min(clamped, rows.length - 1)));

  for (const s of ast.statements) {
    if (s.kind === 'edge' || s.kind === 'seqNote') {
      rowCursor += s.kind === 'edge' ? ((s as {x?: number}).x ?? 1) : 1;
      continue;
    }
    if (s.kind === 'activation') {
      const col = colOf.get(s.id);
      if (col === undefined) continue; /* unreachable: the parser refused */
      if (s.verb === 'activate') {
        barStack.push({actor: s.id, startRow: rowCursor, depth: barStack.length});
      } else {
        /* close the ACTOR's innermost open bar (a nested stack per actor) */
        let idx = -1;
        for (let i = barStack.length - 1; i >= 0; i--) if (barStack[i]!.actor === s.id) { idx = i; break; }
        if (idx < 0) {
          errors.push({
            line: s.line, col: s.col,
            message: `deactivate names "${s.id}", but no activation of "${s.id}" is open — deactivate closes an activate written above it`,
          });
          continue;
        }
        const bar = barStack[idx]!;
        barStack.splice(idx, 1);
        const endRow = rowCursor - 1;
        /* the bar belongs to the MESSAGES it brackets: its top sits ON the
         * activating message's row and its bottom ON the deactivating one.
         * (It used to overhang both by SEQ_ACT_PAD, so a bar read as starting
         * before the call that created it.) */
        const top = bar.startRow < rows.length ? rowY(Math.max(bar.startRow - 1, 0))
          : lastRowY(rows.length);
        const bottom = endRow >= 0 ? rowY(endRow) : top + 2 * SEQ_ACT_PAD;
        const w = SEQ_ACT_W + bar.depth * SEQ_ACT_NEST;
        closedBars.push({actor: s.id, x: colX[col]!, w, top, bottom: Math.max(bottom, top + SEQ_ACT_W)});
      }
      continue;
    }
    if (s.kind === 'fragment') {
      if (s.op === 'alt' || s.op === 'loop' || s.op === 'opt') {
        frameStack.push({op: s.op, label: s.label ?? s.op, startRow: rowCursor, dividers: []});
      } else if (s.op === 'else') {
        const f = frameStack[frameStack.length - 1];
        if (!f) continue; /* unreachable: the parser refused an opener-less else */
        const prevY = lastRowY(rowCursor - 1);
        const nextY = rowCursor < rows.length ? rowY(rowCursor) : prevY + SEQ_ROW_H / 2;
        f.dividers.push({y: (prevY + nextY) / 2, label: s.label ?? 'else'});
      } else {
        const f = frameStack.pop();
        if (!f) continue; /* unreachable: the parser refused */
        const endRow = rowCursor - 1;
        const top = Math.max(
          (f.startRow < rows.length ? rowY(f.startRow) : lastRowY(rows.length)) - SEQ_FRAME_PAD_TOP,
          SEQ_HEADER_TOP + SEQ_ACTOR_H + 8,
        );
        const bottom = endRow >= 0 ? rowY(endRow) + SEQ_FRAME_PAD_BOTTOM : top + 30;
        /* x-extent: the lifelines of every message inside, + the air. */
        let x0 = Infinity, x1 = -Infinity;
        for (let i = f.startRow; i <= endRow && i < rows.length; i++) {
          const r = rows[i]!;
          if (r.kind !== 'message') continue;
          const sh = build.edgeShells[r.shell]!;
          for (const end of [sh.source, sh.target]) {
            const c = colOf.get(String(end));
            if (c === undefined) continue;
            x0 = Math.min(x0, colX[c]!);
            x1 = Math.max(x1, colX[c]!);
          }
        }
        if (!isFinite(x0)) { x0 = SEQ_COL_X0 - SEQ_ACTOR_W / 2; x1 = colX[colX.length - 1]! + SEQ_ACTOR_W / 2; }
        closedFrames.push({
          id: `seq-frame-${closedFrames.length + 1}`,
          op: f.op, label: f.label,
          x0: x0 - SEQ_FRAME_PAD_X, x1: x1 + SEQ_FRAME_PAD_X,
          top, bottom,
          dividers: [...f.dividers],
        });
      }
    }
  }
  /* unclosed frames/bars close at the figure's end (the doc still compiles:
   * the author forgot an `end`, and the figure stays ordered). */
  const lastY = rows.length ? rowY(rows.length - 1) : SEQ_HEADER_TOP + SEQ_ACTOR_H + SEQ_FIRST_GAP;
  for (const bar of barStack) {
    const col = colOf.get(bar.actor)!;
    const top = bar.startRow < rows.length ? rowY(Math.max(bar.startRow - 1, 0)) - SEQ_ACT_PAD : lastY + 2 * SEQ_ACT_PAD;
    closedBars.push({actor: bar.actor, x: colX[col]!, w: SEQ_ACT_W + bar.depth * SEQ_ACT_NEST, top, bottom: lastY + SEQ_ACT_PAD});
    notesOut.push(`note[gobi/sequence-open-activation]  activate ${bar.actor} is never deactivated — the bar runs to the figure's end`);
  }
  for (const f of frameStack) {
    const top = Math.max((f.startRow < rows.length ? rowY(f.startRow) : lastY) - SEQ_FRAME_PAD_TOP, SEQ_HEADER_TOP + SEQ_ACTOR_H + 8);
    let x0 = Infinity, x1 = -Infinity;
    for (let i = f.startRow; i < rows.length; i++) {
      const r = rows[i]!;
      if (r.kind !== 'message') continue;
      const sh = build.edgeShells[r.shell]!;
      for (const end of [sh.source, sh.target]) {
        const c = colOf.get(String(end));
        if (c === undefined) continue;
        x0 = Math.min(x0, colX[c]!); x1 = Math.max(x1, colX[c]!);
      }
    }
    if (!isFinite(x0)) { x0 = SEQ_COL_X0 - SEQ_ACTOR_W / 2; x1 = colX[colX.length - 1]! + SEQ_ACTOR_W / 2; }
    closedFrames.push({
      id: `seq-frame-${closedFrames.length + 1}`,
      op: f.op, label: f.label,
      x0: x0 - SEQ_FRAME_PAD_X, x1: x1 + SEQ_FRAME_PAD_X,
      top, bottom: lastY + SEQ_FRAME_PAD_BOTTOM,
      dividers: [...f.dividers],
    });
    notesOut.push(`note[gobi/sequence-open-frame]  ${f.op} "${f.label}" is never closed with end — the frame runs to the figure's end`);
  }

  /* --- notes: their own row slot, centred on the actor's lifeline. */
  const seqNotes: GobiDocSequence['notes'] = [];
  let noteIdx = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.kind !== 'note') continue;
    noteIdx++;
    const col = colOf.get(r.over);
    if (col === undefined) continue; /* unreachable: the parser refused */
    const w = Math.max(measure(r.text, {...SEQ_LABEL_STYLE}) + 2 * SEQ_NOTE_PAD, SEQ_NOTE_MIN_W);
    seqNotes.push({
      id: `seq-note-${noteIdx}`,
      over: r.over,
      x: colX[col]! - w / 2,
      y: rowY(i) - SEQ_NOTE_H / 2,
      w, h: SEQ_NOTE_H,
      text: r.text,
    });
  }

  /* --- message geometry: the two lifeline x's and the row y. */
  const messages: GobiDocSequence['messages'] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.kind !== 'message') continue;
    const sh = build.edgeShells[r.shell]!;
    const a = colOf.get(String(sh.source));
    const b = colOf.get(String(sh.target));
    if (a === undefined || b === undefined) continue; /* unreachable */
    messages.push({id: String(sh.id), x1: colX[a]!, x2: colX[b]!, y: rowY(i)});
  }

  /* --- lifelines + extent. */
  const lifelineBottom = (rows.length ? rowY(rows.length - 1) : SEQ_HEADER_TOP + SEQ_ACTOR_H + SEQ_FIRST_GAP) + SEQ_LIFELINE_TAIL;
  const lifelines = actors.map((id, i) => ({id, x: colX[i]!, top: SEQ_HEADER_TOP + SEQ_ACTOR_H, bottom: lifelineBottom}));
  const width = (colX[colX.length - 1] ?? SEQ_COL_X0) + SEQ_ACTOR_W / 2;
  const height = lifelineBottom + SEQ_FIGURE_MARGIN;

  /* --- the actor shells: header boxes at their columns, the ONE size the
   *     arithmetic lays out with (the palette's default size is a layered-
   *     pass number and does not apply here). */
  for (const n of build.nodes as FlowNode[]) {
    const col = colOf.get(String(n.id));
    if (col === undefined) continue;
    const x = colX[col]! - SEQ_ACTOR_W / 2;
    (n as {position: {x: number; y: number}}).position = {x, y: SEQ_HEADER_TOP};
    (n as {width?: number; height?: number}).width = SEQ_ACTOR_W;
    (n as {width?: number; height?: number}).height = SEQ_ACTOR_H;
    (n as {style?: {width?: number; height?: number}}).style = {width: SEQ_ACTOR_W, height: SEQ_ACTOR_H};
  }

  return {
    sequence: {
      lifelines,
      bars: closedBars.map((b, i) => ({id: `seq-bar-${i + 1}`, actor: b.actor, x: b.x, w: b.w, top: b.top, bottom: b.bottom})),
      frames: closedFrames,
      notes: seqNotes,
      messages,
      width,
      height,
    },
    errors,
  };
}
