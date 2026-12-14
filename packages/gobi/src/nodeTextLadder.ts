/* ROUND-AB item 1 — THE NODE TEXT LADDER.
 *
 * The headless renderer used to paint every text row of a gobi node with ONE
 * fixed spec (14.5px / weight 650, monospace rows included), while the app's
 * own CSS paints a proper ladder: a mono KICKER above the title, the SANS
 * title, a mono SUB line and a mono METRIC value. The published article SVG
 * therefore looked flat and slightly wrong next to the app it mirrors.
 *
 * This table is the single source of truth: headlessText() consumes it per
 * row (renderSvg.ts) instead of one rowFont() for all rows. The DOM export
 * path is untouched — its rows already carry the canvas's computed styles
 * (and only consume the new `fill` override when a measurer supplies one).
 * Geometry (x/y/w/h, row counts, baseline tops) is NOT this table's business
 * and must not move because of it.
 *
 * The numbers mirror src/styles.css (asserted by checks/round-text-ladder.mjs;
 * the real ladder is --fs-sm:11 --fs-md:12 --fs-lg:13 --fs-xl:14 --fs-2xl:16):
 *   .node-kicker  font-family: var(--mono); font-size: var(--fs-sm, 11px);
 *                 font-weight: 400; letter-spacing: 0.11em; text-transform: uppercase
 *   .node-title   font-family: var(--sans); font-size: var(--fs-xl, 14px);
 *                 font-weight: 650; letter-spacing: -0.01em
 *   .node-sub     font-family: var(--mono); font-size: var(--fs-md, 12px);
 *                 font-weight: 400
 *   .node-metric  font-family: var(--mono); font-size: var(--fs-2xl, 16px);
 *                 font-weight: 700; letter-spacing: -0.02em
 */
import type { RowFont } from './model/export/exportSvg';

export type LadderRow = {
  /** Which family stack paints the row ('--mono' | '--sans'). */
  family: 'mono' | 'sans';
  size: number;
  weight: number;
  /** Letter-spacing in px; 0 = normal (the emitter omits the attribute). */
  spacing: number;
  /** Which theme token paints the row (resolved to its literal value). */
  fill: '--dim' | '--fg' | '--accent';
};

export type LadderSlot = 'kicker' | 'title' | 'sub' | 'metric';

export const NODE_TEXT_LADDER: Record<LadderSlot, LadderRow> = {
  kicker: { family: 'mono', size: 11, weight: 400, spacing: 1.21, fill: '--dim' },
  title: { family: 'sans', size: 14, weight: 650, spacing: -0.14, fill: '--fg' },
  sub: { family: 'mono', size: 12, weight: 400, spacing: 0, fill: '--dim' },
  metric: { family: 'mono', size: 16, weight: 700, spacing: -0.32, fill: '--accent' },
};

/** Project a ladder row onto the row font the emitter consumes. The family
 *  and the fill are resolved THROUGH the tokens the caller already trusts —
 *  the table carries token NAMES, never literal colours or family stacks. */
export function ladderRowFont(row: LadderRow, tokens: Record<string, string>): RowFont {
  return {
    family: tokens[row.family === 'mono' ? '--mono' : '--sans'] || '',
    size: row.size,
    weight: row.weight,
    spacing: row.spacing,
    fill: tokens[row.fill] || '',
  };
}
