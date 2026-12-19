// Who's here and what's in the room, as a list of buttons: the 3D view for a keyboard or a screen reader.
// It sits after the canvas, out of sight until something in it has focus; Tab reaches it. Each person's
// button says how they are and where they sit, lights them up in the scene while it has focus, opens
// their terminal on Enter (as clicking them does) and their menu on Shift+F10 or the menu key; each
// thing's button does what clicking it does (pixel/hotspots.ts). Built again only when what it says
// changed, keeping the focus where it was; and a window or menu opened from a button gives the focus back
// to it (by its id, so a list built again meanwhile is no matter) when it closes by ✕, Esc or a pick.

import type { WorkerInfo } from '../../shared/protocol';
import { DESK_BY_ID } from '../../shared/layout';
import { h, modalOpen, onModalChange } from '../ui/dom';
import type { Hotspot } from '../pixel/hotspots';
import { STATUS_COLOR, STATUS_WORDS, statusOf, type Standing } from './status';

export interface ListActions {
  open(id: string): void;
  /** A worker's menu, beside its button; `closed` once it's gone. */
  menu(id: string, at: HTMLElement, closed: () => void): void;
  /** The person whose button has the focus (null: none). */
  focus(id: string | null): void;
  use(spot: Hotspot): void;
}

export interface OfficeList {
  sync(workers: Iterable<WorkerInfo>, things: Hotspot[]): void;
}

/** Blocked and waiting on you first, then working, then idle; by name within each. */
const ORDER: Standing[] = ['blocked', 'waiting', 'working', 'idle'];

/** What a person's button says: who, how they are, where. */
export function personLine(w: WorkerInfo): string {
  return [w.name, STATUS_WORDS[statusOf(w)], DESK_BY_ID.get(w.deskId)?.label].filter(Boolean).join(' · ');
}

export function officeList(people: HTMLElement, room: HTMLElement, a: ListActions): OfficeList {
  let said = '';
  /** Fills `ul` from `items`, the button with the focus before it (by data-id) given it back. */
  function fill(ul: HTMLElement, items: HTMLElement[]) {
    const had = ul.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.id : undefined;
    ul.replaceChildren(...items.map((b) => h('li', {}, b)));
    if (had) ul.querySelector<HTMLElement>(`[data-id="${CSS.escape(had)}"]`)?.focus();
  }
  /** The button (its data-id) the open window or menu came from, for the focus to go back to. */
  let opener: string | undefined;
  /** Gives the opener's button (as the list is now) the focus back, unless something else has taken it. */
  function refocus() {
    const was = opener;
    opener = undefined;
    const now = document.activeElement;
    if (!was || (now && now !== document.body)) return;
    for (const ul of [people, room]) ul.querySelector<HTMLElement>(`[data-id="${CSS.escape(was)}"]`)?.focus();
  }
  // The last window closed; a menu gone with no window after it (Esc, or an item that opened none).
  onModalChange((open) => open || refocus());
  const menuClosed = () => setTimeout(() => modalOpen() || refocus());
  // Pointing elsewhere (not in a window or the menu) is moving on: the focus stays where that puts it.
  addEventListener('pointerdown', (e) => (e.target as Element).closest?.('#modal-root, .px-menu') || (opener = undefined), true);
  const from = (id: string, run: () => void) => ((opener = id), run());

  const id = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>('button')?.dataset.id;
  people.addEventListener('focusin', (e) => a.focus(id(e) ?? null));
  people.addEventListener('focusout', () => a.focus(null));
  people.addEventListener('keydown', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    const at = b?.dataset.id;
    if (!at || !(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return;
    e.preventDefault();
    from(at, () => a.menu(at, b, menuClosed));
  });

  return {
    sync(workers, things) {
      const list = [...workers].sort((x, y) => ORDER.indexOf(statusOf(x)) - ORDER.indexOf(statusOf(y)) || x.name.localeCompare(y.name));
      const lines = list.map(personLine);
      const now = `${lines.join('\n')}\n\n${things.map((t) => `${t.id}:${t.title}`).join('\n')}`;
      if (now === said) return;
      said = now;
      fill(
        people,
        list.map((w, i) =>
          h('button.o3d-item', { type: 'button', 'data-id': w.id, title: 'Enter: terminal · Shift+F10: menu', onclick: () => from(w.id, () => a.open(w.id)) }, h('i.o3d-dot', { style: `background: ${STATUS_COLOR[statusOf(w)]}`, 'aria-hidden': 'true' }), lines[i]),
        ),
      );
      if (!list.length) people.replaceChildren(h('li.o3d-none', {}, 'Nobody at work on this floor yet'));
      fill(room, things.map((t) => h('button.o3d-item', { type: 'button', 'data-id': t.id, onclick: () => from(t.id, () => a.use(t)) }, t.action ? `${t.title}: ${t.action}` : t.title)));
    },
  };
}
