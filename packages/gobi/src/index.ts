/* ROUND GOBI-1 — the .gobi compiler's public entry. The ONE door all four
 * consumers import (app import box, share-link encoder, MDX build, headless
 * render). Re-exports the stages for the harnesses.
 *
 * CORE-STEP2 — this entry is the CORE's surface: compileGobi returns the
 * neutral GobiDocument. The canvas adapter (src/gobi/adapterCanvas.ts,
 * toBoardDoc) is deliberately NOT re-exported here — a consumer that wants
 * a React-Flow board imports the adapter itself, so the compiler-only
 * bundle (scripts/gobi-core-size.mjs) never drags the palette factories.
 *
 * CORE-STEP4A — this file moved into packages/gobi (the workspace package
 * @techgoblin/gobi-core); the app imports it as '@techgoblin/gobi-core'. The app-side
 * adapter stays at src/gobi/adapterCanvas.ts. */

export {compileGobi, type GobiCompileResult} from './gobiCompiler';
export {lexGobi} from './gobiLexer';
export {parseGobi} from './gobiParser';
export {validateGobi} from './gobiValidator';
export {GOBI_KIND_GEOMETRY, GOBI_KINDS} from './registry';
/* ROUND GOBI-TEXT (§2.9) — the language's text-alignment vocabulary, derived
 * from the app's own text model (src/textStyle.ts). */
export {
  GOBI_ALIGN_VALUES, GOBI_VALIGN_VALUES, GOBI_ALIGN_DEFAULT, gobiTextStyle,
} from './gobiText';
/* CORE-STEP4A — the attributed path generators and the doc vocabulary tokens
 * the app's own modules (edgeRoute, the canvas adapter) consume through the
 * package name; they were internal siblings when the core lived in src/gobi. */
export {getBezierPath, getSmoothStepPath, getStraightPath, Position} from './paths';
export {GOBI_CARD_TOKENS, GOBI_KIND_ITEM} from './gobiTypes';
/* P3 (t_8bcd8886) — the shape-directive vocabulary: the attr keys (rank),
 * the wrap modes and the board-header keys. P4's `gobi_vocabulary` reads
 * these tables; nothing may accept a key outside them. */
export {GOBI_ATTR_KEYS, GOBI_LAYOUT_KEYS, GOBI_HEADER_KEYS} from './gobiTypes';
/* The icon-name vocabulary as PLAIN DATA — the app's lucideIcons registry and
 * the validator both read this ONE list (CORE-STEP1's decoupling). */
export {ICON_NAMES} from './iconNames';
/* P4 (t_3e6854d0) — gobi_vocabulary: the language as ONE machine projection of
 * the registries above; the MCP tool, `gobi vocab --json` and the diagnostics'
 * legal-attr sets all read this ONE function. */
export {gobiVocabulary, type GobiVocabulary, type GobiVocabKind} from './vocab';
export type {
  GobiAst, GobiError, GobiToken, GobiTokenType, GobiNodeKind, GobiNodeStmt,
  GobiEdgeStmt, GobiGroupStmt, GobiMembershipStmt, GobiStatement, GobiAttrs,
  GobiColumn, GobiParseResult,
  /* CORE-STEP2 — the neutral document types. */
  GobiDocument, GobiDocNode, GobiDocEdge, GobiDocColumn,
} from './gobiTypes';

/* CORE-STEP3/4A — the renderer + the node-side measurement/theme helpers are
 * part of the package's public surface: a consumer with no browser renders
 * through renderGobiDocument + tableMeasurer + tokensFromCss and gets the
 * byte-identical SVG the app exports (the corpus pins the parity).
 * CORE-API-GAP (t_b7bb0ff1) — the node path is COMPLETE from the entry:
 * EXPORT_TOKENS (the inlined vocabulary), THEME_CSS (the sheet those values
 * come from) and DEFAULT_METRICS (the committed table) ship here, so no
 * consumer reads a file path out of node_modules. GOBI_CARD_TOKENS above is a
 * DIFFERENT vocabulary — ERD cardinality ('1', 'n', …), not theme tokens. */
export {renderGobiDocument, type RenderGobiOptions} from './renderSvg';
export {renderGobiSvg} from './renderGobiSvg';
export {tableMeasurer, metricKey, metricKeyParts, type GobiMeasureText, type GobiMetrics} from './tableMeasure';
/* P4 severity policy — the metrics line is a NOTE; --strict-metrics promotes it. */
export {metricsCoverageNote} from './tableMeasure';
/* ROUND AF — the exported figure's theme system (FIGURE_THEMES + the
 * per-figure inline section + the site-level blocks the blog build
 * generates gobi-theme.css from). No hex is hand-copied anywhere. */
export {FIGURE_THEMES, FIGURE_THEME_ORDER, FIGURE_HIGHLIGHTS, haloFilter, figureThemeCss, figureThemeSiteCss, figureChipCss, stampFigureRoles, type FigureTheme, type FigureThemeName, type FigureHighlights} from './model/export/figureThemes';
export {themeBlocks, tokensFromCss} from './themeCss';
export {EXPORT_TOKENS} from './model/theme';
/* UNISURF-S1 — the inverse door: BoardDoc → `.gobi` text (the code pane's
 * projection). Sits beside toBoardDoc; the compiler-only bundle stays clean
 * because this module imports no React/Flow runtime — only the registries. */
/* P7 (t_ae65174a) — lossLines: the pane and the MCP board_to_text tool render
 * the disclosure FROM these strings, never re-spelled (ONE derivation). */
export {boardDocToGobi, emittableNodeIds, lossLines, type BoardDocToGobiResult, type GobiLossReport, type GobiLossOverride} from './model/adapterText';
/* UNISURF-S2 — the merge door: fold a compiled text edit back into the live
 * BoardDoc, preserving what the grammar cannot express. */
export {applyGobiDoc} from './model/mergeGobi';
export {THEME_CSS} from './themeSheet';
export {DEFAULT_METRICS} from './defaults';
export {describeGobiDocument, type GobiDescribe, type GobiDescribeNode, type GobiDescribeEdge, type GobiDescribeGroup} from './describeGobi';
