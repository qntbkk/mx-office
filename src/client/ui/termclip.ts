import type { Terminal } from '@xterm/xterm';
import { IS_MAC } from './termkeys';

/** The parts of a key event the terminal's clipboard keys depend on. */
export type ClipKeyEvent = Pick<KeyboardEvent, 'type' | 'key' | 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey' | 'isComposing'>;

/** The clipboard keys in a line, for a terminal's tooltips: this computer's, as clipKey reads them. */
export const CLIP_HINT = IS_MAC ? '⌘C copies a selection · ⌘V pastes' : 'Ctrl+C copies a selection · Ctrl+V pastes';

/** What a clipboard key does in the terminal: copy the selection, paste, or send Ctrl+C to the program. */
export type ClipAction = 'copy' | 'paste' | 'interrupt';

/** A letter key, by the letter or, on a keyboard where it types no ASCII letter (Cyrillic, Greek), by its place. */
function letter(e: ClipKeyEvent, ch: string): boolean {
  return e.key.toLowerCase() === ch || (e.code === `Key${ch.toUpperCase()}` && !/^[ -~]$/.test(e.key));
}

/**
 * The clipboard keys of Windows Terminal and VS Code's terminal, off a Mac. xterm.js sends every
 * Ctrl+letter to the program and cancels the key, so the browser never copies or pastes: Ctrl+C was
 * always an interrupt and Ctrl+V typed ^V. On a Mac ⌘C / ⌘V already copy and paste and Ctrl+C stays
 * the interrupt, so nothing changes there (undefined).
 *
 * - Ctrl+C → 'copy' with a selection, 'interrupt' (^C, as before) without
 * - Ctrl+Shift+C, Ctrl+Insert → 'copy' (Ctrl+Shift+C would open the browser's inspector otherwise)
 * - Ctrl+V, Ctrl+Shift+V, Shift+Insert → 'paste'
 *
 * Only a keydown counts (xterm asks about the keyup and keypress too), and not while an IME composes.
 */
export function clipKey(e: ClipKeyEvent, { hasSelection, mac = IS_MAC }: { hasSelection: boolean; mac?: boolean }): ClipAction | undefined {
  if (mac || e.type !== 'keydown' || e.isComposing || e.altKey || e.metaKey) return undefined;
  if (e.key === 'Insert') {
    if (e.shiftKey && !e.ctrlKey) return 'paste';
    if (e.ctrlKey && !e.shiftKey) return hasSelection ? 'copy' : undefined;
    return undefined;
  }
  if (!e.ctrlKey) return undefined;
  if (letter(e, 'c')) return e.shiftKey || hasSelection ? 'copy' : 'interrupt';
  if (letter(e, 'v')) return 'paste';
  return undefined;
}

/**
 * Copies the terminal's selection itself, for Ctrl+Shift+C, which the browser doesn't copy on: the
 * clipboard API, or where the page isn't a secure context (the office over plain http on a LAN) or
 * the API says no, the browser's copy command, which xterm's own copy handler answers from its textarea.
 */
function copySelection(term: Terminal) {
  const text = term.getSelection();
  const viaCommand = () => {
    term.textarea?.focus();
    document.execCommand('copy');
  };
  if (globalThis.isSecureContext && navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(
      () => term.clearSelection(),
      () => (viaCommand(), term.clearSelection()),
    );
  } else {
    viaCommand();
    term.clearSelection();
  }
}

/**
 * Does what clipKey says for a terminal's custom key handler; true when the key was the clipboard's
 * and the handler returns false. A copy or a paste goes back to the browser without preventDefault,
 * so it fires 'copy' / 'paste' and xterm's own handlers copy the selection or paste the text once
 * (bracketed when the program asks; a screenshot on the clipboard goes up as a file first, through
 * the terminal's term-drops.ts listener, so a terminal that takes Ctrl+V here needs one). The
 * selection is cleared only after the copy has read it. A read-only terminal (`readOnly`) copies and
 * nothing else: Ctrl+V and Ctrl+C with nothing selected go on to xterm.
 */
export function terminalClipKey(term: Terminal, e: KeyboardEvent, { readOnly = false, mac = IS_MAC }: { readOnly?: boolean; mac?: boolean } = {}): boolean {
  const action = clipKey(e, { hasSelection: term.hasSelection(), mac });
  if (action === 'copy') {
    e.stopPropagation();
    if (e.shiftKey && e.key !== 'Insert') {
      e.preventDefault();
      if (term.hasSelection()) copySelection(term);
    } else {
      setTimeout(() => term.clearSelection());
    }
    return true;
  }
  if (action === 'paste' && !readOnly) {
    e.stopPropagation();
    return true;
  }
  return false;
}
