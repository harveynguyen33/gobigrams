/* ROUND GOBI-1 — the .gobi parser (SPEC §2.2 EBNF). Recursive descent, line-
 * oriented outside blocks (one statement per line), newline-agnostic inside
 * `{}` blocks. Error-recovering: a bad line records a GobiError and the parse
 * resumes at the next line, so ONE pass reports ALL bad lines (§3.1 step 2).
 *
 * Contextual keywords: `board`/`direction`/`theme` are only headers when they
 * start a line; `"note" = service` is a node NAMED note (SPEC §2.1).
 *
 * The parser itself owns the checks that need no cross-line semantics beyond
 * the declaration table it maintains as it goes:
 *   · duplicate declaration ids (spec-exact wording),
 *   · `{` blocks only on declared groups (and closed by `}`),
 *   · edge endpoints already declared.
 * Everything else (shape/color/icon/flow vocab, membership duplicates, group
 * cycles, emptiness) is the validator's — EXCEPT vocabulary the grammar pins
 * (direction/theme values, attr keys, card tokens), which the parser rejects
 * with suggestions because it is the only place the token is in hand. */

import {lexGobi} from './gobiLexer';
import {
  GobiLexError,
  GOBI_KINDS,
  GOBI_COLOR_KEYS,
  GOBI_FLOW_KINDS,
  GOBI_FLOW_ICONS,
  GOBI_THEMES,
  GOBI_CARD_TOKENS,
  GOBI_ATTR_KEYS,
  GOBI_LAYOUT_KEYS,
  GOBI_EDGE_TAIL_KEYWORDS,
  GOBI_FIGURE_KINDS,
  GOBI_FIGURE_PASSES_SHIPPED,
  GOBI_SEQ_ACTOR_WORD,
  GOBI_SEQ_ACTIVATION_WORDS,
  GOBI_SEQ_FRAGMENT_WORDS,
  GOBI_SEQ_NOTE_WORD,
  GOBI_SEQ_OVER_WORD,
  GOBI_SEQ_REFUSED_WORDS,
  gobiKindHint,
  gobiSuggest,
  gobiKindList,
  type GobiAst,
  type GobiError,
  type GobiEdgeStmt,
  type GobiMembershipStmt,
  type GobiNodeKind,
  type GobiNodeStmt,
  type GobiActivationStmt,
  type GobiFragmentStmt,
  type GobiSeqNoteStmt,
  type GobiStatement,
  type GobiToken,
} from './gobiTypes';
import {GOBI_ALIGN_VALUES, GOBI_VALIGN_VALUES, GOBI_BODY_VALUES} from './gobiText';

const SHAPE_KINDS = new Set<string>(GOBI_KINDS);
const ATTR_KEYS = new Set<string>(GOBI_ATTR_KEYS);
/* P4 — the edge-tail words come from gobiTypes now (one datum): the same
 * table the vocabulary projects, the edge-tail loop consumes, and the
 * teaching messages name. A hardcoded duplicate here could drift. */
const EDGE_TAIL_KEYWORDS = new Set<string>(GOBI_EDGE_TAIL_KEYWORDS);

type Declared = {kind: 'node' | 'group' | 'table' | 'text' | 'invalid'; line: number};

export function parseGobi(text: string): {ok: true; ast: GobiAst} | {ok: false; ast: GobiAst | null; errors: GobiError[]} {
  const errors: GobiError[] = [];
  let tokens: GobiToken[];
  try {
    tokens = lexGobi(text);
  } catch (e) {
    if (e instanceof GobiLexError) {
      return {ok: false, ast: null, errors: [{line: e.line, col: e.col, message: e.message.replace(/^line \d+: /, '')}]};
    }
    throw e;
  }

  const ast: GobiAst = {board: null, direction: 'TB', directionSpoken: false, directionLine: 0, theme: null, aspect: null, aspectLine: 0, layout: null, kind: null, kindLine: 0, statements: []};
  const declared = new Map<string, Declared>();
  /** Bind id -> an INVALID placeholder (GOBI-FIX2). Used ONLY when a declaration
   *  fails solely on an unknown kind: the id still counts as "seen" so edges and
   *  membership blocks referencing it do NOT re-report "never declared" (one bad
   *  kind = one error). Diagnosis only — the document still refuses and never
   *  emits a board, and the placeholder never reaches the AST or a BoardDoc.
   *  Keep the FIX2-BIND markers: the round-gobi-errors.mjs negative control
   *  reverts exactly these lines to prove C1 goes red without them. */
  const declare = (id: string, d: Declared) => { declared.set(id, d); };
  let sawStatement = false; // board must be the FIRST statement (before any other)
  /** P5 — open alt/loop/opt depth. `else`/`end` without an opener is a
   *  teaching error, not a silently ignored line. */
  let seqFragDepth = 0;

  const err = (t: {line: number; col: number}, message: string, hint?: string) => {
    errors.push({line: t.line, col: t.col, message, ...(hint ? {hint} : {})});
  };

  let p = 0;
  const peek = (): GobiToken | undefined => tokens[p];
  const at = (type: string, value?: string): boolean => {
    const t = tokens[p];
    return !!t && t.type === type && (value === undefined || t.value === value);
  };
  const next = (): GobiToken | undefined => tokens[p++];
  /** Skip to the first token on a LATER line (error recovery, §3.1). */
  const skipToNextLine = () => {
    if (p === 0) { p++; return; }
    const t = tokens[p - 1];
    if (!t) return;
    while (p < tokens.length && tokens[p]!.line === t.line) p++;
  };

  /* ---------------- statement dispatch (one per line, outside blocks) ----- */

  while (p < tokens.length) {
    const t = peek()!;
    if (t.type !== 'ident' && t.type !== 'string') {
      err(t, `"${String(t.value)}" cannot start a statement`);
      next(); skipToNextLine();
      continue;
    }
    parseStatementLine();
  }

  function parseStatementLine() {
    const first = peek()!;
    const line = first.line;
    const nxt = tokens[p + 1];

    // board statement — must be the FIRST statement; `board = …` is a node NAMED board
    if (first.type === 'ident' && first.value === 'board' && nxt?.type !== '=' && nxt?.type !== ':' && nxt?.type !== 'arrow' && nxt?.type !== '{') {
      p++;
      if (!at('string')) {
        err(tokens[p] ?? first, 'board needs a quoted name: board "Untitled"');
        skipToNextLine(); return;
      }
      if (sawStatement) {
        err(first, 'the board statement must come first — move it above every node, edge and group');
      }
      ast.board = {name: String(next()!.value), line};
      sawStatement = true;
      endOfStatement(line);
      return;
    }
    if (first.type === 'ident' && first.value === 'direction' && nxt?.type !== '=') {
      p++;
      if (ast.directionSpoken) {
        err(first, `direction appears twice (line ${ast.directionLine} and line ${line}) — the last would silently win; keep one`);
        if (at('ident', 'TB') || at('ident', 'LR')) next();
      }
      else if (at('ident', 'TB') || at('ident', 'LR')) {
        const v = String(next()!.value);
        if (ast.kind === 'sequence' && v === 'LR') {
          /* P5 — a sequence's y axis IS document order; LR would silently
           * change nothing, so it teaches instead. */
          err(first, 'direction LR is refused in a sequence document — a sequence always lays out top-down (document order is the y axis); direction belongs to the layered pass');
        } else {
          ast.direction = v as 'TB' | 'LR';
          ast.directionSpoken = true; /* authoring truth, distinct from the layout seed */
          ast.directionLine = line;
        }
      } else {
        err(tokens[p] ?? first, 'direction must be TB or LR (top-down is the default)');
        if (at('ident')) next();
      }
      sawStatement = true;
      endOfStatement(line);
      return;
    }
    if (first.type === 'ident' && first.value === 'theme' && nxt?.type !== '=') {
      p++;
      if (at('ident') && GOBI_THEMES.includes(String(peek()!.value))) {
        ast.theme = String(next()!.value);
      } else {
        err(tokens[p] ?? first, `theme must be one of: ${GOBI_THEMES.join(', ')}`);
        if (at('ident')) next();
      }
      sawStatement = true;
      endOfStatement(line);
      return;
    }

    /* P4 (K*) — `kind <pass>`: the layout-pass selector. Shipped as a
     * VALIDATED SURFACE: sequence|mindmap|org|swimlane are accepted vocabulary
     * but no pass is implemented in this build, so selecting one TEACHES (says
     * the pass is missing and what to do) instead of silently falling back to
     * the layered pass. `kind = service "K"` stays a node named kind. */
    if (first.type === 'ident' && first.value === 'kind' && nxt?.type !== '=' && nxt?.type !== ':' && nxt?.type !== 'arrow' && nxt?.type !== '{') {
      p++;
      if (!at('ident') || !GOBI_FIGURE_KINDS.includes(String(peek()!.value))) {
        /* P6 (t_d96961b5) — the honest refusal: a time axis needs date
         * literals, unit arithmetic and an overflow policy = a language
         * change in a charter-"no floats" language, and its failure would
         * be SILENT (the layered pass passes every invariant while knowing
         * nothing about quarters). A roadmap/gantt kind is refused BY NAME
         * with the honest shape: ordered buckets, no axis implied. */
        const word = at('ident') ? String(peek()!.value) : '';
        if (word === 'roadmap' || word === 'gantt') {
          err(tokens[p] ?? first, `kind ${word} is refused — a time axis needs date literals, unit arithmetic and an overflow policy, and this language carries no floats. The honest shape is a bucket board: name your buckets (Q1, Q2, …) as plain groups in authored order — ordered buckets, no axis implied.`);
          if (at('ident')) next();
          sawStatement = true;
          endOfStatement(line);
          return;
        }
        err(tokens[p] ?? first, `kind must be one of: ${GOBI_FIGURE_KINDS.join(', ')} — it picks the layout pass that shapes the whole board`);
        if (at('ident')) next();
      } else {
        const word = String(next()!.value);
        ast.kind = word;
        ast.kindLine = line;
        /* P5 (t_cf974fc2) — a pass whose layout SHIPS (GOBI_FIGURE_PASSES_SHIPPED)
         * no longer teaches here: the parser simply selects it and the compiler
         * runs the pass's own layout. Every other declared pass still teaches —
         * the key would silently change nothing. */
        if (!(GOBI_FIGURE_PASSES_SHIPPED as readonly string[]).includes(word)) {
          err(first, `kind ${word} — the ${word} layout pass is not implemented in this build; every board renders with the default layered pass, so the key would silently change nothing. Remove it until the pass ships.`);
        }
      }
      sawStatement = true;
      endOfStatement(line);
      return;
    }

    /* P5 (t_cf974fc2) — the SEQUENCE grammar's statement words. They dispatch
     * ONLY when the document declared `kind sequence`, so a plain board's
     * lines keep their exact old parse (a doc without `kind sequence` cannot
     * change bytes). A word that the pass refuses (par/coregion/destroy) is
     * named BY the refusal with the legal fragment set from the same table —
     * vocabulary-aware, never a bare "unknown keyword". */
    if (ast.kind === 'sequence' && first.type === 'ident') {
      const w = String(first.value);
      const plainWord = nxt?.type !== '=' && nxt?.type !== ':' && nxt?.type !== 'arrow' && nxt?.type !== '{';
      if (plainWord && (GOBI_SEQ_REFUSED_WORDS as readonly string[]).includes(w)) {
        /* CONSUME the word before the line skip: skipToNextLine resumes at the
         * last CONSUMED token's line — without next() the skip is a no-op and
         * the dispatch loop spins forever (measured: OOM on `par "x"`). */
        next();
        err(first, `${w} is refused in a sequence document — it puts two messages on one row or ends a lifeline mid-figure, and this layout's arithmetic is document order (one row per message). The fragments this build speaks: ${GOBI_SEQ_FRAGMENT_WORDS.join(', ')}.`);
        skipToNextLine();
        return;
      }
      if (plainWord && (GOBI_SEQ_ACTIVATION_WORDS as readonly string[]).includes(w)) {
        next(); // the verb
        const targetTok = peek();
        if (!targetTok || targetTok.line !== line || (targetTok.type !== 'ident' && targetTok.type !== 'string')) {
          err(tokens[p] ?? first, `${w} needs an actor id: ${w} web`);
          skipToNextLine();
          return;
        }
        next();
        const target = String(targetTok.value);
        if (!declared.has(target)) {
          err(targetTok, `${w} names "${target}", which is never declared. Declare the actor first: ${target} = actor "…"` + (ast.kindLine ? ` (kind sequence is on line ${ast.kindLine})` : ''));
        }
        const stmt: GobiActivationStmt = {kind: 'activation', verb: w as GobiActivationStmt['verb'], id: target, line, col: first.col};
        ast.statements.push(stmt);
        endOfStatement(line);
        return;
      }
      if (plainWord && (GOBI_SEQ_FRAGMENT_WORDS as readonly string[]).includes(w)) {
        next(); // the op word
        let label: string | null = null;
        const labTok = peek();
        if (labTok && labTok.line === line && labTok.type === 'string') label = String(next()!.value);
        if (w === 'else' || w === 'end') {
          if (seqFragDepth === 0) {
            err(first, `${w} closes a fragment, but no alt/loop/opt is open — an ${w} needs its opener above it`);
            skipToNextLine();
            return;
          }
          if (w === 'end') seqFragDepth--;
        } else {
          seqFragDepth++;
        }
        const stmt: GobiFragmentStmt = {kind: 'fragment', op: w as GobiFragmentStmt['op'], label, line, col: first.col};
        ast.statements.push(stmt);
        endOfStatement(line);
        return;
      }
      if (plainWord && w === GOBI_SEQ_NOTE_WORD && nxt?.type === 'ident' && nxt.value === GOBI_SEQ_OVER_WORD) {
        next(); // note
        next(); // over
        const overTok = peek();
        if (!overTok || overTok.line !== line || (overTok.type !== 'ident' && overTok.type !== 'string')) {
          err(tokens[p] ?? first, `note over needs an actor id: note over web "text"`);
          skipToNextLine();
          return;
        }
        next();
        const over = String(overTok.value);
        if (!declared.has(over)) {
          err(overTok, `note over names "${over}", which is never declared. Declare the actor first: ${over} = actor "…"`);
        }
        let text: string | null = null;
        const txtTok = peek();
        if (txtTok && txtTok.line === line && txtTok.type === 'string') text = String(next()!.value);
        const stmt: GobiSeqNoteStmt = {kind: 'seqNote', over, text, line, col: first.col};
        ast.statements.push(stmt);
        endOfStatement(line);
        return;
      }
      if (plainWord && w === GOBI_SEQ_ACTOR_WORD && nxt?.type === 'ident') {
        /* `actor <id> "Name" [attrs]` — sugar for `<id> = actor "Name"`. The
         * SAME statement model (a node with nodeKind 'actor'): declared, dup-
         * checked and attr-parsed through the exact declaration semantics. */
        next(); // actor
        const idTok2 = next()!;
        const idv2 = String(idTok2.value);
        if (declared.has(idv2)) err(idTok2, `"${idv2}" is declared twice. Rename one of them.`);
        declare(idv2, {kind: 'node', line: idTok2.line});
        const stmt: GobiNodeStmt = {kind: 'node', id: idv2, nodeKind: GOBI_SEQ_ACTOR_WORD as GobiNodeKind, shape: GOBI_SEQ_ACTOR_WORD, title: null, attrs: {}, line: idTok2.line, col: idTok2.col};
        ast.statements.push(stmt);
        const t = peek();
        if (t && t.line === line && t.type === 'string') stmt.title = String(next()!.value);
        parseAttrs(stmt, false);
        endOfStatement(line);
        return;
      }
    }

    /* P3 (t_8bcd8886) — the shape directives. `aspect <ratio>` asks for the
     * finished figure's width/height; `layout wrapped [rows:N]` folds the
     * layered result into rank-rows by hand. They are mutually exclusive:
     * aspect PICKS the row count for you, rows:N FIXES it by hand — saying
     * both is a teaching error, not a silent precedence. */
    const clash = (atTok: GobiToken) => err(atTok,
      'aspect and layout wrapped are mutually exclusive — aspect chooses the row count for you; keep one');

    if (first.type === 'ident' && first.value === 'aspect' && nxt?.type !== '=') {
      p++;
      if (at('number')) {
        const v = Number(next()!.value);
        if (!(v > 0) || v > 20) {
          err(first, `aspect must be a number between 0.1 and 20 — it is the width/height you want the finished figure to have (e.g. aspect 1.4)`);
        } else if (ast.kind === 'sequence') {
          /* P5 (cross-phase invariant 3) — the pass that knows WHY the y axis
           * is not free owns this refusal, and names the reason. */
          err(first, 'aspect is refused in a sequence document — the y axis is document order (one row per message at a fixed pitch), so the figure\'s ratio is not free; add or remove statements to change it');
        } else if (ast.layout) {
          clash(first);
        } else {
          ast.aspect = v;
          ast.aspectLine = line;
        }
      } else {
        err(tokens[p] ?? first, 'aspect needs a number: aspect 1.4 — the width/height you want the finished figure to have');
        if (at('ident') || at('number')) next();
      }
      sawStatement = true;
      endOfStatement(line);
      return;
    }
    if (first.type === 'ident' && first.value === 'layout' && nxt?.type !== '=') {
      p++;
      if (!at('ident') || !GOBI_LAYOUT_KEYS.includes(String(peek()!.value))) {
        err(tokens[p] ?? first, `layout must be wrapped — the only wrap mode today: layout wrapped (optionally: layout wrapped rows:3)`);
        if (at('ident')) next();
      } else {
        next();
        let rows: number | null = null;
        if (at('ident', 'rows')) {
          next();
          if (!at(':')) {
            err(tokens[p] ?? first, 'rows needs a colon and a whole number: layout wrapped rows:3');
          } else {
            next();
            const v = at('number') ? Number(peek()!.value) : NaN;
            if (Number.isInteger(v) && v >= 1) rows = Number(next()!.value);
            else {
              err(tokens[p] ?? first, 'rows must be a whole number of 1 or more: rows:3');
              if (at('number')) next();
            }
          }
        }
        if (ast.kind === 'sequence') err(first, 'layout wrapped is refused in a sequence document — the y axis is document order (one row per message), so there are no ranks to wrap');
        else if (ast.aspect != null) clash(first);
        else if (ast.layout) err(first, `layout appears twice (line ${ast.layout.line} and line ${line}) — the last would silently win; keep one`);
        else ast.layout = {mode: 'wrapped', rows, line};
      }
      sawStatement = true;
      endOfStatement(line);
      return;
    }

    // string-named declaration: "order items" = service
    if (first.type === 'string') {
      const name = String(next()!.value);
      if (!at('=')) {
        err(tokens[p] ?? first, `expected "=" after the quoted name "${name}"`);
        skipToNextLine(); return;
      }
      next();
      parseDeclAfterEq(name, first, false);
      sawStatement = true;
      return;
    }

    // ident-led: declaration / edge / membership block
    const id = next()!;
    const idv = String(id.value);

    if (at('=')) {
      next();
      parseDeclAfterEq(idv, id, true);
      sawStatement = true;
      return;
    }

    if (at('arrow')) {
      parseEdge(id, idv, line);
      sawStatement = true;
      return;
    }

    if (at('{')) {
      parseMembership(id, idv, line);
      sawStatement = true;
      return;
    }

    // a helpful quoting hint when the next word on the line is another name
    const followed = peek();
    const multiword = followed && followed.line === line && (followed.type === 'ident' || followed.type === 'string');
    err(tokens[p] ?? id, `expected "=" (declare), an arrow (connect) or "{" (group members) after "${idv}"${multiword ? ` — multi-word names need quotes: "${idv} ${String(followed!.value)}" = service` : ''}`);
    skipToNextLine();
  }

  /* ---------------- declarations: id = kind ... --------------------------- */

  function parseDeclAfterEq(id: string, idTok: GobiToken, bare: boolean) {
    const kindTok = peek();
    if (!kindTok || (kindTok.type !== 'ident' && kindTok.type !== 'string')) {
      err(kindTok ?? idTok, `expected a kind after "=" — e.g. ${id.includes(' ') ? `"${id}"` : id} = service`);
      skipToNextLine(); return;
    }
    const kindWord = String(kindTok.value);
    // quoted kind word is never a kind
    if (kindTok.type === 'string' || !SHAPE_KINDS.has(kindWord)) {
      const suggestion = kindTok.type === 'ident' ? gobiSuggest(kindWord, GOBI_KINDS) : null;
      if (suggestion) {
        err(kindTok, `I don't know the shape "${kindWord}". Did you mean "${suggestion}"?`);
      } else {
        // GOBI-FIX2: hopeless spellings still name the CLOSEST shipped kind
        // (GOBI-HINT: curated role-word hints first, then the distance pick —
        // never a synonym map, and the word itself stays refused). Falls back
        // to the category list for a blank.
        const closest = kindTok.type === 'ident' ? gobiKindHint(kindWord) : null;
        err(kindTok, closest
          ? `I don't know the shape "${kindWord}". Did you mean "${closest}"? Valid kinds: ${gobiKindList()}`
          : `I don't know the shape "${kindWord}". Valid kinds: ${gobiKindList()}`);
      }
      /* FIX2-BIND: the declaration failed ONLY on its kind — bind the id as an
       * invalid placeholder so downstream edges/memberships stop re-reporting
       * "never declared". Structural failures (no kind word, malformed line)
       * keep cascading by design. FIX2-BIND */
      declare(id, {kind: 'invalid', line: idTok.line});
      skipToNextLine(); return;
    }
    next();
    if (bare && declared.has(id)) {
      err(idTok, `"${id}" is declared twice. Rename one of them.`);
    }
    const nodeKind = kindWord as GobiNodeKind;
    declare(id, {kind: nodeKind === 'group' ? 'group' : nodeKind === 'table' ? 'table' : nodeKind === 'text' ? 'text' : 'node', line: idTok.line});

    const stmt: GobiStatement = {
      kind: 'node', id, nodeKind,
      shape: nodeKind === 'table' || nodeKind === 'text' ? null : nodeKind,
      title: null, attrs: {}, line: idTok.line, col: idTok.col,
    };
    ast.statements.push(stmt);

    // title (optional STRING)
    if (at('string')) stmt.title = String(next()!.value);

    // attrs (key : value)+
    parseAttrs(stmt, false);

    // table block — ONE construct, TWO readings (R6 §d): the block's first
    // non-empty row decides, by the presence of `|`, between the typed ERD
    // grammar and the value-cell matrix grammar. Decided ONCE, never per row.
    if (at('{')) {
      if (nodeKind !== 'table') {
        err(peek()!, `only the table kind takes a { columns } block — "${id}" is a ${nodeKind}`);
        // consume the block so recovery resumes after it
        parseBlockRaw();
        return;
      }
      const block = parseTableBlock(id);
      if (block.matrix) stmt.matrix = block.matrix;
      else stmt.columns = block.columns;
      return;
    }
    /* P4 (T4) — a bare EDGE word after the title teaches the edge-tail form
     * instead of the generic "does not belong on this line". */
    const trail = peek();
    if (trail && trail.type === 'ident' && trail.line === idTok.line
        && EDGE_TAIL_KEYWORDS.has(String(trail.value)) && tokens[p + 1]?.type !== ':') {
      err(trail, `${String(trail.value)} is an EDGE word — it goes on the edge tail: a -> b ${String(trail.value)} (a node takes ${GOBI_ATTR_KEYS.join(', ')})`);
      skipToNextLine();
      return;
    }
    endOfStatement(idTok.line);
  }

  /* P4 (R5) — the teaching voice for a word in the attribute position: name
   * the token, name the LEGAL set in this position (GOBI_ATTR_KEYS, one datum
   * with the vocabulary), and offer ONE suggested edit — for an edge-tail
   * word the suggested edit is the node attribute that usually carries the
   * same intent (sub). col comes from the token, so the line:col printout is
   * already exact. */
  function teachAttrPosition(keyTok: GobiToken) {
    const key = String(keyTok.value);
    /* The ':' is still unconsumed — peek() is the COLON, the VALUE sits at
     * tokens[p + 1]. Reading peek() here degraded the suggestion to ':…'. */
    const val = tokens[p + 1];
    const shown = val && (val.type === 'string' || val.type === 'ident') ? `:"${String(val.value)}"` : ':…';
    if (EDGE_TAIL_KEYWORDS.has(key)) {
      err(keyTok, `${key}: is an EDGE attribute — a node takes ${GOBI_ATTR_KEYS.join(', ')}; did you mean sub${shown}?`);
      return;
    }
    const sug = gobiSuggest(key, GOBI_ATTR_KEYS);
    err(keyTok, `"${key}:" is not a node attribute — a node takes ${GOBI_ATTR_KEYS.join(', ')}`
      + (sug ? `; did you mean ${sug}${shown}?` : ''));
  }

  function parseAttrs(stmt: {attrs: Record<string, string>}, edge: boolean) {
    while (at('ident') && tokens[p + 1]?.type === ':') {
      const keyTok = next()!; // key
      /* P4 (R5) — a word in the attribute position that the position does not
       * accept TEACHES instead of blaming line structure: it names itself, the
       * LEGAL set in this position, and (for an edge-tail word) the right
       * place to put it. The legal list is GOBI_ATTR_KEYS — the same table
       * the vocabulary projects, so endpoint and error cannot drift. */
      if (!ATTR_KEYS.has(String(keyTok.value))) {
        teachAttrPosition(keyTok);
        skipToNextLine();
        return;
      }
      next(); // ':'
      const valTok = peek();
      /* P3 — `rank:` takes a NUMBER (the layer pin), every other attr an
       * ident/string value. A rank that is not a whole number >= 0 is refused
       * at the token that carries it. */
      const wantsNumber = String(keyTok.value) === 'rank' || String(keyTok.value) === 'lane';
      if (!valTok || (valTok.type !== 'ident' && valTok.type !== 'string' && !(wantsNumber && valTok.type === 'number'))) {
        err(valTok ?? keyTok, `${edge ? 'edge' : 'node'} attribute ${keyTok.value} needs a value`);
        skipToNextLine(); return;
      }
      next();
      const key = String(keyTok.value);
      const val = String(valTok.value);
      if (wantsNumber) {
        const v = Number(val);
        const isLane = key === 'lane';
        if (!Number.isInteger(v) || v < (isLane ? 1 : 0)) {
          err(valTok, isLane
            ? 'lane must be a whole number of 1 or more — it orders the bands top to bottom: lane:1, lane:2'
            : 'rank must be a whole number of 0 or more — it pins the node at least that many layers deep: rank:2');
        } else {
          stmt.attrs[key] = val;
        }
        continue;
      }
      stmt.attrs[key] = val;
      /* P4 (E3) — eyebrow overrides kicker on the SAME painted label slot;
       * saying both is an authoring mistake worth teaching. */
      if ((key === 'eyebrow' && stmt.attrs.kicker) || (key === 'kicker' && stmt.attrs.eyebrow)) {
        err(valTok, 'eyebrow and kicker are the same painted label — keep one (a node takes eyebrow OR kicker, not both)');
      }
      if (key === 'color' && valTok.type === 'ident' && !GOBI_COLOR_KEYS.includes(val)) {
        const sug = gobiSuggest(val, GOBI_COLOR_KEYS);
        err(valTok, sug
          ? `color "${val}" isn't a board colour. Did you mean "${sug}"?`
          : `color "${val}" isn't a board colour. Try: ${GOBI_COLOR_KEYS.join(', ')}.`);
      }
      /* ROUND GOBI-TEXT (§2.9) — the same closed world the kind word lives in:
       * the language may only say a value the canvas can actually render, so an
       * unknown alignment is REFUSED at the token that carries it and the
       * message names all the legal ones. */
      if (key === 'align' && !GOBI_ALIGN_VALUES.includes(val)) {
        err(valTok, `align "${val}" isn't a text alignment. Try: ${GOBI_ALIGN_VALUES.join(', ')}.`);
      }
      if (key === 'valign' && !GOBI_VALIGN_VALUES.includes(val)) {
        err(valTok, `valign "${val}" isn't a vertical alignment. Try: ${GOBI_VALIGN_VALUES.join(', ')}.`);
      }
      /* GOBI-TEXT-FIT (R3) — the body layout is a closed world too: card |
         simple, with a spelling suggestion at the offending token. */
      if (key === 'body' && !GOBI_BODY_VALUES.includes(val)) {
        const sug = gobiSuggest(val, GOBI_BODY_VALUES);
        err(valTok, sug
          ? `body "${val}" isn't a body layout. Did you mean "${sug}"? Try: ${GOBI_BODY_VALUES.join(', ')}.`
          : `body "${val}" isn't a body layout. Try: ${GOBI_BODY_VALUES.join(', ')}.`);
      }
      if (key === 'kicker' && valTok.type === 'string' && val.includes(' ')) {
        // kicker is a single word by convention but a string is legal; no error.
      }
    }
  }

  /* ---------------- table blocks: the one-construct / two-mode rule -------- */

  type ParsedTableBlock = {
    columns: {name: string; type: string; pk: boolean; fk: boolean; notNull: boolean; unique: boolean; ref?: string; line: number}[];
    matrix?: {header: {text: string; quoted: boolean}[]; rows: {cells: {text: string; quoted: boolean}[]; band?: true}[]};
  };

  function parseTableBlock(id: string): ParsedTableBlock {
    next(); // '{'
    /* THE DECISION POINT (R6 §d rule 1-2, the ONE keywordless look-ahead):
     * scan the block's first non-empty row — a `|` before the row's `;`/`}`
     * terminator means MATRIX; reaching the terminator without one means ERD.
     * Leading `;` tokens are empty rows, skipped. Never re-decided mid-block. */
    let q = p;
    while (q < tokens.length && tokens[q]!.type === ';') q++;
    let matrixMode = false;
    for (; q < tokens.length; q++) {
      const t = tokens[q]!;
      if (t.type === 'pipe') { matrixMode = true; break; }
      if (t.type === ';' || t.type === '}') break;
    }
    const block = matrixMode ? parseMatrixRows(id) : parseErdColumns(id);
    if (!at('}')) {
      err(tokens[Math.min(p, tokens.length - 1)] ?? {line: 1, col: 1}, `the { block is never closed — add the missing "}"`);
      // recover: consume rest
      p = tokens.length;
    } else {
      next();
    }
    return block;
  }

  /** The MATRIX reading: row 1 is the header; later pipe rows are value rows
   *  whose cell count must equal the header's; a one-token pipe-less row is a
   *  single-cell band spanning all columns. Cells are ident/string/number
   *  tokens; the quoted flag records how the author wrote the cell. */
  function parseMatrixRows(id: string): ParsedTableBlock {
    const isCellTok = (t?: GobiToken) => !!t && (t.type === 'ident' || t.type === 'string' || t.type === 'number');
    const readCell = (t?: GobiToken) =>
      isCellTok(t) ? {text: String(t!.value), quoted: t!.type === 'string'} : null;
    let header: {text: string; quoted: boolean}[] | null = null;
    const rows: {cells: {text: string; quoted: boolean}[]; band?: true}[] = [];
    while (p < tokens.length && !at('}')) {
      if (at(';')) { next(); continue; }
      const rowTok = peek()!;
      if (at('pipe')) {
        err(rowTok, `a matrix row begins with its label cell — move the "|" after it`);
        next(); skipToNextLine(); continue;
      }
      const first = readCell(peek());
      if (!first) {
        err(rowTok, `expected a matrix cell (a word, a number or a quoted string), got "${String(rowTok.value)}"`);
        next(); skipToNextLine(); continue;
      }
      next();
      const cells = [first];
      if (isCellTok(peek())) {
        /* R6 §d error 1 — an ERD-shaped row inside a MATRIX block. Two tokens
         * and no pipe is `name type`, not a band and not a wider row. */
        err(rowTok, `table "${id}" is a MATRIX (a "|" was found in this block); this row is a typed column. A table is one mode or the other.`);
        skipToNextLine(); continue;
      }
      if (!at('pipe')) {
        /* one token, no pipe, row over → a single-cell band (R6 §d rule 3) */
        rows.push({cells, band: true});
        if (at(';')) next();
        continue;
      }
      while (at('pipe')) {
        next();
        const cell = readCell(peek());
        if (!cell) {
          const t = peek();
          err(t ?? rowTok, `expected a matrix cell after "|", got "${String(t?.value ?? '')}"`);
          if (t) next();
          skipToNextLine();
          break;
        }
        next();
        cells.push(cell);
      }
      if (header === null) {
        /* row 1 (the row the mode decision found the pipe in) IS the header */
        header = cells;
        if (at(';')) next();
        continue;
      }
      if (header && cells.length !== header.length) {
        /* R6 §d error 3 — ragged. Not "at least", not padded. */
        err(rowTok, `table "${id}" row has ${cells.length} cells; the header has ${header.length}.`);
        if (at(';')) next();
        continue;
      }
      rows.push({cells});
      if (at(';')) next();
    }
    return {columns: [], matrix: {header: header ?? [], rows}};
  }

  /** The ERD reading — today's `name type [pk|fk|notnull|unique|ref:<id>]… ;`
   *  grammar, byte-identical. The only additions are the two named `|`
   *  errors (R6 §d error 4) and the first-row collision teaching error. */
  function parseErdColumns(id: string): ParsedTableBlock {
    const cols: {name: string; type: string; pk: boolean; fk: boolean; notNull: boolean; unique: boolean; ref?: string; line: number}[] = [];
    const pipeError = (f: GobiToken) => {
      err(f, `"|" is not legal in an ERD column row (this block's first row is a typed column).`);
      next();
      skipToNextLine();
    };
    while (p < tokens.length && !at('}')) {
      const nameTok = peek()!;
      if (nameTok.type === ';') { next(); continue; }
      if (nameTok.type === 'pipe') { pipeError(nameTok); continue; }
      if (nameTok.type !== 'ident' && nameTok.type !== 'string') {
        err(nameTok, `expected a column name inside the table block, got "${String(nameTok.value)}"`);
        /* consume the offender before the line skip: if it sits on a fresh
         * line, a bare skipToNextLine would never advance (loop forever) */
        next(); skipToNextLine(); continue;
      }
      next();
      const typeTok = peek();
      if (!typeTok || (typeTok.type !== 'ident' && typeTok.type !== 'string')) {
        /* R6 §d error 2 — the COLLISION. A one-token FIRST row is the one
         * genuinely ambiguous input (a matrix's lone label cell vs a typed
         * column missing its type); refuse, teach both readings, never guess. */
        if (cols.length === 0) {
          err(nameTok, `table "${id}" column "${String(nameTok.value)}" has no type. This block's first row has no "|", so it is an ERD table (name type). Add the type, or put a "|" in the first row to make it a matrix.`);
        } else {
          err(typeTok ?? nameTok, `column "${String(nameTok.value)}" needs a bare type (e.g. uuid, varchar)`);
        }
        skipToNextLine(); continue;
      }
      next();
      const col = {name: String(nameTok.value), type: String(typeTok.value), pk: false, fk: false, notNull: false, unique: false, ref: undefined as string | undefined, line: nameTok.line};
      // flags until ; or }
      while (!at(';') && !at('}')) {
        const f = peek();
        if (!f) break;
        if (f.type === 'pipe') { pipeError(f); break; }
        if (f.type === 'ident' && f.value === 'pk') { col.pk = true; next(); }
        else if (f.type === 'ident' && f.value === 'fk') { col.fk = true; next(); }
        else if (f.type === 'ident' && f.value === 'notnull') { col.notNull = true; next(); }
        else if (f.type === 'ident' && f.value === 'unique') { col.unique = true; next(); }
        /* UNISURF-S7 — ref:<table id>: the FK's target. A bare `>` is not a
           lexable token (the punctuation set is { } ; : =), so the spec's
           `ref: > target.id` arrow reads as this colon form. */
        else if (f.type === 'ident' && f.value === 'ref' && tokens[p + 1]?.type === ':') {
          next(); // ref
          next(); // ':'
          const v = peek();
          if (!v || (v.type !== 'ident' && v.type !== 'string')) {
            err(v ?? f, 'column ref needs a table id (ref:orders)');
            skipToNextLine(); break;
          }
          next();
          col.ref = String(v.value);
        }
        else {
          err(f, `"${String(f.value)}" is not a column flag — the flags are pk, fk, notnull, unique and ref:<table>`);
          next();
          skipToNextLine();
          break;
        }
      }
      cols.push(col);
      if (at(';')) next();
    }
    /* the never-closed check lives ONCE in parseTableBlock, after either mode */
    return {columns: cols};
  }

  /** Consume a `{ ... }` run without interpreting it (error recovery path). */
  function parseBlockRaw() {
    next(); // '{'
    let depth = 1;
    while (p < tokens.length && depth > 0) {
      const t = next()!;
      if (t.type === '{') depth++;
      if (t.type === '}') depth--;
    }
  }

  /* ---------------- membership blocks -------------------------------------- */

  function parseMembership(idTok: GobiToken, group: string, line: number) {
    const decl = declared.get(group);
    if (!decl) {
      err(idTok, `"${group}" is never declared. Declare the group first: ${group} = group "…"`);
      parseBlockRaw();
      return;
    }
    if (decl.kind !== 'group') {
      err(idTok, `"${group}" is a ${decl.kind}, not a group — only groups take a { members } block`);
      parseBlockRaw();
      return;
    }
    next(); // '{'
    const members: {id: string; line: number; col: number}[] = [];
    while (p < tokens.length && !at('}')) {
      const m = next();
      if (!m) break;
      if (m.type !== 'ident' && m.type !== 'string') {
        err(m, `expected a member id inside the block, got "${String(m.value)}"`);
        continue;
      }
      members.push({id: String(m.value), line: m.line, col: m.col});
    }
    if (!at('}')) {
      err(tokens[Math.min(p, tokens.length - 1)] ?? idTok, `the { block for "${group}" is never closed — add the missing "}"`);
      p = tokens.length;
    } else {
      next();
    }
    const stmt: GobiMembershipStmt = {kind: 'membership', group, members, line, col: idTok.col};
    ast.statements.push(stmt);
    // trailing content on the same line after } is tolerated (nothing legal follows)
  }

  /* ---------------- edges --------------------------------------------------- */

  function parseEdge(fromTok: GobiToken, from: string, line: number) {
    const opTok = next()!; // arrow
    const op = String(opTok.value) as GobiEdgeStmt['op'];
    const toTok = peek();
    if (!toTok || (toTok.type !== 'ident' && toTok.type !== 'string')) {
      err(toTok ?? opTok, `an edge needs a target after ${op}`);
      skipToNextLine(); return;
    }
    next();
    const to = String(toTok.value);
    for (const [id, idt] of [[from, fromTok], [to, toTok]] as const) {
      if (!declared.has(id)) {
        err(idt, ast.kind === 'sequence'
          ? `message names "${id}", which is never declared. Declare the actor first (above this line): ${id} = actor "…"`
          : `edge mentions "${id}", which is never declared. Declare it first: ${id} = service "…"`);
      }
    }
    const edge: GobiEdgeStmt = {
      kind: 'edge', from, to, op, label: null, dash: null,
      flow: null, flowIcon: null, flowCount: null, card: null, cardLeft: null, cardRight: null, techn: null,
      x: 1, line, col: fromTok.col,
    };
    ast.statements.push(edge);

    // tail: STRING? (attr|keyword)* xN?  — all on the SAME line as the edge
    if (at('string') && peek()!.line === line) edge.label = String(next()!.value);
    let done = false;
    while (!done) {
      const t = peek();
      if (!t || t.line !== line) break; // end of the edge's line
      if (t.type === 'ident') {
        const w = String(t.value);
        if (w === 'dashed' || w === 'dotted' || w === 'solid') { edge.dash = w as 'solid' | 'dashed' | 'dotted'; next(); continue; }
        if (w === 'flow' && tokens[p + 1]?.type === ':') {
          next(); next();
          const v = peek();
          if (v && v.type === 'ident' && GOBI_FLOW_KINDS.includes(String(v.value))) { edge.flow = String(next()!.value); }
          else { err(v ?? t, `flow must be one of: ${GOBI_FLOW_KINDS.join(', ')}`); skipToNextLine(); return; }
          continue;
        }
        if (w === 'flowIcon' && tokens[p + 1]?.type === ':') {
          next(); next();
          const v = peek();
          if (v && v.type === 'ident' && GOBI_FLOW_ICONS.includes(String(v.value))) { edge.flowIcon = String(next()!.value); }
          else { err(v ?? t, `flowIcon must be one of: ${GOBI_FLOW_ICONS.join(', ')}`); skipToNextLine(); return; }
          continue;
        }
        if (w === 'flowCount' && tokens[p + 1]?.type === ':') {
          next(); next();
          const v = peek();
          if (v && v.type === 'number') { edge.flowCount = next()!.value as number; }
          else { err(v ?? t, 'flowCount needs a number'); skipToNextLine(); return; }
          continue;
        }
        if (w === 'card' && tokens[p + 1]?.type === ':') {
          next(); next();
          const v = peek();
          // LEFT: 1 | n | 0..1 | 0..n as ident-or-card token
          let left: string | null = null;
          let leftIsCard = false; // F14: a `card` token IS one whole side — its `..` are consumed
          if (v && v.type === 'card') { left = String(v.value); leftIsCard = true; next(); }
          else if (v && v.type === 'ident' && (v.value === '1' || v.value === 'n')) { left = String(v.value); next(); }
          else if (v && v.type === 'number' && v.value === 1) { left = '1'; next(); }
          else if (v && v.type === 'ident' && GOBI_CARD_TOKENS[String(v.value)]) { left = String(v.value); next(); }
          if (!left) { err(v ?? t, 'card needs LEFT..RIGHT where each side is 1, n, 0..1 or 0..n'); skipToNextLine(); return; }
          /* F14 (R6 §1) — the ONE-TOKEN form: `card:0..n` / `card:0..1` name
           * one full composite end; the separator is already consumed inside
           * the token, so there is no `..` to demand. The authored end keeps
           * the compound mark and the far end stays exactly-one. A `..` AFTER
           * the token means the two-side form with a compound LEFT
           * (`card:0..1..n`) — the grammar's own longest-match case. */
          if (leftIsCard && !at('dotdot')) {
            edge.card = `${left}..1`;
            edge.cardLeft = left; edge.cardRight = '1';
            continue;
          }
          if (!at('dotdot')) { err(peek() ?? t, `card needs ".." between the two sides (got ${left}..)`); skipToNextLine(); return; }
          next();
          const r = peek();
          let right: string | null = null;
          if (r && r.type === 'card') { right = String(r.value); next(); }
          else if (r && r.type === 'ident' && (r.value === '1' || r.value === 'n')) { right = String(r.value); next(); }
          else if (r && r.type === 'number' && r.value === 1) { right = '1'; next(); }
          if (!right) { err(r ?? t, 'card needs a right side (1, n, 0..1 or 0..n)'); skipToNextLine(); return; }
          edge.card = `${left}..${right}`;
          edge.cardLeft = left; edge.cardRight = right;
          continue;
        }
        if (w === 'techn' && tokens[p + 1]?.type === ':') {
          next(); next();
          const v = peek();
          if (v && v.type === 'string') { edge.techn = String(next()!.value); continue; }
          err(v ?? t, 'techn needs a quoted string');
          skipToNextLine(); return;
        }
        if (w === 'x') {
          next();
          const v = peek();
          if (v && v.type === 'number') {
            const n = next()!.value as number;
            if (n < 1) { err(v, 'x needs a count of at least 1'); skipToNextLine(); return; }
            edge.x = n;
            continue;
          }
          err(v ?? t, 'x needs a count (e.g. x 3)');
          skipToNextLine(); return;
        }
        // attached xN (the spec's own `x2` form): the lexer cannot split it
        // (idents contain digits), so `x3` arrives as ONE ident here.
        const attached = /^x([0-9]+)$/.exec(w);
        if (attached) {
          const n = parseInt(attached[1]!, 10);
          if (n < 1) { err(t, 'x needs a count of at least 1'); skipToNextLine(); return; }
          edge.x = n;
          next();
          continue;
        }
        // attached xN: ident "x3"? not produced by the lexer (x3 lexes as x, 3
        // only with a space) — treat any other ident as an unknown tail word.
        err(t, `"${w}" is not an edge attribute — the edge tail accepts dashed, dotted, solid, flow:, flowIcon:, flowCount:, card:, techn: and xN`);
        skipToNextLine(); return;
      }
      if (t.type === 'number' && t.value === 1 && (tokens[p - 1]?.value === 'x')) { next(); continue; }
      done = true;
    }
    // a trailing stray token on the line is an error (e.g. `%%`)
    const tailTok = peek();
    if (tailTok && tailTok.line === line) {
      err(tailTok, `"${String(tailTok.value)}" is not an edge attribute — the edge tail accepts dashed, dotted, solid, flow:, flowIcon:, flowCount:, card:, techn: and xN`);
      skipToNextLine();
    }
  }

  /** End-of-line check for statements outside blocks: nothing else may follow. */
  function endOfStatement(line: number) {
    const t = peek();
    if (t && t.line === line) {
      err(t, `"${String(t.value)}" does not belong on this line — one statement per line outside blocks`);
      skipToNextLine();
    }
  }

  if (errors.length) return {ok: false, ast, errors};
  return {ok: true, ast};
}
