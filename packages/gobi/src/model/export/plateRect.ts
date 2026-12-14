/* ROUND AG — the hover-plate: an invisible back-rect emitted before every
 * node body rect in the INTERACTIVE render so the CSS halo filter has a
 * solid pixel field to light (the bodies themselves are semi-transparent
 * fills; a brightness()/drop-shadow() filter on translucent pixels ghosts).
 * The plate is DERIVED from the markup's own first rect (a generic shape's
 * frame, the note's body, the table's title back-plate) so its geometry
 * can never drift from the body it feeds. The .g-plate rule fills it with
 * var(--g-bg) in the interactive style block only — the static render
 * carries no rule, so the fill="none" rect stays inert and the static
 * bytes are unchanged. Returns '' unchanged when the markup has no rect
 * (labels, path-first bodies like decision diamonds) — the brief scopes
 * the plate to RECT bodies. */
const attr = (el: string, name: string): string => (el.match(new RegExp(`${name}="([^"]*)"`)) || [])[1] ?? '';

export function plateRectOf(svg: string): string {
  const r = svg.match(/<rect [^>]*>/);
  if (!r) return '';
  const w = attr(r[0], 'width');
  const h = attr(r[0], 'height');
  if (!w || !h) return '';
  const x = attr(r[0], 'x') || '0';
  const y = attr(r[0], 'y') || '0';
  const rx = attr(r[0], 'rx');
  return `<rect class="g-plate" x="${x}" y="${y}" width="${w}" height="${h}"${rx ? ` rx="${rx}"` : ''} fill="none"/>`;
}

/* The emission shape: plate-first before the body markup, in one call so
 * the branches in exportSvg.ts stay at their existing line count (the file
 * is hard-capped). INTERACTIVE-ONLY: the static render passes false and
 * gets the markup unchanged — its bytes stay pinned (round-text-ladder
 * A26 carries the static sha). */
export function plateBefore(svg: string, interactive: boolean): string {
  return interactive ? plateRectOf(svg) + svg : svg;
}
