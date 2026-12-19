// Files dropped or pasted into a worker's terminal go up to the office's machine (server/drops.ts) and
// the terminal types where they are (shared/drops.ts). Both terminals that take your typing use it: the
// full terminal window (ui/terminal.ts) and the Expert session pane (ui/expert/term.ts), so a screenshot
// pasted with Ctrl+V (termclip.ts leaves the key to the browser) is attached in either.

import { store } from '../state';
import { DROP_MAX_BYTES } from '../../shared/drops';

/** Sends a file dropped or pasted into a worker's terminal to the office; where the office keeps it. */
export async function uploadDrop(workerId: string, f: File): Promise<string> {
  const name = f.name || 'That file';
  if (f.size > DROP_MAX_BYTES) throw new Error(`${name} is too big to drop into a terminal (${DROP_MAX_BYTES / 1024 / 1024} MB at most)`);
  const q = new URLSearchParams({ floor: store.floor ?? '', worker: workerId, name: f.name });
  const res = await fetch(`/api/term/drop?${q}`, { method: 'POST', headers: { 'content-type': f.type || 'application/octet-stream' }, body: f });
  const r = (await res.json().catch(() => ({}))) as { path?: string; error?: string };
  if (!res.ok || !r.path) throw new Error(r.error ?? `${name} could not be dropped into the terminal`);
  return r.path;
}

/**
 * A picture on the clipboard with no text (a screenshot), pasted into `host`, goes to `insert` like a
 * dropped file. Caught on the way down, before xterm would paste it as nothing; a paste with text goes
 * on to xterm as usual, so nothing is pasted twice.
 */
export function onPastedFiles(host: HTMLElement, insert: (files: File[]) => void): void {
  host.addEventListener(
    'paste',
    (e) => {
      const files = [...(e.clipboardData?.files ?? [])];
      if (!files.length || e.clipboardData?.getData('text/plain')) return;
      e.preventDefault();
      e.stopPropagation();
      insert(files);
    },
    true,
  );
}
