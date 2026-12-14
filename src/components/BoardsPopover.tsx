/* BoardsPopover.tsx — ROUND GOBI-S1 extraction (the App.tsx hard cap may
 * never grow): the boards menu's portal'd popover JSX, moved VERBATIM from
 * App()'s panel-head. App still computes every value (boardsOpen,
 * boardsPopPos/clamp, the lists, the actions) — this file is mount glue only,
 * same shape as the ModalMounts extraction. Every comment travelled with its
 * code so the history stays where the code is.  (feature-map home: src/components/BoardsPopover.tsx) */
import type * as React from 'react';
import {useEffect, useState} from 'react';
import {createPortal} from 'react-dom';
import {LayoutTemplate, Pencil, Plus, Copy, Trash2, Save, History} from 'lucide-react';
import type {BoardDoc, BoardMeta} from '../board/boards';
import {getPreset} from '../presets';
import {fmtDate} from '../ui/relTime';
import {thumbGeometry} from '../ui/historyThumb';
import {useBoardThumbs} from '../hooks/useBoardThumbs';

type Props = {
  open: boolean;
  pos: {left: number; top: number; maxW: number} | null;
  modeLabel: string;
  localMode: boolean;
  storageEstimate: string;
  boardList: BoardMeta[];
  curBoard: BoardDoc | null;
  onOpenBoard: (id: string) => void;
  onClose: () => void;
  onNewBoard: () => void;
  onTemplates: () => void;
  onRename: () => void;
  /** HISTORY-V3 — opens the version-history dialog (closing this menu). */
  onHistory: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onSaveNow: () => void;
};

/** The popover is portal'd to body and position:fixed (Tooltip.tsx:205
 *  precedent): `.panel` clips at 232px (overflow:hidden), so the 360px popup
 *  could never render inside the head. The inline style carries the anchor
 *  computed by `boardsPopClamp` (left = button right + 6, top = button top,
 *  max-width = viewport − anchor − 8). */
export default function BoardsPopover(p: Props) {
  /* PACK-4B (2026-12-10) — list search, gated to >8 boards (below that the
     300px scroller fits and a field is noise). The component stays MOUNTED
     while closed (the null return unmounts the portal, not us), so the query
     is reset on close explicitly: a stale filter must not survive into the
     next open. Filters the board name AND the preset label, case-insensitive. */
  const [q, setQ] = useState('');
  useEffect(() => { if (!p.open) setQ(''); }, [p.open]);
  const needle = q.trim().toLowerCase();
  const shown = needle
    ? p.boardList.filter(b =>
        b.name.toLowerCase().includes(needle) ||
        getPreset(b.preset).label.toLowerCase().includes(needle))
    : p.boardList;
  /* TABLE-STYLE-RELOCATE (t_2f3039c6) — the "Board style…" row and its inline
     panel were RETIRED to Settings → Canvas → "Table style": the row restyled
     only table nodes, so both the name and the home were wrong, and the writer
     (setBoardStyle) is unchanged. This popover keeps board lifecycle rows. */
  /* P3-7 (2026-12-11) — the rows' layout maps. The fetch lives in the hook
     (this file stays mount glue); it runs on OPEN, so it is called before the
     early return like every other hook. */
  const thumbs = useBoardThumbs(p.open, p.boardList);
  if (!p.open || !p.pos) return null;
  return createPortal(
    <div
      className="pop boards-pop"
      style={{position: 'fixed', left: p.pos.left, top: p.pos.top, maxWidth: Math.min(360, p.pos.maxW), width: 360}}
    >
      {/* AT-1 — mode is VISIBLE, not guessed: one small line above the
          list. server → "Saved to server files"; local → "Saved in this
          browser". No dead buttons, no modal, no override (the mode follows
          the host; a manual switcher is out of scope). */}
      <div className="boards-mode" data-storage-mode aria-live="polite">{p.modeLabel}</div>
      {/* AT-4 #2 — the storage readout (local mode only): estimate() as
          "X MB used of ~Y MB" + ONE honesty sentence. No scare modals; the
          JSON export it names is the Export modal's JSON button. */}
      {p.localMode && p.storageEstimate && (
        <div className="boards-mode boards-storage-readout" data-storage-readout>
          {p.storageEstimate}
        </div>
      )}
      {/* PACK-4B (2026-12-10) — the field sits between the storage readout
          and the list. Plain input (no type="search": UA clear button — see
          the .lib-search-input comment), no autofocus: no keystroke is
          stolen from the rows, and row focus behaviour is untouched. */}
      {p.boardList.length > 8 && (
        <input
          className="boards-search lib-search-input"
          placeholder="find a board…"
          value={q}
          onChange={e => setQ(e.target.value)}
        />
      )}
      {/* ITEM B — the LIST owns the scroll (`overflow-y: auto`,
          `max-height: 300px`); the actions block below is PINNED and always
          visible (Save now reachable at any list length). */}
      <div className="boards-list">
        {shown.map(b => {
          /* P3-7 (2026-12-11) — a layout MAP of the board, not a render: the
             ONE mapper (thumbGeometry) turns nodes into rects and edges into
             straight lines, painted with the .hd-thumb grammar. A board that
             is still loading, whose fetch failed, or with zero nodes has NO
             svg — the slot is absent, the layout is identical, and the row
             never waits on its thumb to be clickable. */
          const g = thumbs[b.id] ? thumbGeometry(thumbs[b.id]!) : null;
          return (
          <button
            key={b.id}
            type="button"
            className={`pop-item boards-item${b.id === p.curBoard?.id ? ' current' : ''}`}
            title={b.name}
            onClick={() => p.onOpenBoard(b.id)}
          >
            {/* ITEM B — de-cramped row: the NAME is its own ellipsising line
                and the preset badge sits OUTSIDE it (it used to live INSIDE
                the ellipsising span and clipped to "Ar…" on any narrow
                popup). `title` on the row carries the full name through
                truncation.
                P3-7 — 79×44 is not decoration: the text column MEASURES 45px
                inside this row (7+7 padding, three lines), so 44 is the
                largest integer height that leaves the row at its no-thumb
                59px. A 47px map grew every row by 2px (measured). The viewBox
                stays 168×94 and aspect is preserved by xMidYMid meet. */}
            {g && (
              <svg className="boards-thumb" width={79} height={44} viewBox="0 0 168 94" aria-hidden="true">
                {g.rects.map((r, i) => (
                  <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} />
                ))}
                {g.lines.map((l, i) => (
                  <line key={i} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />
                ))}
              </svg>
            )}
            <span className="boards-item-text">
              <span className="boards-item-name">{b.name}</span>
              <span className="boards-item-preset">{getPreset(b.preset).label}</span>
              <span className="boards-item-meta">
                {b.nodeCount}n · {b.edgeCount}e · {fmtDate(b.updatedAt)}
              </span>
            </span>
          </button>
          );
        })}
        {/* PACK-4B — two distinguishable empty states: "No boards yet" for a
            genuinely empty list, "No boards match" for a query that filtered
            everything out. */}
        {!shown.length && (
          <div className="boards-empty">{p.boardList.length ? 'No boards match' : 'No boards yet'}</div>
        )}
      </div>
      <div className="boards-actions">
        {/* ITEM 6b — every row closes the menu and opens the designed
            dialog. Focus returns to the BOARDS BUTTON on close, not to the
            row: choosing a row unmounts the menu, so a row ref is already
            null by the time the dialog finishes. The trigger that still
            exists is the one focus goes back to. */}
        <button type="button" className="pop-item" onClick={p.onNewBoard}>
          <Plus size={14} /> New board
        </button>
        {/* PACKAGE-TEMPLATES §2.5 Pass 2 — the gallery's ONLY entry point
            (D2: boards menu only; a toolbar chip is a recorded deferral, not
            an omission to fix here). ROUND 4 ITEM 2 renamed the menu row to
            "Create from Templates"; ITEM B (2026-10-22, Harvey: the label
            must NOT wrap) shortened it to "Templates" — the handler, the
            stash-clear and the route are untouched (checks tg11 + round-4 i2
            re-anchored, dated). ROUND 6 ITEM 3 — this route has NO typed
            name, so it empties the dialog's name stash here. */}
        <button type="button" className="pop-item" onClick={p.onTemplates}>
          <LayoutTemplate size={14} /> Templates
        </button>
        <button type="button" className="pop-item" disabled={!p.curBoard} onClick={p.onRename}>
          <Pencil size={14} /> Rename
        </button>
        {/* HISTORY-V3 (t_37f23a89) — the ONE entry to the version-history
            dialog, in Harvey's chosen accent. HISTORY-V4 (t_1b538662): the
            row is now live in BOTH storage modes — the local IndexedDB
            versions store answers the same listing — so it is disabled
            only without a board, like every other row. Focus still returns
            to the BOARDS button (ITEM 6b precedent above: the row unmounts
            with the menu). */}
        <button type="button" className="pop-item acc" disabled={!p.curBoard}
          onClick={p.onHistory}>
          <History size={14} /> History…
        </button>
        <button type="button" className="pop-item" disabled={!p.curBoard} onClick={p.onDuplicate}>
          <Copy size={14} /> Duplicate
        </button>
        <button type="button" className="pop-item" disabled={!p.curBoard} onClick={p.onDelete}>
          <Trash2 size={14} /> Delete
        </button>
        <button type="button" className="pop-item primary" disabled={!p.curBoard} onClick={p.onSaveNow}>
          <Save size={14} /> Save now
        </button>
      </div>
    </div>,
    document.body,
  );
}
