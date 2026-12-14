/* usePersistence.ts — ROUND BN-2: the save/load cluster moved out of App()
 *  verbatim (saveState, the AT-1 storage-mode + AT-4 quota readouts, the
 *  PACKAGE-S dirty marker, flushSave with its AS-5 save gate + AUDIT-8b retry,
 *  the debounced autosave effect, and the first-boot last-board bootstrap with
 *  its StrictMode double-mount guard). Behaviour-neutral: bodies are
 *  byte-identical; only the wrapper, its parameters and the tuple are new.
 *  applyBoard STAYS in App() (the idc bump + undo/selection reset are its);
 *  nodes/edges and the doc state pass down positionally — no context.
 *  (feature-map home: src/hooks/usePersistence.ts)
 */
import {useCallback, useEffect, useRef, useState} from 'react';
import type * as React from 'react';
import type {Edge, Node} from '@xyflow/react';
import * as boards from '../board/boards';
import type {BoardDoc, BoardMeta} from '../board/boards';
import {isQuotaError, QUOTA_MESSAGE, isVolatile} from '../board/localStore';
import type {PresetId} from '../presets';

/* Positional parameters, not an opts object: the bundle ratchet is raw bytes
   and object property names survive minification (AGENTS.md perf ratchet). */
export function usePersistence(
  nodes: Node[],
  edges: Edge[],
  nodesRef: React.MutableRefObject<Node[]>,
  edgesRef: React.MutableRefObject<Edge[]>,
  curBoard: BoardDoc | null,
  presetId: PresetId,
  mode: string,
  autosave: boolean,
  boardLoaded: boolean,
  setBoardLoaded: (b: boolean) => void,
  boardLoadedDocId: string | null,
  setBoardList: React.Dispatch<React.SetStateAction<BoardMeta[]>>,
  flash: (msg: string) => void,
  applyBoard: (doc: BoardDoc) => void,
  /** GOBI-S1 — true while a share-link fragment owns the boot: the last-board
   *  bootstrap is skipped entirely (a shared view never loads, and never
   *  seeds, the visitor's own boards). */
  shareActive: React.MutableRefObject<boolean>,
  lockRef: React.MutableRefObject<boolean>, /* S11 — the save reads the lock */
) {

  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  /* AT-1 — the storage-mode readout for the boards popup header. Resolved from
     the same memoised boot probe the data layer uses (boards.storageModeLabel);
     refreshed when the popup opens, so it can never contradict the backend a
     save just went to. */
  const [modeLabel, setModeLabel] = useState('');
  /* AT-4 #2 — the storage readout: "X MB used of ~Y MB — persistent | best-
     effort" sentence. Local mode only (in server mode the browser's quota is
     not where the boards live, so an estimate would be a non-sequitur). */
  const [storageEstimate, setStorageEstimate] = useState('');
  const [localMode, setLocalMode] = useState(false);
  /* PACKAGE-S §S-3 — with autosave OFF this flips true on the first unflushed
     change and false on flush; with autosave ON it is always false (never shown). */
  const [dirty, setDirty] = useState(false);
  /** Mirror of curBoard for save paths (I6): flushSave reads through this ref
   *  so it does not need curBoard in its dependency array. */
  const curBoardRef = useRef<BoardDoc | null>(curBoard);
  curBoardRef.current = curBoard;
  const saveTimer = useRef<number | undefined>(undefined);
  const saveSeq = useRef(0);
  /** Set by applyBoard; the next autosave effect run(s) are skipped so
   *  loading a board doesn't immediately write it back to disk. */
  const skipAutosave = useRef(0);

  /* AS-5 — THE SAVE GATE, stated once and named: a save (autosave timer or a
     flush) runs only when BOTH hold — (a) a doc has been LOADED (`boardLoaded`,
     the loader's explicit flag; a failed load re-arms nothing), and (b) the id
     the LOADER applied (`boardLoadedDocId`) EQUALS the in-memory doc's
     (`curBoardRef`) — so a flush landing mid-load or in any stale-doc window
     writes nothing. This replaces the old `boardId`/`skipAutosave` combination.
     HARDENING, not a fix for a proven race: the 2026-10-19 data-loss incident
     is UNDETERMINED (ROUND-AS-SPEC Amendment 1); this gate removes the unproven
     candidates' shared precondition. */
  const canAutosave = boardLoaded && boardLoadedDocId !== null && boardLoadedDocId === curBoardRef.current?.id;

  /* AS-4 — the board list refresher, declared BEFORE flushSave so the 404
     branch can call it (and name it in deps) without a TDZ ordering problem. */
  const refreshBoards = useCallback(async () => {
    try {
      setBoardList(await boards.listBoards());
    } catch (err) {
      flash(`Boards API error: ${err?.message ?? 'unknown'}`);
    }
    /* AT-1 — keep the mode line in step with the backend the list came from. */
    boards.storageModeLabel().then(label => {
      setModeLabel(label);
      /* AT-4 #2 — the estimate readout exists only for local mode. */
      const isLocal = label === 'Saved in this browser';
      setLocalMode(isLocal);
      if (isLocal) {
        void navigator?.storage?.estimate?.().then(est => {
          const used = est.usage != null ? (est.usage / (1024 * 1024)).toFixed(1) : '?';
          const quota = est.quota != null ? `~${Math.round(est.quota / (1024 * 1024))}` : '?';
          void navigator?.storage?.persisted?.().then(persisted => {
            setStorageEstimate(`${used} MB used of ${quota} MB — ${persisted
              ? 'Storage is persistent'
              : 'Best-effort storage — the browser may clear it under disk pressure. Export JSON to keep a durable copy.'}`);
          }).catch(() => { /* no readout rather than a wrong one */ });
        }).catch(() => { /* ditto */ });
      } else {
        setStorageEstimate('');
      }
    }).catch(() => { /* line stays as-is */ });
    /* AT-2 — the volatile last resort: IndexedDB itself unavailable (storage
       disabled). Flashes on each list refresh (the session stays volatile);
       the board list still renders. ROUND BJ: was a dead dynamic import
       (localStore is also statically imported — vite warned); the flag is a
       live module binding, read directly. Zero behavior change. */
    if (isVolatile) flash('Browser storage is unavailable — boards will not survive a reload. Export JSON to keep your work.');
  }, [flash]);

  const flushSave = useCallback(async () => {
    setDirty(false); /* PACKAGE-S §S-3 */
    const board = curBoardRef.current;
    /* AS-5 — the explicit save gate: no write unless a board doc is LOADED and
       its id matches the in-memory doc. S11 — AND the lock: a debounce armed
       before the freeze fired 684 ms into a stale period (REVIEW-4). */
    if (lockRef.current || !canAutosave || !board) return;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = undefined;
    const seq = ++saveSeq.current;
    setSaveState('saving');
    /* AUDIT-8b — retry with backoff: the dev server can blip (restart, network)
       mid-edit; a transient fetch failure used to surface as "save failed" and
       stayed failed. Two retries (1s, 3s) absorb a blip; a persistent failure
       still surfaces. Each attempt rebuilds the payload from the REFS so the
       retry carries the user's LATEST work, not a stale copy. */
    const payload = () => ({
      id: board.id, name: board.name,
      nodes: nodesRef.current.map(n => ({...n, selected: false})),
      /* AUDIT-8 — copy edge `data` one level, matching the node branch above.
     Every current edge writer replaces `data` wholesale, so the alias was
     harmless; the copy makes that invariant ENFORCED rather than implicit —
     a future in-place patch of edge.data can no longer rewrite history. */
      edges: edgesRef.current.map(e => ({...e, data: {...(e.data as any)}, selected: false})),
      preset: presetId,
      /* BOARD-STYLE — the board's own paint + spacing (per board). Absent keys
         stay absent: a board authored before the round round-trips without
         gaining a value it never chose. */
      style: board.style,
      density: board.density,
      direction: board.direction, /* GOBI-HEADER (t_dd4a49a6): board data now — a pasted `direction LR` survives the round trip; absent stays absent. */
      // The `legend` key is PERSISTED data (`BoardDoc.legend`): nothing renders
      // it, but the loaded doc's value is written back so carriers round-trip.
      legend: board.legend,
    });
    let saved: Awaited<ReturnType<typeof boards.saveBoard>> | undefined;
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          saved = await boards.saveBoard(payload());
          break;
        } catch (err) {
          /* AS-4 — a 4xx is FINAL: a deleted board is not transient, so no
             retry (the old loop would burn 1s+3s re-PUTting a corpse and the
             old server would have resurrected it). Only transient failures
             (network blips, 5xx) get the backoff. */
          const status = (err as Error & {status?: number})?.status;
          if (status !== undefined && status >= 400 && status < 500) throw err;
          if (attempt >= 2 || seq !== saveSeq.current) throw err;
          await new Promise(r => setTimeout(r, attempt === 0 ? 1000 : 3000));
        }
      }
      if (seq !== saveSeq.current) return; // a newer save superseded this one
      // I6: do NOT setCurBoard here from the autosave path — writing updatedAt
      // back into state re-created flushSave and re-ran the autosave effect
      // (a ~30-PUTs-in-25s loop). Keep the local copy in sync via the ref.
      curBoardRef.current = {...board, name: saved.name, updatedAt: saved.updatedAt};
      setSaveState('saved');
      /* GOBI-HEADER: the list row carries the name — a code-authored rename reaches the board LIST on the same save. */
      setBoardList(l => l.map(b => b.id === saved.id
        ? {...b, name: saved.name, updatedAt: saved.updatedAt, nodeCount: saved.nodes.length, edgeCount: saved.edges.length}
        : b));
      window.setTimeout(() => setSaveState(s => (s === 'saved' ? 'idle' : s)), 2000);
    } catch (err) {
      setSaveState('error');
      /* AT-4 #3 — quota is NOT transient and not a 4xx: the adapter tags it,
         and the flash names the remedy instead of retrying into a full disk. */
      if (isQuotaError(err)) {
        flash(QUOTA_MESSAGE);
      } else {
        /* AS-4 — name the deleted-board case: a 404 means the board is gone
           (deleted here or in another tab). The tab keeps its pixels (the
           user can still export), but the write is final and the board list
           is refreshed so it stops offering the corpse. */
        const status = (err as Error & {status?: number})?.status;
        if (status === 404) {
          flash('Save failed: this board was deleted');
          void refreshBoards();
        } else {
          flash(`Save failed: ${err?.message ?? 'unknown error'}`);
        }
      }
    }
  }, [flash, presetId, mode, refreshBoards, canAutosave]);

  // Debounced autosave whenever nodes/edges change (and a board is loaded).
  // I6: depend only on the board id (via ref) + nodes/edges so the effect does
  // not re-run when the board doc object changes; and only show "saving" when
  // the debounced save actually fires, not on every keystroke/drag tick.
  const boardId = curBoard?.id;
  useEffect(() => {
    /* AS-5 — the explicit save gate REPLACES the old bare `if (!boardId)`
       check: nothing is scheduled unless a doc is LOADED and the loaded id
       matches the in-memory doc (a debounce firing during a board switch or
       mid-load used to pass the old check and write the WRONG — or empty —
       graph to the PREVIOUS board's file). */
    if (!canAutosave) return;
    /* PACKAGE-S §S-3 — autosave OFF: nothing is scheduled; the change is DIRTY
       until Save / Cmd+S flushes. The dirty marker is the only signal. */
    if (!autosave) {
      setDirty(true);
      return;
    }
    setDirty(false);
    if (skipAutosave.current > 0) {
      skipAutosave.current -= 1;
      return;
    }
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => { void flushSave(); }, 800);
    /* S11 — clear AND forget: `flushPending` trusts this ref, so a cleared id
       left behind would make a freeze flush a save nobody armed. */
    return () => { window.clearTimeout(saveTimer.current); saveTimer.current = undefined; };
  }, [nodes, edges, boardId, flushSave, autosave, canAutosave,
    /* BOARD-STYLE — a style/density write is a BOARD write: the effect must
       schedule the same 800 ms debounce the node edits use, or the inspector
       would change a value that never reaches disk. */
    curBoard?.style, curBoard?.density]);

  /* DATA-SAFETY (2026-12-13) — nothing asked the browser to warn before a
     navigation that would throw work away, and a grep of src/ for
     `beforeunload` found NOTHING. Three ordinary states lose an edit: inside the
     800 ms debounce, with autosave OFF (dirty), and after a save that FAILED
     (the pixels are only in memory). Measured before the guard existed:
     `checks/round-data-safety.mjs` A1/A3 both read `defaultPrevented=false`, and
     reloading in those states really did drop the node. The listener reads REFS
     so it binds once and costs nothing per keystroke; `saved` is NOT pending
     (that is the one state where the work is on disk), so a clean board asks
     for nothing — pinned by A2. */
  const dirtyRef = useRef(dirty); dirtyRef.current = dirty;
  const saveStateRef = useRef(saveState); saveStateRef.current = saveState;
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const pending = dirtyRef.current
        || saveTimer.current !== undefined
        || saveStateRef.current === 'error'
        || saveStateRef.current === 'saving';
      if (!pending) return;
      e.preventDefault();
      e.returnValue = ''; /* the string is ignored by every current browser; the flag is what counts */
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // First load: open the last board, or the newest, or seed one from the
  // current in-memory starter diagram. Guarded against StrictMode's
  // double-mounted effect so we never seed two boards.
  const bootstrapped = useRef(false);
  useEffect(() => {
    if (bootstrapped.current) return;
    bootstrapped.current = true;
    /* GOBI-S1 — a share view owns this boot: no board is loaded and none is
       seeded. `boardLoaded` flips true here directly (the async path below
       does it in its finally) so the empty-state panel logic behaves; the
       save gate stays closed (the shared doc's id is never written to
       boardLoadedDocId — useShareView). */
    if (shareActive.current) {
      setBoardLoaded(true);
      return;
    }
    (async () => {
      try {
        let list = await boards.listBoards();
        let target: BoardDoc | null = null;
        const lastId = boards.lastBoardId();
        if (list.length === 0) {
          /* FIRST-VISIT (2026-11-01) — the first board is EMPTY. The former
             seeded pipeline (ONBOARD-P4) moved to the `sys-pipeline` TEMPLATE
             in src/presets/architecture.ts: `CanvasEmptyPanel` — not a finished
             diagram — is what orients a first-time visitor, and no creation
             path may resurrect the seed (checks/round-first-visit.mjs). */
          target = await boards.createBoard('My first board');
          list = await boards.listBoards();
        } else {
          const want = list.find(b => b.id === lastId) ?? list[0];
          target = await boards.getBoard(want.id).catch(async (e) => {
            // stale/missing last-open board — fall back to the newest board
            if (list.length > 1) return boards.getBoard(list[0].id);
            throw e;
          });
        }
        if (!target) return;
        setBoardList(list);
        applyBoard(target);
      } catch (err) {
        // The load failed (no boards API, bad payload). There is no board to
        // render, so release the canvas: `boardLoaded` lets the empty-state panel
        // back in, which is the honest thing to show for a canvas with no board.
        flash(`Boards API error: ${err?.message ?? 'unknown'}`);
      } finally {
        // ITEM 2 — the FIRST time the canvas is handed to the user, by every
        // exit path (loaded / failed / no target). Before this, the canvas is
        // deliberately empty and silent rather than showing a seed that is about
        // to be replaced.
        setBoardLoaded(true);
      }
    })();
  }, [shareActive]);

  /* S11 — arming a lock FLUSHES what the debounce owed (the pre-freeze doc);
     the gate above then holds the door shut: nothing stranded, nothing dropped. */
  const flushPending = useCallback(async () => {
    if (saveTimer.current !== undefined) await flushSave();
  }, [flushSave]);

  return [saveState, modeLabel, storageEstimate, localMode, dirty,
    flushSave, refreshBoards, saveTimer, skipAutosave, flushPending] as const;
}
