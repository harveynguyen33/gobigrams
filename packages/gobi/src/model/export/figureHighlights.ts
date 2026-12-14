/* ROUND AG — the per-theme HIGHLIGHT table, extracted out of figureThemes.ts
 * so the palette file stays inside its size budget (the same move that put
 * noteMarkup and interactiveHover out of exportSvg.ts).
 *
 * ONE source for both sides of the highlight: the app CSS (src/styles.css
 * theme blocks, hand-maintained — checks/round-hover-theme.mjs R1 keeps the
 * two from disagreeing) and the exporter's five per-theme blocks
 * (interactiveHover stamps them into each figure's own <style>). Alphas are
 * the color-mix percentages the app uses, i.e. rgba(fg, alpha) in the
 * emitted filter text.
 *
 * Rationale (owner-approved "tuned"/"dịu" direction, level B): on a dark
 * ground the halo is emissive and must stay controlled (no layer above 65%
 * at the tight radius); on a light ground a glow is the wrong instrument —
 * the lift is small and a soft ink shadow carries the depth; contrast is an
 * accessibility theme and gets a crisp 1-2px rim, not a bloom.
 *
 * figures: FIGURE_HIGHLIGHTS (values) → haloFilter (filter text) → hlVars
 * (the --g-lit/--g-peer/--g-sel triplet stamped next to a palette). */
import {FIGURE_THEMES, type FigureThemeName} from './figureThemes';

export type FigureHighlights = {litB: string; lit: Array<[number, string]>; peerB: string; peer: Array<[number, string]>; sel: string};
export const FIGURE_HIGHLIGHTS: Record<FigureThemeName, FigureHighlights> = {
  dark: {litB: '1.28', lit: [[3, '65%'], [12, '32%'], [24, '12%']], peerB: '1.06', peer: [[2, '45%'], [10, '15%']], sel: '#3b82f6'},
  light: {litB: '1.05', lit: [[2, '7%'], [12, '20%'], [24, '0%']], peerB: '1.02', peer: [[2, '6%'], [10, '14%']], sel: '#2563eb'},
  paper: {litB: '1.05', lit: [[2, '7%'], [12, '20%'], [24, '0%']], peerB: '1.02', peer: [[2, '6%'], [10, '14%']], sel: '#1e3a8a'},
  midnight: {litB: '1.24', lit: [[3, '60%'], [12, '28%'], [24, '10%']], peerB: '1.05', peer: [[2, '40%'], [10, '14%']], sel: '#6c9dff'},
  contrast: {litB: '1.40', lit: [[1, '80%'], [3, '40%'], [24, '0%']], peerB: '1.10', peer: [[1, '60%'], [3, '25%']], sel: '#00ffff'},
};

/* The emitted filter text for one theme+tier: brightness + the visible
 * drop-shadow layers over the theme's own fg (zero-alpha layers emit
 * nothing — the app CSS keeps them as 0% color-mix rows, property-level
 * unchanged). */
const rgbaFg = (theme: FigureThemeName, alpha: string): string => {
  // Expand 3-digit shorthand first: parseInt('fff',16) is 4095, and masking that
  // gives rgba(0,15,255) — a BLUE halo on the contrast theme instead of white.
  const hex = FIGURE_THEMES[theme].fg;
  const full = hex.length === 4 ? '#' + hex[1] + hex[1] + hex[2] + hex[2] + hex[3] + hex[3] : hex;
  const n = parseInt(full.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${parseFloat(alpha) / 100})`;
};
export function haloFilter(theme: FigureThemeName, kind: 'lit' | 'peer'): string {
  const hl = FIGURE_HIGHLIGHTS[theme];
  const layers = (kind === 'lit' ? hl.lit : hl.peer)
    .filter(([, a]) => parseFloat(a) > 0)
    .map(([r, a]) => `drop-shadow(0 0 ${r}px ${rgbaFg(theme, a)})`).join(' ');
  return `brightness(${kind === 'lit' ? hl.litB : hl.peerB})${layers ? ' ' + layers : ''}`;
}

/* The per-theme halo vocabulary as vars. These ride the SAME blocks as the
 * palette (default dark in the figure, the other four in the site CSS):
 * stamping five anchor-scoped copies into every figure cost ~9 KB over the
 * six boards and A25 refused it. Every consumer of a palette therefore gets
 * the matching halo — attribute block, page inheritance block, chip rule
 * alike — so a figure can never show a light palette with a dark halo. */
export const hlVars = (t: FigureThemeName): string =>
  `--g-lit:${haloFilter(t, 'lit')};--g-peer:${haloFilter(t, 'peer')};--g-sel:${FIGURE_HIGHLIGHTS[t].sel}`;
