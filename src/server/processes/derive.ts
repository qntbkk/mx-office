// "Derived from the app" for the Processes tab, when a project has no process map: from the app's model alone, one
// process per top-level menu item (and one for the home pages), each the screens the item opens and the screens
// those lead to, a few deep; a microflow or nanoflow is drawn between two screens only where it shows the next one
// (itself or through the flows it calls), and the rest a screen calls are listed as its microflows. Who may take part: the user roles that may
// open the item's pages. It shows what the app can do per role, not the business process: no decisions, no
// handoffs between roles (the page says so). Pure over plain inputs (the reading is ./index.ts), so the tests hand
// it plain objects.

import type { ProcLane, ProcProcess, ProcStep } from '../../shared/processes.js';
import { shortName } from '../../shared/processes.js';
import type { AppFacts } from './built.js';

/** A menu item: its caption, the pages and flows its action opens or runs, its sub-items. */
export interface NavItem {
  caption: string;
  targets: string[];
  children: NavItem[];
}

export interface DeriveInput {
  /** Top-level menu items: the navigation profiles' first, then the menu documents'. */
  menus: NavItem[];
  /** Home pages: a user role's own, or (no role) everyone else's. */
  homes: { role?: string; target: string }[];
  /** A page's title, when it has one. */
  titleOf: (qn: string) => Promise<string | undefined>;
  app: AppFacts;
  /** The pages, microflows and nanoflows a page or flow refers to, in the order they appear in it. */
  refs: (qn: string) => Promise<string[]>;
}

export const DERIVED_LANES: readonly ProcLane[] = [
  { id: 'screens', label: 'Screens', kind: 'role' },
  { id: 'logic', label: 'App logic', kind: 'system' },
];

const MAX_PROCESSES = 40;
const MAX_STEPS = 16;
/** Screens from an entry. */
const MAX_DEPTH = 3;
/** Sub-microflows looked through for the screen a flow shows. */
const FLOW_HOPS = 3;
/** What one step leads to, at most. */
const FAN_OUT = 6;
const MAX_ENTRIES = 8;

const moduleOf = (qn: string) => qn.slice(0, qn.indexOf('.'));
const can = (allowed: string[], modules: string[]) => allowed.some((m) => modules.includes(m));

export async function deriveProcesses(inp: DeriveInput): Promise<{ lanes: ProcLane[]; processes: ProcProcess[] }> {
  const { app } = inp;
  const isPage = (qn: string) => app.pages.has(qn);
  const isFlow = (qn: string) => app.flows.has(qn);
  const own = (qn: string) => !app.addons.has(moduleOf(qn));
  const rolesFor = (pages: string[]): string[] => [...app.userRoles].filter(([, m]) => pages.some((p) => can(app.pages.get(p) ?? [], m))).map(([r]) => r);
  const processes: ProcProcess[] = [];
  const seen = new Set<string>();
  const ownRefs = async (qn: string) => [...new Set((await inp.refs(qn)).filter((r) => r !== qn && (isPage(r) || isFlow(r)) && own(r)))];
  const viaKept = new Map<string, Promise<string[]>>();
  /** The screens a flow shows, itself or through the flows it calls (a few hops). */
  const pagesVia = (flow: string): Promise<string[]> => {
    let p = viaKept.get(flow);
    if (!p) {
      p = (async () => {
        const pages: string[] = [];
        const seenFlows = new Set([flow]);
        let level = [flow];
        for (let hop = 0; hop < FLOW_HOPS && level.length && pages.length < 4; hop++) {
          const next: string[] = [];
          for (const f of level)
            for (const r of await ownRefs(f)) {
              if (isPage(r)) pages.includes(r) || pages.push(r);
              else if (!seenFlows.has(r)) (seenFlows.add(r), next.push(r));
            }
          level = next.slice(0, 30);
        }
        return pages.slice(0, 4);
      })();
      viaKept.set(flow, p);
    }
    return p;
  };

  async function walk(id: string, title: string, entries: string[], roles?: string[]): Promise<void> {
    const starts = [...new Set(entries.filter((t) => isPage(t) || isFlow(t)))].slice(0, MAX_ENTRIES);
    const sig = [...starts].sort().join('|');
    if (!starts.length || seen.has(sig) || processes.length >= MAX_PROCESSES) return;
    seen.add(sig);
    const steps = new Map<string, ProcStep>();
    let n = 0;
    const add = (qn: string): ProcStep => {
      const page = isPage(qn);
      const s: ProcStep = page
        ? { id: `${id}.${++n}`, lane: 'screens', kind: 'task', title: shortName(qn), page: qn, actions: [], useCases: [], next: [], pins: 0 }
        : { id: `${id}.${++n}`, lane: 'logic', kind: 'system', title: shortName(qn), actions: [qn], useCases: [], next: [], pins: 0 };
      steps.set(qn, s);
      return s;
    };
    const queue: { qn: string; depth: number }[] = starts.map((qn) => (add(qn), { qn, depth: 0 }));
    const link = (from: ProcStep, to: ProcStep) => {
      if (from !== to && !from.next.some((x) => x.to === to.id)) from.next.push({ to: to.id });
    };
    while (queue.length) {
      const { qn, depth } = queue.shift()!;
      const from = steps.get(qn)!;
      const refs = await ownRefs(qn);
      // A screen: the flows it calls are its microflows; a flow is drawn only where it leads to another screen.
      if (isPage(qn)) from.actions = refs.filter(isFlow).slice(0, 12);
      const leads: { via?: string; page: string }[] = [];
      for (const r of refs) {
        if (isPage(r)) leads.push({ page: r });
        else for (const p of await pagesVia(r)) leads.push(isPage(qn) ? { via: r, page: p } : { page: p });
      }
      const unique = leads.filter((l, i) => leads.findIndex((x) => x.page === l.page) === i);
      let shown = 0;
      for (const l of unique) {
        if (shown >= FAN_OUT) break;
        let to = steps.get(l.page);
        const room = MAX_STEPS - steps.size;
        if (!to && (depth + 1 > MAX_DEPTH || room < 1)) continue;
        // The flow first, so the layout reads it as leading to the screen (rows follow the order steps are added).
        const via = l.via ? (steps.get(l.via) ?? (room >= (to ? 1 : 2) ? add(l.via) : undefined)) : undefined;
        if (!to) {
          to = add(l.page);
          queue.push({ qn: l.page, depth: depth + 1 });
        }
        if (via) (link(from, via), link(via, to));
        else link(from, to);
        shown++;
      }
      if (unique.length > shown) from.does = `Also leads to ${unique.length - shown} more ${unique.length - shown === 1 ? 'screen' : 'screens'} not drawn here`;
    }
    const pages = [...steps.keys()].filter(isPage);
    for (const p of pages) steps.get(p)!.title = (await inp.titleOf(p)) ?? shortName(p);
    processes.push({ id, title, steps: [...steps.values()], roles: roles ?? rolesFor(starts.filter(isPage).length ? starts.filter(isPage) : pages) });
  }

  // Home: each role's own home page, and the default for the roles without one.
  if (inp.homes.length) {
    const withOwn = new Set(inp.homes.filter((h) => h.role).map((h) => h.role!));
    const roles = [...app.userRoles.keys()].filter((r) => withOwn.has(r) || inp.homes.some((h) => !h.role));
    await walk('home', 'Home', inp.homes.map((h) => h.target), roles);
  }
  let i = 0;
  for (const m of inp.menus) {
    const entries = m.targets.length ? m.targets : m.children.flatMap((c) => (c.targets.length ? c.targets : c.children.flatMap((g) => g.targets)));
    await walk(`nav${++i}`, m.caption || (entries[0] ? shortName(entries[0]) : `Menu item ${i}`), entries);
  }
  return { lanes: DERIVED_LANES.map((l) => ({ ...l })), processes };
}
