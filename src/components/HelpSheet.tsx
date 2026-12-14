/* feature-map home: src/components/HelpSheet.tsx */
/* HelpSheet.tsx — ROUND BN-3 PHASE B: the `?` cheat-sheet popover, lifted
 *  verbatim from App()'s return (App.tsx ~4483). The block is fully presentational:
 *  App owns `help` (open state), the outside-click refs and the feedback opener
 *  (it needs App state), so they stay props/refs threaded from App. No context,
 *  no store; `MessageSquarePlus` moved with the block (its only use).
 *
 *  ONBOARD-P2/3 (2026-10-31) shipped the four capability rows here; HELP-CAPS
 *  (2026-11-07) removed them — Harvey: the sheet is recall mid-task, and the
 *  rows were abstraction-first nouns with no door. Shortcuts is the first
 *  thing in the sheet; the brand/onboarding story lives elsewhere.
 *
 *  The help-row lines are single-line on purpose: package-o-metrics measures
 *  their widths from the source text (label/hint/keys/gestures regexes) —
 *  reformatting them breaks the BN-3 reader update. */
import {useEffect} from 'react';
import type * as React from 'react';
import {ListChecks, MessageSquarePlus} from 'lucide-react';
import Tooltip from '../ui/Tooltip';
import {trackHelpOpen, trackSurface} from '../app/analytics';

type HelpSheetProps = {
  /** the `?` toolbar button — feedback returns focus here when it closes. */
  btnRef: React.RefObject<HTMLButtonElement | null>;
  /** the popover root — App's outside-click closer reads it. */
  popRef: React.RefObject<HTMLDivElement | null>;
  /** App's open state, threaded (App owns `help`; this sheet is dumb). */
  open: boolean;
  onToggle: () => void;
  /** closes the sheet and opens the ONE feedback dialog (App's openFeedback). */
  onSendFeedback: () => void;
  /** ONBOARD-P4 B1 — true when the panel is DISMISSED and not already complete,
   *  i.e. when "show it again" would do something. App computes it. */
  canRestoreChecklist: boolean;
  /** Clears the stored dismissal and re-shows the panel (App owns the write). */
  onRestoreChecklist: () => void;
};

/** The `?` cheat sheet: the keyboard and mouse-gesture reference. Shortcuts
 *  are the first thing in it (HELP-CAPS removed the capability block that used
 *  to sit above). Mounted inside `.canvas-wrap` beside the toolbar; `.help-pop`
 *  z-index (30) sits below the Settings modal (70) and the feedback overlay (80). */
export function HelpSheet({btnRef, popRef, open, onToggle, onSendFeedback, canRestoreChecklist, onRestoreChecklist}: HelpSheetProps) {
  /* ONBOARD-P6 — the counter-metric. BOTH doors into this sheet (the ? button
     and the ? shortcut, plus the read-only fallback) drive the same `open`
     state, so ONE effect covers every path and nothing can open it unmeasured. */
  useEffect(() => {
    if (!open) return;
    trackSurface('help');
    trackHelpOpen();
  }, [open]);
  return <>
        <Tooltip label="Keyboard shortcuts (?)">
          <button
            type="button"
            ref={btnRef}
            className={`help-btn${open ? ' on' : ''}`}
            aria-label="Keyboard shortcuts"
            onClick={onToggle}
          >?</button>
        </Tooltip>
        {open && (
          <div className="help-pop" ref={popRef}>
            <h4>Shortcuts</h4>
            {/* ROUND BI, ITEM 3 — the feedback form, one click from the shortcuts
                sheet. It closes the popover FIRST so the dialog's own autofocus
                lands inside it and Esc hands the caret back to this ? button. */}
            <button
              type="button"
              className="help-action-btn"
              data-help-feedback
              onClick={onSendFeedback}
            >
              <MessageSquarePlus size={13} /> Send feedback
            </button>
            {/* ONBOARD-P4 B1 — the way back. Offered only while it would do
                something: App hides it once all six are ticked (the panel
                auto-hides then) and while the panel is already on screen. */}
            {canRestoreChecklist && (
              <button type="button" className="help-action-btn" data-help-checklist onClick={onRestoreChecklist}>
                <ListChecks size={13} /> Show the getting-started checklist
              </button>
            )}
            {/* Item 4: this sheet and Settings → Shortcuts must present the
                SAME information — same two groups, same entries, same order,
                same wording. Keys render as `kbd` chips; gestures render as
                plain `.gesture` tokens (never chips), exactly as Settings does. */}
            <div className="help-group">Keyboard</div>
            <div className="help-row"><span>Undo</span><span className="help-keys"><kbd>⌘/Ctrl</kbd><kbd>Z</kbd></span></div>
            <div className="help-row"><span>Redo</span><span className="help-keys"><kbd>⌘/Ctrl</kbd><kbd>⇧</kbd><kbd>Z</kbd></span></div>
            <div className="help-row"><span>Delete selection</span><span className="help-keys"><kbd>Del</kbd></span></div>
            <div className="help-row"><span>Copy / paste / duplicate</span><span className="help-keys"><kbd>⌘/Ctrl</kbd><kbd>C</kbd><kbd>V</kbd><kbd>D</kbd></span></div>
            <div className="help-row"><span>Copy board as PNG</span><span className="help-keys"><kbd>⌘/Ctrl</kbd><kbd>⇧</kbd><kbd>C</kbd></span></div>
            <div className="help-row"><span>Rotate selection<span className="help-hint">Shift-drag the grip snaps 15°</span></span><span className="help-keys"><kbd>Alt</kbd><kbd>R</kbd></span></div>
            <div className="help-row"><span>Group selection</span><span className="help-keys"><kbd>⌘/Ctrl</kbd><kbd>G</kbd></span></div>
            <div className="help-row"><span>Ungroup</span><span className="help-keys"><kbd>⌘/Ctrl</kbd><kbd>⇧</kbd><kbd>G</kbd></span></div>
            <div className="help-row"><span>Lock / unlock selection</span><span className="help-keys"><kbd>Alt</kbd><kbd>L</kbd></span></div>
            <div className="help-row"><span>Deselect</span><span className="help-keys"><kbd>Esc</kbd></span></div>
            <div className="help-row"><span>Fit view to diagram</span><span className="help-keys"><kbd>⇧</kbd><kbd>1</kbd></span></div>
            <div className="help-row"><span>Read-only review</span><span className="help-keys"><kbd>⇧</kbd><kbd>2</kbd></span></div>
            <div className="help-row"><span>Toggle the code pane</span><span className="help-keys"><kbd>⌘/Ctrl</kbd><kbd>/</kbd></span></div>
            {/* the same hint Settings → Shortcuts shows on this row, so the two
                surfaces carry the same information (item 4), not just the same
                labels */}
            <div className="help-row"><span>Nudge selection<span className="help-hint">1px per keypress, 10px with ⇧</span></span><span className="help-keys"><kbd>←↑↓→</kbd></span></div>
            <div className="help-row"><span>Collapse / expand both panels</span><span className="help-keys"><kbd>⌘/Ctrl</kbd><kbd>⌃</kbd><kbd>⇧</kbd><kbd>{'\\'}</kbd></span></div>
            <div className="help-row"><span>Toggle left panel</span><span className="help-keys"><kbd>⌘/Ctrl</kbd><kbd>⌃</kbd><kbd>⇧</kbd><kbd>[</kbd></span></div>
            <div className="help-row"><span>Toggle right panel</span><span className="help-keys"><kbd>⌘/Ctrl</kbd><kbd>⌃</kbd><kbd>⇧</kbd><kbd>]</kbd></span></div>
            <div className="help-group">Mouse &amp; trackpad</div>
            <div className="help-row"><span>Insert node</span><span className="gesture"><span className="gesture-token">double-click canvas</span></span></div>
            <div className="help-row"><span>Connect nodes</span><span className="gesture"><span className="gesture-token">drag from a node edge</span></span></div>
            <div className="help-row"><span>Edit a connection</span><span className="gesture"><span className="gesture-token">click the edge</span></span></div>
            <div className="help-row"><span>Select multiple</span><span className="gesture"><span className="gesture-token">⌘/Ctrl + click</span></span></div>
            <div className="help-row"><span>Rename connection</span><span className="gesture"><span className="gesture-token">double-click the label</span></span></div>
          </div>
        )}
  </>
}
