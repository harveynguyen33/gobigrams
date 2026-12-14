/* HARD-CAP EXTRACTION (P2, t_31ef825c) — the ERD/matrix TABLE markup and its
 * text line, moved VERBATIM out of exportSvg.ts (the hard-capped file; the
 * ROUND-AH rootFrame.ts precedent). esc/escAttr/textLine moved with it —
 * tableMarkup's default row IS textLine, and duplicating the escape pair
 * would be the drift this repo forbids. exportSvg imports all four; the
 * corpus pins byte-identity, so a move changes nothing painted.
 *
 * ERD table: header band + colour strip + one row per visible column.
 *  ROUND-AR-DEFECT-1 — `t` (when the measurer found the table's DOM) carries
 *  the `.tnode-cname` row font in `rows.tcol`, so each column line is painted
 *  in the measured family/size/weight instead of the legacy sans defaults.
 *  ROUND C — `emitRow` (when the caller passes it) replaces the direct
 *  textLine calls so outline mode covers the table rows; default keeps
 *  the plain <text> behaviour byte-identical.
 *  P2 (R6 §d) — the MATRIX reading (d.matrix) paints in the same rhythm. */
import type {ExportNode, TextRect} from './exportSvg';
import {matrixRelRowY, tableRowCentreY} from '../tableWidth';

/* ------------------------------------------------------------------ utils */

export const esc = (s: unknown): string =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const escAttr = (s: unknown): string =>
  esc(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;');


/** One `<text>` line with explicit paint attributes (crisp + selectable —
 *  the whole point of replacing the HTML clone). AR-11 — `family` is the
 *  row's MEASURED family (never a constant); the root svg's inherited
 *  font-family covers rows emitted without one. */
export function textLine(
  x: number, y: number, content: string,
  o: {size: number; weight: number; fill: string; anchor?: string; spacing?: string; opacity?: string; family?: string; halo?: string},
): string {
  const a = [
    `x="${x}"`, `y="${y}"`,
    `font-size="${o.size}"`, `font-weight="${o.weight}"`,
    /* GOBI-TEXT3 — the halo: `paint-order="stroke"` paints the stroke FIRST and
       the fill over it, so a 2px stroke reads as a 1px ring outside every glyph
       — the SVG stand-in for `.edge-label.lb-none`'s `text-shadow` in --bg. */
    `fill="${escAttr(o.fill)}"`,
    o.halo ? `stroke="${escAttr(o.halo)}" stroke-width="2" stroke-linejoin="round" paint-order="stroke"` : '',
    o.family ? `font-family="${escAttr(o.family)}"` : '',
    o.anchor && o.anchor !== 'start' ? `text-anchor="${o.anchor}"` : '',
    o.spacing ? `letter-spacing="${o.spacing}"` : '',
    o.opacity ? `opacity="${o.opacity}"` : '',
  ].filter(Boolean).join(' ');
  return `<text ${a}>${esc(content)}</text>`;
}

/** ERD table: header band + colour strip + one row per visible column.
 *  ROUND-AR-DEFECT-1 — `t` (when the measurer found the table's DOM) carries
 *  the `.tnode-cname` row font in `rows.tcol`, so each column line is painted
 *  in the measured family/size/weight instead of the legacy sans defaults.
 *  ROUND C — `emitRow` (when the caller passes it) replaces the direct
 *  textLine calls so outline mode covers the table rows; default keeps
 *  the plain <text> behaviour byte-identical. */
export function tableMarkup(n: ExportNode, s: {w: number; h: number}, accent: string, fg: string, dim: string,
  t?: TextRect | null,
  emitRow?: (x: number, y: number, content: string, o: {size: number; weight: number; fill: string; family?: string; anchor?: string; spacingNum?: number}) => string): string {
  const row = emitRow ?? ((x, y, content, o) => textLine(x, y, content, {
    size: o.size, weight: o.weight, fill: o.fill, family: o.family, anchor: o.anchor,
    spacing: o.spacingNum !== undefined ? String(o.spacingNum) : undefined,
  }));
  const d = (n.data ?? {}) as Record<string, unknown>;
  const cols: Array<Record<string, unknown> | string> = Array.isArray(d.columns) ? d.columns : [];
  const headerH = 24;
  const colFont = t?.rows?.tcol;
  const parts: string[] = [
    `<rect x="1" y="1" width="${s.w - 2}" height="${s.h - 2}" rx="6" fill="none" stroke="${escAttr(accent)}" stroke-width="1.5"/>`,
    `<rect x="1" y="1" width="${s.w - 2}" height="${headerH}" rx="6" fill="${escAttr(accent)}" fill-opacity="0.16"/>`,
    `<rect x="1" y="${headerH}" width="4" height="${Math.max(s.h - headerH - 2, 0)}" fill="${escAttr(accent)}"/>`,
    row(12, 17, String(d.name ?? d.title ?? n.id), {size: 12, weight: 650, fill: fg, family: t?.family}),
  ];
  /* P2 (R6 §d) — the MATRIX reading: the title band above, then the header
   * row + one row per value row in the SAME band/row rhythm the ERD rows use.
   * Track widths are PROPORTIONS from the injected measurer (the metrics
   * table's own widths — no estimated string reaches the file), scaled to
   * fill the box; column 1 is the label (left, dim), columns 2..n are centred
   * values; the header row paints fg at 650; a band row spans full width. */
  const mx = d.matrix as {header?: unknown[]; rows?: {cells?: unknown[]; band?: boolean}[]} | undefined;
  if (mx && Array.isArray(mx.header) && mx.header.length > 0) {
    const q2 = (v: number) => Math.round(v * 100) / 100; /* the 0.01px print grid */
    const mSize = colFont?.size ?? 10.5;
    const mWeight = colFont?.weight ?? 450;
    const mFamily = colFont?.family;
    const colCount = mx.header.length;
    /* the track proportions the SCENE measured (exportScene's matrix branch,
     * the injected measurer); absent = equal thirds of the count */
    const props = (n as {matrixTracks?: number[]}).matrixTracks;
    const track = Array.isArray(props) && props.length === colCount
      ? props.map((p) => p * (s.w - 32))
      : Array<number>(colCount).fill((s.w - 32) / colCount);
    const cx = (i: number) => 16 + track.slice(0, i).reduce((a, b) => a + b, 0);
    /* P2-REPAIR R2 (t_b4d49c8d): paint rows at the pitch the MODEL uses —
     * matrixRelRowY, the SAME arg-less call exportScene's relRowYFor hands
     * the edge router — not a squeezed min(18,…) pitch under a 24px header.
     * One rhythm for the measurer, the DOM grid, the anchor resolver and
     * this file: the exported text line sits ON the row an edge anchors to
     * (D5's ±0.5px holds against the painted rows, not just the geometry).
     * Header row centre = data row 0's centre minus one pitch — the DOM grid
     * paints the header as a same-height row directly above row 0. */
    const rel = matrixRelRowY(mx as {rows?: unknown[]}) ?? [];
    const rowYAt = (i: number) => rel[i] ?? 50 + 28 * i;
    const hdrY = rowYAt(0) - 28;
    mx.header.forEach((h, i) => {
      parts.push(row(i === 0 ? cx(0) : q2(cx(i) + track[i]! / 2), hdrY, String(h ?? ''),
        {size: mSize, weight: 650, fill: fg, family: mFamily, anchor: i === 0 ? undefined : 'middle'}));
    });
    (mx.rows ?? []).forEach((r, ri) => {
      const y = rowYAt(ri);
      const band = r.band === true;
      const cells = band ? [Array.isArray(r.cells) ? r.cells[0] : ''] : (Array.isArray(r.cells) ? r.cells : []);
      cells.forEach((c, i) => {
        const labelSide = band || i === 0;
        parts.push(row(labelSide ? cx(0) : q2(cx(i) + track[i]! / 2), y, String(c ?? ''),
          {size: mSize, weight: mWeight, fill: labelSide ? dim : fg, family: mFamily, anchor: labelSide ? undefined : 'middle'}));
      });
    });
    return parts.join('');
  }
  /* P7 (t_ae65174a, deferred P2 item) — ERD rows paint at the MODEL pitch:
   * tableRowCentreY, the SAME arg-less call tableNaturalHeight, the DOM grid
   * and the edge-anchor resolver use — not the legacy squeezed
   * min(18,(s.h-…)/n) pitch under the 24px band (the ~9px row-0 drift since
   * b38c1ac; matrix precedent P2-REPAIR R2). One rhythm: canvas == export ==
   * model. The band keeps its 24px look; row 0's centre clears it. */
  cols.forEach((c, i) => {
    const name = typeof c === 'string' ? c : String(c?.name ?? c?.label ?? '');
    if (!name) return;
    const y = tableRowCentreY(i);
    if (typeof c !== 'string' && (c.pk || c.isPrimary || c.primaryKey)) {
      parts.push(`<circle cx="8" cy="${y - 4}" r="2.4" fill="${escAttr(accent)}"/>`);
    }
    parts.push(row(16, y, name, {
      size: colFont?.size ?? 10.5, weight: colFont?.weight ?? 450, fill: dim,
      family: colFont?.family,
    }));
  });
  return parts.join('');
}
