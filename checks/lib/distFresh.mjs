/* checks/lib/distFresh.mjs — ONE freshness contract for every harness that
 * reads the app's built dist/ (t_089d810b, 2026-11-30).
 *
 * THE DEFECT this exists for: e6b-ratchet-ceiling (round-gobi-embed) read
 * every .js under dist/assets with no freshness requirement, and dist/ is
 * gitignored and survives from whatever built it last. Sequence measured by the
 * orchestrator on one clean tree: a 194/194 all-green sweep (that harness
 * passed e6b on the leftover dist), then `rm -rf dist && npx vite build`
 * revealed the tree's REAL bundle was 109 B OVER the ceiling. A ratchet that
 * can pass on a leftover artifact is not a ratchet.
 *
 * THE CONTRACT, one writer + many readers:
 *   - WRITER: the vite `distStamp` plugin (vite.config.ts) calls
 *     distInputsFingerprint() from THIS module in closeBundle and writes
 *     dist/.build-fingerprint. Writer and readers share one hash, so they
 *     can never drift.
 *   - READER: any harness that reads the built tree calls freshDist(ROOT)
 *     and FAILS LOUDLY on no-dist / no-stamp / mismatch ("dist is stale —
 *     build before gating"). round-gobi-embed's E6 additionally builds its
 *     own private bundle (fresh by construction); the freshness gate covers
 *     the harnesses that serve or read the working dist/ in place.
 *
 * INPUTS hashed (the client bundle's determinants — deliberately nothing
 * else): src/**, packages/** (the workspace packages the bundle consumes —
 * the app imports @techgoblin/gobi-core through the node_modules symlink and
 * its package main is ./dist/index.js, so packages/gobi/dist is a BUILD
 * INPUT of the app bundle and MUST be hashed), public/** (copied verbatim +
 * the stamped sw.js), index.html, embed.html, vite.config.ts, package.json.
 * checks/, scripts/ and boards/ are NEVER hashed: harness edits must not
 * invalidate a build, and boards/ is owner data, not build input.
 *
 * Freshness is OVER-INCLUSIVE by design: a comment-only edit flips the hash
 * even though the emitted bundle would be identical. A false STALE costs one
 * rebuild; a false FRESH is the original lie. (Content, not mtimes — the
 * package-q lesson: a checkout/stash reorders mtimes but restores content,
 * so a content stamp goes FRESH again when the source is reverted, no
 * rebuild needed.)
 */
import {createHash} from 'node:crypto';
import {readdirSync, readFileSync, existsSync, statSync} from 'node:fs';
import {join, relative} from 'node:path';

export const STAMP_FILE = '.build-fingerprint';

const INPUT_DIRS = ['src', 'packages', 'public'];
const INPUT_FILES = ['index.html', 'embed.html', 'vite.config.ts', 'package.json'];
const SKIP_DIRS = new Set(['node_modules', '.git']);

function collectFiles(dir, root, acc) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    let st;
    try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(name)) collectFiles(p, root, acc);
    } else if (st.isFile()) {
      acc.push(p);
    }
  }
}

/* Deterministic content fingerprint of the build-relevant source inputs.
 * Throws only if a hashed file vanishes mid-read (a concurrent build); the
 * callers surface that as a failed arm, never as a silent fresh. */
export function distInputsFingerprint(root) {
  const files = [];
  for (const d of INPUT_DIRS) {
    const p = join(root, d);
    if (existsSync(p)) collectFiles(p, root, files);
  }
  for (const f of INPUT_FILES) {
    const p = join(root, f);
    if (existsSync(p)) files.push(p);
  }
  files.sort();
  const h = createHash('sha256');
  for (const p of files) {
    h.update(relative(root, p).replaceAll('\\', '/'));
    h.update('\0');
    h.update(readFileSync(p));
    h.update('\0');
  }
  return h.digest('hex');
}

/* Is the working dist/ the bundle of the CURRENT sources?
 * {fresh:false, reason} is the loud, actionable failure a harness prints. */
export function freshDist(root) {
  const cur = distInputsFingerprint(root);
  const dist = join(root, 'dist');
  if (!existsSync(dist)) {
    return {fresh: false, reason: `no dist/ — build before gating (inputs ${cur.slice(0, 8)}…)`};
  }
  const stampPath = join(dist, STAMP_FILE);
  if (!existsSync(stampPath)) {
    return {fresh: false, reason: `dist has no ${STAMP_FILE} stamp — it predates the freshness contract (t_089d810b); build before gating (inputs ${cur.slice(0, 8)}…)`};
  }
  let stamped;
  try {
    stamped = readFileSync(stampPath, 'utf8').trim();
  } catch (e) {
    return {fresh: false, reason: `dist is stale — build before gating (unreadable ${STAMP_FILE}: ${String(e && e.message || e).slice(0, 120)})`};
  }
  if (stamped !== cur) {
    return {fresh: false, reason: `dist is stale — build before gating (stamp ${stamped.slice(0, 8)}… != current inputs ${cur.slice(0, 8)}…)`};
  }
  return {fresh: true, reason: `dist fresh (stamp ${stamped.slice(0, 8)}… == current inputs)`};
}
