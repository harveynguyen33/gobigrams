/* ROUND AF — the exported figure's THEME SYSTEM, generated from ONE table.
 * The five hex values are the approved prototype's MEASURED values
 * (scratch/gobi-demo/theme-prototype.html, live-checked on all five
 * themes) — they are locked; nothing here re-tunes them.
 *
 * The prototype's mechanism, now the shipped contract:
 *   - the DARK values live in a zero-specificity default block
 *     (`:where(svg[data-gobi])`) inside EACH figure's own <style>, together
 *     with the role rules (`.g-canvas`/`.g-fg`/`.g-muted`/`.g-halo`/
 *     `.g-edge`) and the print override — a figure opened STANDALONE is
 *     correct dark without any site CSS;
 *   - the five `svg[data-gobi][data-theme="…"]` blocks and the four
 *     page-inheritance blocks carry NO anchor and NO per-figure byte, so
 *     they are generated ONCE into the blog's gobi-theme.css
 *     (figureThemeSiteCss + figureChipCss, consumed by
 *     lib/gobi-compiler.build.mjs) instead of being stamped into every
 *     figure — that hoist is what A25's byte budget requires;
 *   - the interactive layer drops the root `data-theme` attribute, so the
 *     theme a figure shows is decided by the page (inheritance) or by the
 *     zero-JS chip (radio :checked), never by the file itself;
 *   - static figures keep `data-theme`, so the same site blocks theme
 *     them by attribute.
 *
 * Byte compaction (A24): the two halo stacks are defined ONCE per figure
 * as `--g-lit`/`--g-peer` in the default block; every per-node hover rule
 * references the vars instead of repeating ~230 B of filter text per node.
 * The vars live in <style> text only — no `var(…)` ever reaches a shape
 * attribute, so the file still opens in Figma/Illustrator. */
import {FIGURE_HIGHLIGHTS, haloFilter, hlVars} from './figureHighlights';
export {FIGURE_HIGHLIGHTS, haloFilter, hlVars} from './figureHighlights';
export type {FigureHighlights} from './figureHighlights';


export const FIGURE_THEME_ORDER = ['dark', 'light', 'paper', 'midnight', 'contrast'] as const;
export type FigureThemeName = typeof FIGURE_THEME_ORDER[number];
export type FigureTheme = {bg: string; fg: string; muted: string; edge: string; border: string};

/* LOCKED (measured + approved on the prototype; do not re-tune). */
export const FIGURE_THEMES: Record<FigureThemeName, FigureTheme> = {
  dark: {bg: '#0b0b0d', fg: '#e8e8ea', muted: '#8a8a92', edge: '#94a3b8', border: '#26272c'},
  light: {bg: '#f7f7f8', fg: '#18181b', muted: '#52525b', edge: '#7c8797', border: '#e4e4e7'},
  paper: {bg: '#f6f1e7', fg: '#2b2620', muted: '#6b6152', edge: '#8c8471', border: '#e2d8c6'},
  midnight: {bg: '#0a0f1e', fg: '#dbe4ff', muted: '#8fa0c8', edge: '#6f83ad', border: '#1e2a45'},
  contrast: {bg: '#000', fg: '#fff', muted: '#c8c8c8', edge: '#a8a8a8', border: '#808080'},
};

const themeVars = (t: FigureTheme): string =>
  `--g-bg:${t.bg};--g-fg:${t.fg};--g-muted:${t.muted};--g-edge:${t.edge};--g-border:${t.border}`;
const themeInk = (t: FigureTheme): string =>
  `--g-bg:${t.bg};--g-fg:${t.fg};--g-muted:${t.muted};--g-edge:${t.edge}`;
/* The per-figure inline theme section: the dark default palette (the halo
 * vars moved OUT in ROUND AG — they are per-theme now, stamped by
 * interactiveHover as five `svg[data-gobi][data-theme=…]` blocks), the
 * five role rules, and the print override. Anchor-independent on purpose:
 * identical bytes in every figure, and the rules lose every specificity
 * fight they are meant to lose (the site's chip rules and the inheritance
 * blocks out-rank the zero-specificity default). */
export function figureThemeCss(): string {
  return ':where(svg[data-gobi]){' + themeVars(FIGURE_THEMES.dark) + ';' + hlVars('dark')
    + '}'
    + 'svg[data-gobi] .g-canvas{fill:var(--g-bg)}'
    + 'svg[data-gobi] .g-fg{fill:var(--g-fg)}'
    + 'svg[data-gobi] .g-muted{fill:var(--g-muted)}'
    + 'svg[data-gobi] .g-halo{stroke:var(--g-bg)}'
    + 'svg[data-gobi] .g-edge{stroke:var(--g-edge)}'
    + '@media print{svg[data-gobi]:not([data-theme]){--g-bg:#ffffff;--g-fg:#111111;--g-muted:#555555;--g-edge:#666666}}';
}

/* ROUND AF — stamp the role classes the role rules hang on. Text rows get
 * `g-fg`/`g-muted` from their exact paint literal plus `g-halo` when they
 * carry the bg-coloured halo stroke; edge paths carry `g-edge` from the
 * edge literal. Exact matches only: per-node accent fills stay literals so
 * every node keeps its own colour. No-op on anything unrecognised. */
export function stampFigureRoles(content: string): string {
  return content
    .replace(/<text\b[^>]*>/g, (el) => {
      const ink = el.includes('fill="#e8e8ea"') ? 'g-fg' : el.includes('fill="#8a8a92"') ? 'g-muted' : '';
      const halo = el.includes('stroke="#0b0b0d"') ? ' g-halo' : '';
      const cls = ink + halo;
      return cls ? el.replace('<text', `<text class="${cls}"`) : el;
    })
    .replace(/<(path|polyline)\b[^>]*stroke="#94a3b8"[^>]*>/g, (el, tag) =>
      el.replace(`<${tag}`, `<${tag} class="g-edge"`));
}

/* The site-level blocks, generated ONCE into the blog's gobi-theme.css.
 * The five attribute-keyed theme blocks (static figures theme by
 * `data-theme`; interactive figures never match — the attr is dropped) and
 * the four page-inheritance blocks (`:where()` keeps them at (0,2,0) so a
 * chip rule (0,2,1+) always out-ranks them). Dark needs no inheritance
 * block: it is the default the figure already carries. */
export function figureThemeSiteCss(): string {
  return FIGURE_THEME_ORDER.map((name) =>
    `svg[data-gobi][data-theme="${name}"]{${themeVars(FIGURE_THEMES[name])};${hlVars(name)}}`).join('')
    + FIGURE_THEME_ORDER.filter((n) => n !== 'dark').map((name) =>
    `[data-theme="${name}"] :where(svg[data-gobi]):not([data-theme]){${themeInk(FIGURE_THEMES[name])};${hlVars(name)}}`).join('');
}

/* The zero-JS chip + the card border (blog contract: a `.gobi-fig` wrapper
 * holds the svg AND the `.gobi-theme` radiogroup; each label carries
 * data-chip="<theme>" and a swatch <span>). The chip rules use `:has()` on
 * the wrapper so the radios can live in their own sub-div, and they are
 * specific enough to beat the inline default and the inheritance blocks
 * without any !important. Emitted LAST in gobi-theme.css. */
export function figureChipCss(): string {
  return '.gobi-fig{border:1px solid var(--g-border,#26272c);border-radius:12px;overflow:hidden}'
    + '.gobi-theme input{position:absolute;opacity:0;width:1px;height:1px}'
    + '.gobi-theme input:focus-visible+span{outline:2px solid var(--sel,#6366f1);outline-offset:2px}'
    + '.gobi-theme label{display:inline-flex;align-items:center;gap:8px;padding:6px 10px;border:1px solid var(--border,#26272c);border-radius:8px;font-size:12px;cursor:pointer}'
    + '.gobi-theme span{width:14px;height:14px;border-radius:4px;display:inline-block}'
    + FIGURE_THEME_ORDER.map((name) => {
      const t = FIGURE_THEMES[name];
      return `.gobi-theme label[data-chip="${name}"] span{background:${t.bg};border:1px solid ${t.border}}`
        + `.gobi-fig:has(input[data-gt="${name}"]:checked) svg[data-gobi]{${themeVars(t)};${hlVars(name)}}`;
    }).join('');
}
