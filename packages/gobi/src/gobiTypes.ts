/* ROUND GOBI-1 — the .gobi language types + shared vocabulary tables.
 * SPEC-gobi-language.md §2/§3.4. Importable from browser AND node
 * (the blog/headless doors), like the rest of src/gobi/. Since ROUND
 * GOBI-LOCK the vocabulary arrays are DERIVED from the shipped registries
 * (palette, presets, flow icons, themes, edge flow kinds) — see the
 * vocabulary section; colours and icons stay leaf lookups resolved by the
 * validator. */

import {COLOR_KEYS} from './model/colors';
import {PALETTE} from './model/palette';
import {FLOWCHART_PALETTE} from './model/presets/flowchart';
import {TABLE_PALETTE_ITEM, SEQUENCE_PALETTE} from './model/presets/dataStorage';
import {SEQUENCE_ENABLED} from './model/presets/basic';
import {FLOW_ICON_NAMES} from './model/flowIconNames';
import {THEME_IDS} from './model/theme';
import {EDGE_FLOW_KINDS} from './model/edges/edgeData';

/* ------------------------------------------------------------------ tokens */

export type GobiTokenType =
  | 'ident' | 'string' | 'number' | 'arrow' | 'card' | 'dotdot' | 'pipe'
  | '{' | '}' | ';' | ':' | '=';

export type GobiToken = {
  type: GobiTokenType;
  /** ident/string: the decoded text · number: the value · arrow: the operator. */
  value: string | number;
  /** 1-based source position of the token's first character. */
  line: number;
  col: number;
};

/** Thrown by the lexer on the two lexical refusals; converted to a GobiError
 *  by parseGobi so callers only ever see the error-array shape. */
export class GobiLexError extends Error {
  line: number;
  col: number;
  constructor(line: number, col: number, message: string) {
    super(message);
    this.line = line;
    this.col = col;
  }
}

/* --------------------------------------------------------------------- AST */

export type GobiNodeKind =
  /* architecture shapes */
  | 'service' | 'database' | 'queue' | 'external' | 'actor' | 'storage'
  | 'gateway' | 'note' | 'group'
  /* flowchart shapes */
  | 'terminator' | 'process' | 'decision' | 'io' | 'document' | 'subprocess'
  | 'manual' | 'delay' | 'connector' | 'preparation' | 'offpage'
  | 'manualinput' | 'display' | 'storeddata' | 'looplimit' | 'internalstorage'
  /* non-shape kinds */
  | 'table' | 'text';

export type GobiAttrKey = 'sub' | 'icon' | 'color' | 'kicker' | 'eyebrow' | 'align' | 'valign' | 'body' | 'rank' | 'lane';

/** v1 node attrs; values are decoded strings (idents need no quotes, free
 *  text does — the spec's quoting rule). */
export type GobiAttrs = Partial<Record<GobiAttrKey, string>>;

export type GobiColumn = {
  name: string;
  type: string;
  pk: boolean;
  fk: boolean;
  notNull: boolean;
  unique: boolean;
  /** UNISURF-S7 — the FK target table id (authored `ref:<id>` on the column
   *  line; the drag and the .sp-* picker both write it). */
  ref?: string;
  line: number;
};

/* P2 (R6 §d) — the MATRIX reading of the same `table` construct. One
 * construct, two modes: a block whose first non-empty row carries a `|` is a
 * matrix — row 1 is the header, every later pipe row is a value row, and a
 * one-token pipe-less row is a single-cell BAND spanning all columns. The
 * per-cell quoting flag is authoring truth (the header is the row whose
 * cells are all quoted); the document itself carries plain strings. */
export type GobiMatrixCell = { text: string; quoted: boolean };
export type GobiMatrixRow = { cells: GobiMatrixCell[]; band?: true };
export type GobiMatrix = { header: GobiMatrixCell[]; rows: GobiMatrixRow[] };

/** The document's plain-string form (quoting is an authoring concern the
 *  emitter restores — every header cell re-quotes, bare idents stay bare
 *  when the ident grammar allows). */
export type GobiDocMatrixRow = { cells: string[]; band?: true };
export type GobiDocMatrix = { header: string[]; rows: GobiDocMatrixRow[] };

export type GobiNodeStmt = {
  kind: 'node';
  id: string;
  nodeKind: GobiNodeKind;
  /** The Shape id when nodeKind is a real shape; null for table/text. */
  shape: string | null;
  /** Quoted title, or null (title defaults to the identifier). */
  title: string | null;
  attrs: GobiAttrs;
  columns?: GobiColumn[];
  /** P2 — the matrix reading. EXACTLY ONE of `columns`/`matrix` is written:
   *  the block's mode decides (R6 §d rule 5, no mid-block mode change). */
  matrix?: GobiMatrix;
  line: number;
  col: number;
};

export type GobiEdgeStmt = {
  kind: 'edge';
  from: string;
  to: string;
  op: '->' | '..>' | '-.>';
  label: string | null;
  /** Explicit dash keyword wins over the operator (spec §2.4). */
  dash: 'solid' | 'dashed' | 'dotted' | null;
  flow: string | null;
  flowIcon: string | null;
  flowCount: number | null;
  card: string | null;
  /** The two authored sides, EXACTLY as the parser read them: `0..1`/`0..n`
   *  stay ONE piece, so the compiler never has to split a joined string
   *  (`'1..0..1'.split('..')` yields three pieces — ERD-CARDINALITY). */
  cardLeft: string | null;
  cardRight: string | null;
  techn: string | null;
  x: number;
  line: number;
  col: number;
};

export type GobiGroupStmt = {
  kind: 'group';
  id: string;
  title: string | null;
  attrs: GobiAttrs;
  line: number;
  col: number;
};

export type GobiMembershipStmt = {
  kind: 'membership';
  group: string;
  members: {id: string; line: number; col: number}[];
  line: number;
  col: number;
};

/* P5 (t_cf974fc2) — the sequence grammar's own statements. They parse ONLY
 * inside a `kind sequence` document (the parser branches on ast.kind), so a
 * plain board's lines are untouched byte-for-byte. Actors are NOT here: the
 * `actor <id> "Name"` form is sugar for the existing node declaration with
 * nodeKind 'actor' — one statement model, no second grammar for it. */
export type GobiActivationStmt = {
  kind: 'activation';
  verb: 'activate' | 'deactivate';
  id: string;
  line: number;
  col: number;
};

export type GobiFragmentStmt = {
  kind: 'fragment';
  op: 'alt' | 'loop' | 'opt' | 'else' | 'end';
  /** The operand condition (`alt "credentials valid"`); null for a bare end. */
  label: string | null;
  line: number;
  col: number;
};

export type GobiSeqNoteStmt = {
  kind: 'seqNote';
  over: string;
  text: string | null;
  line: number;
  col: number;
};

export type GobiStatement = GobiNodeStmt | GobiEdgeStmt | GobiGroupStmt | GobiMembershipStmt
  | GobiActivationStmt | GobiFragmentStmt | GobiSeqNoteStmt;

/** P3 — the shape directives a board header may speak. `aspect` is the wanted
 *  width/height of the finished figure (the engine FOLDS the layered result to
 *  approach it); `layout wrapped` wraps the layer sequence into rank-rows,
 *  optionally with an explicit `rows:N`. Mutually exclusive by design. */
export type GobiLayoutDirective = {mode: 'wrapped'; rows: number | null; line: number};

export type GobiAst = {
  board: {name: string; line: number} | null;
  /** The layout seed: 'TB' is applied at parse time so layout never branches
   *  on absence. `directionSpoken` carries the AUTHORING truth — whether the
   *  text actually speaks a `direction` statement (SPEC-gobi-language.md
   *  round trip: absent == the TB default, never materialised onto records). */
  direction: 'TB' | 'LR';
  directionSpoken: boolean;
  /** P3-REPAIR (t_b57828d8): the line of the FIRST spoken direction statement — R4 duplicates name it. */
  directionLine: number;
  theme: string | null;
  /** P3 — the authored `aspect <ratio>` header; null when unspoken. */
  aspect: number | null;
  aspectLine: number;
  /** P3 — the authored `layout wrapped [rows:N]` header; null when unspoken. */
  layout: GobiLayoutDirective | null;
  /** P4 — the authored `kind <pass>` selector. The vocabulary VALIDATES the
   *  word (GOBI_FIGURE_KINDS) but no pass is implemented in P4: the parser
   *  rejects with a teaching error, so `kind` never silently changes nothing. */
  kind: string | null;
  kindLine: number;
  statements: GobiStatement[];
};

/* ------------------------------------------------------------------ errors */

/** §3.4 — every compile error: 1-based line/col of the offending token. */
export type GobiError = {line: number; col: number; message: string; hint?: string};

export type GobiParseResult =
  | {ok: true; ast: GobiAst}
  | {ok: false; ast: GobiAst | null; errors: GobiError[]};

/* -------------------------------------------------------------- vocabulary */

/* ROUND GOBI-LOCK (Harvey, 2026-10-28: "generate chỉ được phép dựa vào shape
 * đã được publish theo gobigrams, không được vượt ngoài khuôn khổ") — the kind
 * vocabulary is DERIVED from the shipped registries at module load, never
 * hand-listed. The rule, per registry item (SPEC §2.3):
 *   · a `goblin` item's kind word is its Shape id (service, terminator, …);
 *   · the Text item (`kind: 'label'`) is the `text` kind — a caption node;
 *   · the Table item is the `table` kind — a column-list node type, not a Shape;
 *   · duplicate rows are skipped, first wins (Lane = Group's `group`; the ERD
 *     enum Note = the shared `note`).
 * KIND_LABEL (the compiler's kind → palette-label map) is derived the same way
 * in gobiCompiler.ts, from the SAME registry lists — one derivation, no second
 * restatement. Adding a shape to the canvas (a new palette item with a new
 * Shape id) is what adds it to the language; the language can never gain a
 * kind with no shipped shape behind it, and no shipped shape can go unspoken
 * unless it is on GOBI_HIDDEN_SHAPES below. checks/round-gobi-lock.mjs holds
 * the lock in both directions. */

/** Registry items the compiler itself resolves kinds through — the ONE union
 * (PALETTE and FLOWCHART_PALETTE stay unfiltered by the create-surface gates:
 * the flags only gate LIBRARY, so the language speaks the full vocabulary
 * whatever the UI currently offers). */
const KIND_ITEMS = [...PALETTE, ...FLOWCHART_PALETTE, TABLE_PALETTE_ITEM];

/** kind word → the palette item it resolves to. `text`/`table` are kinds
 * without a Shape of their own; every other kind word IS the item's Shape id. */
export const GOBI_KIND_ITEM: Record<string, {label: string; shape: string | null; kind: string}> = {};
for (const p of KIND_ITEMS) {
  const word: string | null =
    p.kind === 'label' ? 'text'
    : p.label === 'Table' ? 'table'
    : p.label === 'Lane' || p.label === 'Note (enum)' ? null
    : String(p.shape);
  if (word !== null && GOBI_KIND_ITEM[word] === undefined) {
    GOBI_KIND_ITEM[word] = {label: p.label, shape: word === 'text' || word === 'table' ? null : word, kind: p.kind};
  }
}

/** The §2.3 kind vocabulary — DERIVED. The hand-written parts are ONLY the
 * human-readable groupings for the "list the valid kinds" error: the five
 * category labels and the palette-category → group-label table below (labels
 * group kinds for the error message; they never define WHICH kinds exist —
 * membership comes from the registries alone, and an unmapped registry
 * category makes its kinds fall out of GOBI_KINDS, which the lock harness
 * catches as a red L2). */
export const GOBI_SHAPE_CATEGORIES: {label: string; kinds: string[]}[] = [
  {label: 'architecture', kinds: []},
  {label: 'flowchart', kinds: []},
  {label: 'groups', kinds: []},
  {label: 'annotations', kinds: []},
  {label: 'data', kinds: []},
];
{
  /* Registry palette category → the error-message group. The sequence and C4
   * categories are deliberately unmapped: their pieces are either hidden
   * (sequence — GOBI_HIDDEN_SHAPES) or reach the canvas only through the same
   * shapes the architecture kinds already speak (C4 items reuse actor /
   * service / database / queue / storage / external / group). */
  const GROUP_OF: Record<string, string> = {
    architecture: 'architecture', 'data-storage': 'architecture', basic: 'annotations',
    flowchart: 'flowchart', groups: 'groups', annotations: 'annotations', entities: 'data',
  };
  const byLabel = new Map(GOBI_SHAPE_CATEGORIES.map((c) => [c.label, c.kinds]));
  for (const [word, item] of Object.entries(GOBI_KIND_ITEM)) {
    const src = KIND_ITEMS.find((p) => p.label === item.label);
    const group = src ? GROUP_OF[src.category] : undefined;
    if (group && !byLabel.get(group)!.includes(word)) byLabel.get(group)!.push(word);
  }
}

export const GOBI_KINDS: string[] = GOBI_SHAPE_CATEGORIES.flatMap((c) => c.kinds);

/* P3 — the shape-directive vocabulary the language speaks. The parser refuses
 * anything outside these tables (so a key can never be accepted by one surface
 * and silently dropped by another), and P4's `gobi_vocabulary` projection reads
 * the same three tables. */
export const GOBI_ATTR_KEYS: GobiAttrKey[] = ['sub', 'icon', 'color', 'kicker', 'eyebrow', 'align', 'valign', 'body', 'rank', 'lane'];
export const GOBI_LAYOUT_KEYS = ['wrapped'];
export const GOBI_HEADER_KEYS = ['board', 'direction', 'theme', 'aspect', 'layout'];
/** P4 — the edge-tail words. The parser imports THIS table (one datum) so the
 *  teaching diagnostics and gobi_vocabulary cannot drift from it. */
export const GOBI_EDGE_TAIL_KEYWORDS = ['dashed', 'dotted', 'solid', 'flow', 'flowIcon', 'flowCount', 'card', 'techn', 'x'];
/** P4 — figure kinds a board MAY declare (`kind <pass>`). DECLARED SURFACE
 *  ONLY: no layout pass for these ships in P4. Selecting one is a teaching
 *  error until its pass is implemented (P5/P6) — never a silent fallback. */
export const GOBI_FIGURE_KINDS = ['sequence', 'mindmap', 'org', 'swimlane'];

/* P5 (t_cf974fc2) — the sequence grammar's words, ONE table per word family,
 * the same file that owns GOBI_KINDS / GOBI_ATTR_KEYS / GOBI_EDGE_TAIL_KEYWORDS
 * (the cross-phase rule: vocabulary grows by table, never by a second list
 * beside the projection — vocab.ts derives, it never restates). The parser
 * dispatches on these; `par`/`coregion`/`destroy` are REFUSED by name with the
 * legal fragment set read back from GOBI_SEQ_FRAGMENT_WORDS, so the refusal
 * and the grammar cannot drift. */
export const GOBI_SEQ_ACTOR_WORD = 'actor';
export const GOBI_SEQ_ACTIVATION_WORDS = ['activate', 'deactivate'] as const;
export const GOBI_SEQ_FRAGMENT_WORDS = ['alt', 'loop', 'opt', 'else', 'end'] as const;
export const GOBI_SEQ_NOTE_WORD = 'note';
export const GOBI_SEQ_OVER_WORD = 'over';
/** Sequence shapes the arithmetic depends on NOT having: par/coregion make
 * the y axis a partial order (two messages on one row), destroy ends a
 * lifeline mid-figure. Refused by name, pointing at the legal set. */
export const GOBI_SEQ_REFUSED_WORDS = ['par', 'coregion', 'destroy'] as const;
/** P5 — figure passes whose layout pass SHIPS. The parser's kind selector
 * teaches "not implemented" for every GOBI_FIGURE_KINDS word outside this
 * table, so a declared-but-missing pass can never silently fall back. */
export const GOBI_FIGURE_PASSES_SHIPPED = ['sequence', 'org', 'mindmap'] as const;

/** The words the sequence grammar speaks at statement position (the vocab
 * projection reads this ONE list). */
export const GOBI_SEQ_GRAMMAR_WORDS = [
  GOBI_SEQ_ACTOR_WORD,
  ...GOBI_SEQ_ACTIVATION_WORDS,
  ...GOBI_SEQ_FRAGMENT_WORDS,
  GOBI_SEQ_NOTE_WORD,
  GOBI_SEQ_OVER_WORD,
] as string[];

/** P5 — pass → grammar words. ONE table; the vocabulary projection reads it,
 *  so a future pass adds its words here and every surface that names the
 *  legal grammar moves with the table (never a second list). */
export const GOBI_FIGURE_GRAMMARS: Record<string, string[]> = {
  sequence: GOBI_SEQ_GRAMMAR_WORDS,
};

/** P5 — the resolved sequence geometry the compiler writes onto a `kind
 * sequence` document. Coordinates are POST-layout (the arithmetic pass's
 * answer), the same sense node.position is. Every surface may read it; the
 * renderer synthesises the scene's chrome from it (model/export/sequenceScene.ts). */
export type GobiDocSequence = {
  /** One per declared actor, declaration order: the lifeline's x (column
   * centre) and vertical span (from the header box's bottom to the figure's
   * last row + margin). */
  lifelines: {id: string; x: number; top: number; bottom: number}[];
  /** Activation bars (nested stacks per actor, outermost first): x is the
   * lifeline centre, w the bar's width (nesting widens it). */
  bars: {id: string; actor: string; x: number; w: number; top: number; bottom: number}[];
  /** Fragments: one entry per alt/loop/opt, its operands' span and the
   * labelled dividers that split the operands (an alt's `else` boundaries). */
  frames: {
    id: string; op: 'alt' | 'loop' | 'opt'; label: string;
    x0: number; x1: number; top: number; bottom: number;
    dividers: {y: number; label: string}[];
  }[];
  /** `note over <id>` boxes — one row slot each, centred on the lifeline. */
  notes: {id: string; over: string; x: number; y: number; w: number; h: number; text: string}[];
  /** Per-message resolved geometry, one per doc edge (matched by edge id):
   * the arrow's two lifeline x's and its row y. x1 is the SOURCE side. */
  messages: {id: string; x1: number; x2: number; y: number}[];
  /** The figure's extent in doc coordinates. */
  width: number;
  height: number;
};

/** Shapes the language deliberately does not speak (GOBI-LOCK). Every entry
 * must carry its reason and must be GENUINELY unplaceable — an entry for a
 * shape a user CAN place is a bug (round-gobi-lock L2e fails on it):
 *   · lifeline/activation/fragment — the UML sequence pieces are HIDDEN from
 *     every create surface (SEQUENCE_ENABLED = false, src/presets/basic.ts);
 *     the language does not speak a hidden vocabulary (SPEC OQ-2). When the
 *     sequence preset ships, give them kinds and DELETE them from here. */
export const GOBI_HIDDEN_SHAPES: string[] = SEQUENCE_ENABLED
  ? [] as string[]
  : SEQUENCE_PALETTE.map((p) => String(p.shape));

export const GOBI_COLOR_KEYS: string[] = [...COLOR_KEYS];

/** The edge-flow vocabulary — the ONE union EdgeData.flow already carries
 * (src/edges/edgeData.ts); deriving it here keeps the language's flow: words
 * pinned to the animation set the canvas actually renders. */
export const GOBI_FLOW_KINDS: string[] = [...EDGE_FLOW_KINDS];

/** The flowIcon: vocabulary — the keys of the ONE glyph table (flowIcons.tsx);
 * a word the travelling chip cannot draw is refused. */
export const GOBI_FLOW_ICONS: string[] = [...FLOW_ICON_NAMES];

/** theme: — the five shipped board themes (theme.ts), never 'system' (a .gobi
 * document suggests a concrete theme; the user's OS preference is not one). */
export const GOBI_THEMES: string[] = [...THEME_IDS];

/** The valid `icon:` vocabulary (lucide names) — resolved by the VALIDATOR
 *  (gobiValidator.ts) from the real ICON_NAMES table so the two cannot drift. */
export const GOBI_ICON_NAMES: string[] = [];

export const GOBI_CARD_TOKENS: Record<string, string> = {
  '1': 'one', n: 'many', '0..1': 'zeroOrOne', '0..n': 'zeroOrMany',
};

/* -------------------------------------------------------------- document */

/* CORE-STEP2 (SPEC-GOBI-CORE §A / step 2) — the compiler's OUTPUT is a
 * surface-neutral GobiDocument, not a React-Flow board. Rules:
 *   · PLAIN DATA ONLY — no `Position`, `Node`, `Edge`, `style`, `data.*` or
 *     any other canvas/React-Flow vocabulary may appear here. The canvas
 *     shape is a SURFACE decision and lives in exactly one place,
 *     src/gobi/adapterCanvas.ts (toBoardDoc).
 *   · POST-LAYOUT — positions/sizes are resolved, so every surface paints
 *     identical geometry without running the layout itself.
 *   · AUTHORED + LANGUAGE-RESOLVED content only — palette factory defaults
 *     (the factory `kicker`, the default icon, the metric fields) are the
 *     canvas's business and are re-derived by the adapter through the same
 *     `item.make()` the panel uses; they are deliberately NOT in the doc.
 *   · `docVersion` bumps on any breaking shape change (starts at 1).
 *
 * The corpus (checks/fixtures/corpus/<name>.doc.json) pins this shape, and
 * checks/round-gobi-doc-parity.mjs asserts toBoardDoc(doc) === board.json
 * for every fixture. */
export type GobiDocColumn = {
  name: string;
  type: string;
  /* Flag columns are written ONLY when true — the same shape the RF table
   * node stores, so the adapter spreads them without re-deriving. */
  pk?: true;
  fk?: true;
  notNull?: true;
  unique?: true;
  /** UNISURF-S7 — the FK target table id (authored `ref:<id>`). */
  ref?: string;
};

/** One node of the document: the authored content plus the resolved
 *  post-layout geometry. `kind` is the LANGUAGE's kind word (a GOBI_KINDS
 *  member), never a palette label or an RF node type. */
export type GobiDocNode = {
  id: string;
  kind: string;
  /** The resolved title — a quoted title, or the identifier. */
  label: string;
  /** Authored `sub:` — present only when the author wrote one. */
  sub?: string;
  /** Authored `kicker:` — present only when written. */
  kicker?: string;
  /** Authored `icon:` (a validated lucide name). */
  icon?: string;
  /** Authored `color:` key — for the table kind this is the RESOLVED colour
   *  (the language's own 'cyan' default applied), for the card kinds it is
   *  present only when authored. */
  color?: string;
  /** The resolved body layout — written for the card kinds only (the
   *  compiler's content-driven default lives in the language, §2.9). */
  body?: 'card' | 'label-only';
  /** The resolved text style — written for every non-table kind. */
  textStyle?: {align: string; vAlign: string};
  /** The column list — table kind only. */
  columns?: GobiDocColumn[];
  /** P2 — the MATRIX reading of a table block (R6 §d). Written INSTEAD of
   *  `columns`, never beside it: row 1 of the block is `header`, the rest are
   *  value rows, and a one-token pipe-less row is a `band` (one cell, spans
   *  all columns). */
  matrix?: GobiDocMatrix;
  /** Post-layout size (the packed size for a member-holding group). */
  size: {w: number; h: number};
  /** Post-layout position, RELATIVE to `parent` when set (the same frame
   *  every surface resolves the parent chain in). */
  position: {x: number; y: number};
  /** Owning group id — absent for top-level nodes. */
  parent?: string;
  /** P6 — `lane:` on a group: the band's order (1-based). Present only when
   * authored; absent ⇒ the board is not a lane board, byte-identical. */
  lane?: number;
};

/** One edge: the authored payload plus the RESOLVED routing (the handle
 *  pair chosen by the placement passes) and the pinned-label result. */
export type GobiDocEdge = {
  id: string;
  from: string;
  to: string;
  /** The routed source side ('left' | 'right' | 'top' | 'bottom'). */
  fromHandle: string;
  /** The routed target side. */
  toHandle: string;
  label?: string;
  techn?: string;
  /** The authored cardinality tokens, e.g. ['0..1', '0..n']. */
  card?: [string, string];
  /** The resolved dash (the explicit keyword wins over the operator, §2.4). */
  dash: 'solid' | 'dashed' | 'dotted';
  flow?: string;
  flowIcon?: string;
  flowCount?: number;
  /** The label-placement pass's pinned offset — present only when the
   *  auto-centred label would have been unreadable. */
  labelOffset?: {x: number; y: number};
  /** P1 DUMMY RANKS: per-gap cut points for an edge spanning >= 2 layout
   *  layers (compiler OUTPUT, not .gobi syntax — labelOffset precedent).
   *  The routers draw through these cuts instead of overflying a rank. */
  lane?: {x: number; y: number}[];
};

/** The compiler's success payload. `name`/`direction`/`theme` are the
 *  document's own metadata (the language's 'Untitled' default applied);
 *  board identity (id, updatedAt) is a SURFACE concern and is minted by
 *  the adapter, not stored here. */
export type GobiDocument = {
  docVersion: 1;
  name: string;
  /** The authored `direction` header — PRESENT only when the text speaks the
   *  statement; absent == the TB default (layout always has the AST seed).
   *  Header-less boards carry no key and serialise byte-identically (round
   *  trip; SWEEP-REPAIR t_880df324 materialised the seed and grew every
   *  pre-header board's JSON by `"direction":"TB",` = 17 B). */
  direction?: 'LR' | 'TB';
  /** The requested theme name, NOT resolved colours (boards never store a
   *  theme; this is authored metadata for the render-only surfaces). */
  theme?: string;
  /** P5 — the sequence pass's resolved geometry, present ONLY on a `kind
   * sequence` document (optional field: absent == every other kind, and the
   * serialised bytes of a non-sequence doc cannot change). */
  sequence?: GobiDocSequence;
  nodes: GobiDocNode[];
  edges: GobiDocEdge[];
};

/* ------------------------------------------------------------- suggestions */

/** Plain Levenshtein (the spec's ≤ 2 suggestion budget is applied by callers). */
export function gobiLevenshtein(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({length: n + 1}, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return prev[n];
}

/** Closest vocabulary word within distance 2 (first on ties — deterministic),
 *  or null when nothing is close enough (caller lists the categories instead). */
export function gobiSuggest(word: string, words: string[]): string | null {
  let best: string | null = null;
  let bestD = 3; // > the suggestion budget
  for (const w of words) {
    const d = gobiLevenshtein(word, w);
    if (d < bestD) { bestD = d; best = w; }
  }
  return best;
}

/** The §3.4 "valid kinds by category" listing for hopeless spellings. */
export function gobiKindList(): string {
  return GOBI_SHAPE_CATEGORIES.map((c) => `${c.label} (${c.kinds.join(', ')})`).join(' · ');
}

/** Closest shipped kind by plain Levenshtein, no cutoff (GOBI-FIX2); first on
 * ties in GOBI_KINDS order. A SUGGESTION string only — the input stays
 * refused; the vocabulary stays closed (no aliases, ever). */
export function closestGobiKind(word: string): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const k of GOBI_KINDS) {
    const d = gobiLevenshtein(word, k);
    if (d < bestD) { bestD = d; best = k; }
  }
  return best;
}

/** ROUND GOBI-HINT (2026-10-29) — curated suggestions for the role words
 * users actually type, where Levenshtein lands on a nonsense neighbour
 * (measured pre-fix: postgres -> "note", kafka -> "manual", redis -> "io").
 * HINTS ONLY — never accepted as a kind. Consulted BEFORE the distance
 * metric when building the suggestion TEXT; the input word stays refused,
 * and no curated word ever reaches the compiler as a valid kind. */
export const GOBI_KIND_HINTS: Record<string, string> = {
  producer: 'actor',
  broker: 'queue',
  consumer: 'service',
  kafka: 'queue',
  redis: 'database',
  postgres: 'database',
  lambda: 'process',
  server: 'service',
};

/** The suggestion for an unknown kind word (GOBI-HINT): the curated hint
 * when its target is still a shipped kind, otherwise the GOBI-FIX2 distance
 * pick — so a retired target degrades to the distance suggestion instead of
 * naming a kind that does not exist. Text only; callers keep the word
 * refused. */
export function gobiKindHint(word: string): string | null {
  const curated = GOBI_KIND_HINTS[word];
  return curated !== undefined && GOBI_KINDS.includes(curated)
    ? curated
    : closestGobiKind(word);
}
