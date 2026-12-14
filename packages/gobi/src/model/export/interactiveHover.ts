/* ROUND AE — the interactive hover contract, extracted from exportSvg.ts
 * (the hard-capped file; this module carries the growth instead, the same
 * move SHAPE-FIDELITY made with noteMarkup.ts). Pure text: no script, no
 * foreignObject, no external css — the .gobi stays one static document.
 *
 * ROUND-AB item 3, ROUND-AD scoping, ROUND AE three-tier hover, ROUND AF
 * themes + --g-lit/--g-peer compaction — THE INTERACTIVE STYLE BLOCK. A
 * <style> inside an INLINE SVG is a document-global stylesheet, so EVERY
 * selector is prefixed with svg[data-gobi="<anchor>"] (the anchor is
 * stamped on the file's root by emitSvg) — N figures on one page can no
 * longer override each other.
 *
 * ROUND AF: the block now OPENS with figureThemeCss() (the dark default
 * vars + role rules + print, from figureThemes.ts/FIGURE_THEMES) and the
 * per-node rules reference `var(--g-lit)` / `var(--g-peer)` instead of
 * repeating ~230 B of filter text per node — the filter text exists ONCE
 * per figure, in the default block (A24). The three AE-era light-mode
 * literal overrides are GONE (replaced by the theme system: the page's
 * data-theme inheritance or the chip decides the palette through the
 * --g-* vars).
 *
 * The hover contract mirrors the real app's THREE tiers exactly
 * (styles.css --hl-r1..r3 / choreography.ts paintHighlight):
 *   LIT  — the hovered node: var(--g-lit) = brightness(1.5) + the three
 *          --hl-r* halos (3px/.95, 12px/.85, 24px/.7) in the app's fg
 *          literal #e8e8ea, NOT the old accent-cyan glow (ROUND-AB rule 6,
 *          deleted here);
 *   PEER — nodes at the other end of an incident edge: var(--g-peer) =
 *          brightness(1.12) + two halos (4px/.95, 16px/.85). The peer set
 *          is computed at COMPILE TIME from the scene's own edge topology
 *          (arPeerMap) and stamped on every node/group <g> as
 *          data-ar-peer="<id> <id> …" (sorted, symmetric, omitted when the
 *          node has no edges);
 *   REST — no node dim at all (the old global .22 rule and the per-node
 *          dim pair are GONE — A18), while non-incident edges dim to the
 *          app's .18 (was .1).
 * The LIT/PEER rules are emitted PER NODE so a hover on one figure never
 * lights another figure's node. The transition carries `filter` so the halo
 * fades in like the app's short transition. @keyframes names carry the
 * anchor so two figures cannot share them. Ids outside [A-Za-z0-9_-] get no
 * rule and no data-ar-peer (no safe escaping inside <style> text) — the file
 * stays valid and only that node's nicety is dropped. Colours are LITERALS
 * on attributes (no var(--…) reaches a shape attribute), so the file still
 * opens in Figma/Illustrator; the vars live in <style> text only. */
import type {Scene} from './exportScene';
import {figureThemeCss} from './figureThemes';

export const INTERACTIVE_ID_OK = /^[A-Za-z0-9_-]+$/;

/* ROUND AE — the compile-time neighbour map: for every scene edge BOTH
 * directions are recorded (peers are symmetric), restricted to ids that
 * INTERACTIVE_ID_OK accepts, joined sorted + space separated for the
 * ~= selector. Returns id -> "app blog mcp obs src" style strings. */
export function arPeerMap(scene: Scene): Map<string, string> {
  const m = new Map<string, Set<string>>();
  for (const e of scene.edges) {
    if (!e.source || !e.target) continue;
    if (!INTERACTIVE_ID_OK.test(e.source) || !INTERACTIVE_ID_OK.test(e.target)) continue;
    if (!m.has(e.source)) m.set(e.source, new Set());
    if (!m.has(e.target)) m.set(e.target, new Set());
    m.get(e.source)!.add(e.target);
    m.get(e.target)!.add(e.source);
  }
  return new Map([...m].map(([id, set]) => [id, [...set].sort().join(' ')]));
}

/* The three halo stacks now live in figureThemes.ts (A24: the text exists
 * ONCE per figure, inside the default block's --g-lit/--g-peer). */

export function interactiveStyleBlock(scene: Scene, anchor: string): string {
  const root = `svg[data-gobi="${anchor}"]`;
  const peers = arPeerMap(scene);
  const perNode = scene.nodes
    .map((n) => n.id)
    .filter((id) => INTERACTIVE_ID_OK.test(id))
    .map((id) =>
      /* LIT — one rule per node so a hover never lights another figure's node */
      `${root}:has(g[data-ar-node="${id}"]:hover) g[data-ar-node="${id}"]{filter:var(--g-lit)}`
      /* PEER — the compile-time topology: the other end of an incident edge
         gets the quieter halo; :not() keeps the hovered node itself on LIT */
      + (peers.has(id)
        ? `${root}:has(g[data-ar-node="${id}"]:hover) g[data-ar-peer~="${id}"]:not([data-ar-node="${id}"]){filter:var(--g-peer)}`
        : '')
      /* the hovered node's incident edges stay full-strength + dash animation */
      + `${root}:has(g[data-ar-node="${id}"]:hover) [data-ar-edge~="${id}"]{stroke-dasharray:5 5;animation:gobi-dash-${anchor} .5s linear infinite;filter:drop-shadow(0 0 8px var(--g-sel))}`
      /* non-incident edges dim to the app's .18 */
      + `${root}:has(g[data-ar-node="${id}"]:hover) [data-ar-edge]:not([data-ar-edge~="${id}"]){opacity:.18}`)
    .join('');
  return '<style>'
    /* ROUND AF — the theme section first: dark default (--g-* palette
       vars; the halo vars moved out in ROUND AG), role rules, print override */
    + figureThemeCss()
    /* ROUND AG — the halo vocabulary is NOT stamped per theme here. It rides
       the palette in figureThemes.ts (hlVars): dark in the default block
       above, the other four in the site CSS blocks and chip rules. Five
       anchor-scoped copies per figure cost ~1.5 KB x 6 boards and A25
       refused it; keeping halo and palette in the SAME block also makes
       "light palette + dark halo" unrepresentable, which is the bug that
       started this round. */
    /* ROUND AG — the plate rule: fills the invisible back-rects emitted
       by plateRect.ts with the theme's own bg so the halo filter lights
       solid pixels (the static render has no rule and no plates). */
    + 'svg[data-gobi] .g-plate{fill:var(--g-bg)}'
    /* the halo is a filter now: transition it too (app: short ease) */
    + root + ' g[data-ar-node]{transition:opacity .18s ease, filter .18s ease}'
    + perNode
    /* anchor-specific name: two figures never share keyframes */
    + `@keyframes gobi-dash-${anchor}{to{stroke-dashoffset:-24}}`
    /* reduced-motion kills the opacity+filter transition and the dash
       animation. !important is required: the per-node incident rule carries
       :has() and therefore out-ranks this block (specificity 4 vs 3), so
       without it the dash animation keeps running under
       prefers-reduced-motion. transition:none covers BOTH properties. */
    + `@media (prefers-reduced-motion:reduce){${root} g[data-ar-node]{transition:none!important}${root} [data-ar-edge]{animation:none!important}}`
    + '</style>';
}
