/* useModalFocus.ts — THE ONE MODAL FOCUS TRAP (PACK-4A, 2026-12-10).
 *
 * Extracted verbatim from BoardDialog.tsx's document-capture listener
 * (Escape in capture phase + stopPropagation, Tab cycle inside the card,
 * autofocus on open, focus restore on close) and applied to ShareDialog
 * and ExportModal, whose overlay is now viewport-anchored (fixed) — a
 * modal that bounds itself to the canvas column lets the page behind it
 * be clicked and mutated (measured: a double-click in the library
 * inserted a node while Share was open).
 *
 * BoardDialog still owns its own copy of this behaviour: it works, and
 * its file sits close to its size cap. Unifying it onto this hook is a
 * follow-up round, not this one.
 *
 * Contract:
 *   open          — binds the listeners and runs the open/close edges
 *   cardRef       — the dialog card; Tab cycles inside it, and the
 *                   autofocus lands on its first focusable element (the
 *                   fallback is the card itself, which the caller gives
 *                   tabIndex={-1})
 *   returnFocusTo — on close, focus returns to the trigger
 *   onEscape      — Escape runs this after preventDefault + stopPropagation
 */
import {useEffect, useRef, type RefObject} from 'react';
import {FOCUSABLE} from './Settings';

type Args = {
  open: boolean;
  cardRef: RefObject<HTMLElement | null>;
  returnFocusTo?: RefObject<HTMLElement | null>;
  onEscape: () => void;
};

export function useModalFocus({open, cardRef, returnFocusTo, onEscape}: Args): void {
  /* the listener reads refs, never its own deps, so it binds once per open
   * and cannot be churned mid-event by a re-render (the MODAL-DOORS failure
   * mode: a trusted Escape reached window and the dialog stayed open). */
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;

  /* BoardDialog's capture listener, verbatim: Escape must never leak to
   * App's own global keydown branch, and Tab must never leave the card. */
  useEffect(() => {
    if (!open) return;
    const onDocKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        escapeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const card = cardRef.current;
      if (!card) return;
      const els = Array.from(card.querySelectorAll<HTMLElement>(FOCUSABLE))
        .filter(el => el.offsetParent !== null || el === document.activeElement);
      if (!els.length) return;
      const first = els[0];
      const last = els[els.length - 1];
      const active = document.activeElement as HTMLElement | null;
      const inside = active ? card.contains(active) : false;
      if (e.shiftKey) {
        if (!inside || active === first) { e.preventDefault(); last.focus(); }
      } else if (!inside || active === last) {
        e.preventDefault(); first.focus();
      }
    };
    document.addEventListener('keydown', onDocKey, true);
    return () => document.removeEventListener('keydown', onDocKey, true);
  }, [open, cardRef]);

  /* Autofocus once the card is painted (the dialogs' 30ms settle — the
   * first focusable owns the entry; the card itself covers a dialog with
   * no focusable child). */
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => {
      const card = cardRef.current;
      const first = card?.querySelector<HTMLElement>(FOCUSABLE);
      if (first && first.offsetParent !== null) first.focus();
      else card?.focus();
    }, 30);
    return () => window.clearTimeout(t);
  }, [open, cardRef]);

  /* Focus restore. The dialogs stay MOUNTED while closed (ModalMounts keeps
   * them in the tree; only their body returns null), so the restore fires on
   * the open -> false EDGE — BoardDialog's unmount form cannot apply here. */
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) returnFocusTo?.current?.focus();
    wasOpen.current = open;
  }, [open, returnFocusTo]);
}
