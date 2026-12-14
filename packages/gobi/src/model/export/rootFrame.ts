/* feature-map home: packages/gobi/src/model/export/rootFrame.ts */
/* ROUND AH (t_6907d6ea) — the emitted file's root background rect, EXTRACTED
 * from exportSvg.ts (the house remedy for a hard-capped emitter) so the
 * transparent-export option has a home that does not grow that file.
 *
 * Contract:
 *  - background 'none' → '' — the rect is OMITTED (transparent export). The
 *    PNG path must then also skip its bg pre-fill so corner alpha stays 0
 *    (checks/round-export-copy.mjs C2), and the SVG itself paints nothing
 *    behind the content (C1 asserts the omission is the ONLY byte change).
 *  - anything else (or absent) → EXACTLY the bytes exportSvg.ts emitted
 *    before this round; the corpus pins them (round-gobi-render.mjs, and C3
 *    of the same harness spawns that run).
 *
 * `bg` arrives ALREADY-escaped: escAttr stays module-private to the emitter,
 * so the caller passes escAttr(scene.bg) and this module stays a pure
 * string function of its arguments.
 */
export function bgRectMarkup(
  background: 'none' | undefined,
  interactive: boolean | undefined,
  w: number,
  h: number,
  bg: string,
): string {
  if (background === 'none') return '';
  return `<rect width="${w}" height="${h}" fill="${bg}"` + (interactive ? ` class="g-canvas"` : '') + `/>`;
}
