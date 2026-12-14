/* P6 (t_d96961b5) — the crow's-foot glyph table, the marker-id minting and
 * the string hash, extracted VERBATIM out of the exportSvg.ts HARD CAP (the
 * rootFrame/tableMarkup precedent) so the lane band's owner rail can live
 * in the capped file without growing it. No behaviour change: the emitted
 * marker bytes are the same, and `makeMarkerId` keeps the original
 * evaluation contract (defs deduped by id, first registration wins). */

import {escAttr} from './tableMarkup';

export function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

/* ERD-CARDINALITY — the canvas's crow's-foot glyphs (src/nodes/Crowfoot.tsx)
 * emitted as marker defs, so a declared relationship is visible in the file
 * exactly as it is on the canvas (decision #10/#46). Widths are the
 * component's own, all markerUnits="userSpaceOnUse". F14/R6 §e: refx is the
 * border-side stroke edge (the SAME four numbers CROW_REFX carries on the
 * canvas — harness C7 pins the tables equal; width/2 buried 4–9px of every
 * glyph inside the entity box), and the zero rings sit BEHIND their marks
 * (cx 11.5 clears the bar, cx 4 clears the prong base). */
const CROW: Record<string, {w: number; refx: number; g: (c: string) => string}> = {
  one: {w: 10, refx: 9.8, g: (c) => `<path d="M9 1 V11" stroke="${c}" stroke-width="1.6"/>`},
  many: {w: 12, refx: 11.75, g: (c) => `<g stroke="${c}" stroke-width="1.5" fill="none"><path d="M11 1 L1 6"/><path d="M11 11 L1 6"/><path d="M11 6 L1 6"/></g>`},
  zeroOrOne: {w: 18, refx: 17.75, g: (c) => `<g stroke="${c}" stroke-width="1.5" fill="none"><circle cx="11.5" cy="6" r="3.2"/><path d="M17 1 V11"/></g>`},
  zeroOrMany: {w: 20, refx: 19.75, g: (c) => `<g stroke="${c}" stroke-width="1.5" fill="none"><circle cx="4" cy="6" r="3.2"/><path d="M9 1 L19 6"/><path d="M9 11 L19 6"/><path d="M9 6 L19 6"/></g>`},
};

export function makeMarkerId(defs: string[], color: string, w: number, h: number, kind: string): string {
  const crow = CROW[kind];
  const gw = crow ? crow.w : w;
  const id = 'ar-mk-' + Math.abs(hashStr(crow ? `${color}|${kind}` : `${color}|${w}x${h}`)).toString(36);
  if (!defs.some(d => d.includes(`id="${id}"`))) {
    const c = escAttr(color);
    defs.push(crow
      ? `<marker id="${id}" markerWidth="${gw}" markerHeight="12" viewBox="0 0 ${gw} 12" refX="${crow.refx}" refY="6" orient="auto-start-reverse" markerUnits="userSpaceOnUse">${crow.g(c)}</marker>`
      : `<marker id="${id}" markerWidth="${w}" markerHeight="${h}" viewBox="-10 -10 20 20" markerUnits="strokeWidth" refX="0" refY="0" orient="auto-start-reverse">` +
        `<polyline points="-5,-4 0,0 -5,4 -5,-4" fill="${c}" stroke="${c}" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"/></marker>`);
  }
  return id;
}
