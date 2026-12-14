/* useBoardThumbs.ts — ROUND P3-7 (2026-12-11): the boards popover rows carry
 * a layout MAP of their board (the history-dialog thumb grammar, read-only).
 * On popover OPEN this fetches the listed boards' docs through
 * boards.getBoard (the A14 seam — serverBoards is a closed leaf), at most 4
 * in flight, with an AbortController cancelled on close. A module-level Map caches by `${id}:${updatedAt}`, so a second open
 * issues ZERO requests and a board that was edited gets refetched (new key).
 * Degradation has no drama: a zero-node board is cached as `null` (a stable
 * no-thumb answer), a FAILED fetch is never cached (it retries next open),
 * and both leave the row exactly as it was before this round. Rows past the
 * 40-board cap are never fetched. BoardsPopover stays mount glue: the fetch
 * lives here. */
import {useEffect, useMemo, useRef, useState} from 'react';
import type {BoardDoc, BoardMeta} from '../board/boards';
import {getBoard} from '../board/boards';

const MAX_THUMBED = 40;   /* past this a row simply has no thumb */
const MAX_INFLIGHT = 4;
const CACHE_CAP = 200;    /* each entry is a full doc; edits add new keys */

/* null = a fetched board with zero nodes: no thumb, and no refetch. A failed
   fetch is NOT stored, so the next open tries again. */
const cache = new Map<string, BoardDoc | null>();

const keyOf = (b: BoardMeta) => `${b.id}:${b.updatedAt}`;

export function useBoardThumbs(open: boolean, boards: BoardMeta[]): Record<string, BoardDoc | null> {
  const [docs, setDocs] = useState<Record<string, BoardDoc | null>>({});
  const run = useRef(0);
  /* The effect keys on the boards' CONTENT (id:updatedAt joined), not on the
     array identity: App's refreshBoards swaps in a fresh array right after the
     open flip, and a restart on identity alone aborted and re-dispatched the
     first 4 in-flight fetches (measured 17 doc GETs on an N=13 open). */
  const keys = useMemo(() => boards.slice(0, MAX_THUMBED).map(keyOf).join('|'), [boards]);
  useEffect(() => {
    if (!open) return;
    const mine = ++run.current;
    const ac = new AbortController();
    const slice = boards.slice(0, MAX_THUMBED);
    /* Cache hits paint synchronously — the row never waits on its thumb. */
    setDocs(prev => {
      const next = {...prev};
      for (const b of slice) {
        const k = keyOf(b);
        if (cache.has(k)) next[b.id] = cache.get(k)!;
      }
      return next;
    });
    const queue = slice.filter(b => !cache.has(keyOf(b)));
    let inflight = 0;
    const pump = () => {
      if (ac.signal.aborted || run.current !== mine) return;  /* closed meanwhile */
      while (inflight < MAX_INFLIGHT && queue.length) {
        const b = queue.shift()!;
        const k = keyOf(b);
        inflight += 1;
        getBoard(b.id, {signal: ac.signal})
          .then(doc => {
            if (run.current !== mine) return;   /* closed meanwhile */
            cache.set(k, doc.nodes.length > 0 ? doc : null);
            while (cache.size > CACHE_CAP) {    /* evict oldest (insertion order) */
              const first = cache.keys().next().value;
              if (first === undefined) break;
              cache.delete(first);
            }
            setDocs(prev => ({...prev, [b.id]: cache.get(k)!}));
          })
          .catch(() => { /* a failed or aborted fetch is just a row with no thumb */ })
          .then(() => { inflight -= 1; pump(); });
      }
    };
    /* StrictMode double-mounts effects in dev (same convention as the boot
       guard in usePersistence): the deferred start means the aborted first
       mount issues ZERO fetches, and the aborted-guard above keeps a stale
       pump chain from dispatching through a dead controller. */
    const kick = setTimeout(pump, 0);
    return () => { run.current += 1; clearTimeout(kick); ac.abort(); };
  }, [open, keys]);
  return docs;
}
