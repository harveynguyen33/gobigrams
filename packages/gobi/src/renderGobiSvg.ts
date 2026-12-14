/* ROUND-AB item 3 — THE OPT-IN INTERACTIVE LAYER.
 *
 * A .gobi document compiles to ONE static SVG: no script, no foreignObject,
 * no external css. The interactive layer is a <style> block — pure CSS hover
 * rules, the brief's eight rule groups — stamped into the file right after
 * the background rect, before the first group. Rules pair a hovered node's
 * data-ar-node with edge endpoints referencing it via data-ar-edge (item 4),
 * so a reader of the published article can trace a node's connections with
 * nothing but a browser.
 *
 * This module is the door: it takes the .gobi SOURCE (compiles it) and an
 * `interactive` option that DEFAULTS OFF — MCP/Obsidian output changes only
 * in typography, never gains the hover layer. The plain headless door
 * (renderGobiDocument) stays static — byte-stable corpus, no hover rules.
 */

import {compileGobi, type GobiCompileResult} from './gobiCompiler';
import {renderGobiDocument, type RenderGobiOptions} from './renderSvg';

export type RenderGobiSvgOptions = RenderGobiOptions & {
  /** Turn the interactive <style> layer ON. Default OFF. */
  interactive?: boolean;
};

/** Compile `src` and render it; `interactive: true` adds the hover layer.
 *  Throws on a compile error (message carries line:col + the validator's
 *  text). */
export function renderGobiSvg(src: string, opts: RenderGobiSvgOptions): string {
  const res: GobiCompileResult = compileGobi(src);
  if ('doc' in res) {
    return renderGobiDocument(res.doc, {...opts, interactive: opts.interactive});
  }
  throw new Error('gobi compile failed: '
    + res.errors.map((e: {line?: number; col?: number; msg?: string}) =>
      `${e.line ?? '?'}:${e.col ?? '?'} ${e.msg ?? String(e)}`).join(' | '));
}
