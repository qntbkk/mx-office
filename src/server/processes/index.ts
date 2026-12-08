// 🔀 The Processes tab's server side (shared/processes.ts): the toolkit's process model where the Documents page
// reads it ("main": origin's default branch, or the folder when there's no remote), its wireframes matched to pages
// by the toolkit's rule, the questions and assumptions pinned to steps (process-map/'s pins), and each step checked
// against the app's model at the same commit (./built.ts, from model/units.ts). Read-only; asked for only when the
// tab is shown; an answer is kept per commit (a folder's per model file version), so asking again costs nothing.

import { open, readdir, readFile, stat } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../office/context.js';
import type { Floor } from '../floor.js';
import { sourceOf } from '../deliverables/index.js';
import { blobOnBranch, headOf, treeAt } from '../deliverables/git.js';
import { placeOf, placeKey, type Place } from '../process-map/read.js';
import { pinsAt } from '../process-map/index.js';
import { modelOf } from '../model/index.js';
import type { CommitModel } from '../model/units.js';
import { list, str, strings } from '../model/bson.js';
import { docsOfUnits } from '../app-explorer/business.js';
import { insideCheckout } from '../changes.js';
import { overlay, patternOf, wireframeCards, type AppFacts } from './built.js';
import { deriveProcesses, type DeriveInput, type NavItem } from './derive.js';
import type { BsonDoc } from '../model/bson.js';
import { textOf } from '../app-explorer/business.js';
import { countPins, shortName, parseProcessModel, PROCESS_MODEL_GLOBS, wireframeIndex, wireframesDirOf, WIREFRAME_DIRS, type ProcessesView, type WireframeFile, type WireframesView } from '../../shared/processes.js';

const MODEL_MAX = 4 * 1024 * 1024;
const WF_MAX = 300;
const WF_HEAD = 64 * 1024;
const TSV_MAX = 256 * 1024;
const KEPT = 40;

/** A file at a place: its text (at most `max` bytes), or undefined. */
async function textAt(place: Place, rel: string, max: number): Promise<string | undefined> {
  if ('dir' in place) {
    const abs = await insideCheckout(place.dir, rel);
    if (!abs) return undefined;
    try {
      const s = await stat(abs);
      if (!s.isFile() || s.size > max) return undefined;
      return await readFile(abs, 'utf8');
    } catch {
      return undefined;
    }
  }
  return (await blobOnBranch(place.repo, place.sha, rel, max))?.toString('utf8');
}

/** The start of a file at a place (a wireframe's tags are near the top). */
async function headAt(place: Place, rel: string): Promise<string | undefined> {
  if ('dir' in place) {
    const abs = await insideCheckout(place.dir, rel);
    if (!abs) return undefined;
    try {
      const fh = await open(abs, 'r');
      try {
        const buf = Buffer.alloc(WF_HEAD);
        const { bytesRead } = await fh.read(buf, 0, WF_HEAD, 0);
        return buf.subarray(0, bytesRead).toString('utf8');
      } finally {
        await fh.close();
      }
    } catch {
      return undefined;
    }
  }
  // git can't read part of a blob; wireframes are small, and a big one is cut.
  return (await blobOnBranch(place.repo, place.sha, rel, 4 * 1024 * 1024))?.subarray(0, WF_HEAD).toString('utf8');
}

/** The files a model and its wireframes can be among: a folder's design folders, or every file of the commit. */
async function filesAt(place: Place): Promise<string[]> {
  if ('dir' in place) {
    const out: string[] = [];
    const walk = async (rel: string, depth: number) => {
      let names: Dirent[] = [];
      try {
        names = await readdir(path.join(place.dir, rel), { withFileTypes: true });
      } catch {
        return;
      }
      for (const n of names) {
        const r = rel ? `${rel}/${n.name}` : n.name;
        if (n.isDirectory() && depth > 0) await walk(r, depth - 1);
        else if (n.isFile()) out.push(r);
      }
    };
    await walk('design', 1);
    let analysis: string[] = [];
    try {
      analysis = (await readdir(path.join(place.dir, 'analysis'), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch {
      // no analysis folder
    }
    for (const a of analysis.slice(0, 20)) await walk(`analysis/${a}/design`, 1);
    return out;
  }
  return (await treeAt(place.repo, place.sha)).map((t) => t.path);
}

const globRe = (g: string) => new RegExp(`^${g.replace(/[.]/g, '\\.').replace(/\*/g, '[^/]+')}$`);

/** What the overlay needs from a commit's units: pages and flows with their roles, user roles, add-on modules. */
export async function appFactsOf(cm: CommitModel, flowWanted: (qn: string) => boolean = () => true): Promise<AppFacts> {
  const pages = new Map<string, string[]>();
  const flows = new Map<string, string[]>();
  const userRoles = new Map<string, string[]>();
  const wanted = [...cm.ix.units.values()].filter((u) => (u.qn && (u.type === 'Forms$Page' || u.type === 'Microflows$Microflow' || u.type === 'Microflows$Nanoflow')) || u.type === 'Security$ProjectSecurity');
  for (const u of wanted) {
    const key = `${u.type}\0${u.hash}`;
    let roles = rolesKept.get(key);
    if (u.type === 'Security$ProjectSecurity') {
      const sec = await cm.ix.read(u.id);
      for (const r of list(sec?.UserRoles)) if (str(r.Name)) userRoles.set(str(r.Name), strings(r.ModuleRoles));
      continue;
    }
    if (u.type !== 'Forms$Page' && !flowWanted(u.qn!)) {
      flows.set(u.qn!, []);
      continue;
    }
    if (!roles || !u.hash) {
      const d = await cm.ix.read(u.id);
      roles = strings(d?.AllowedModuleRoles);
      if (u.hash) rolesKept.set(key, roles), bound(rolesKept, 50_000);
    }
    (u.type === 'Forms$Page' ? pages : flows).set(u.qn!, roles);
  }
  const addons = new Set<string>();
  try {
    const { docs } = await docsOfUnits(cm);
    for (const [name, m] of docs.modules) if (m.addon) addons.add(name);
  } catch {
    // add-on modules unknown: their pages count like the app's own
  }
  return { pages, flows, userRoles, addons };
}

const rolesKept = new Map<string, string[]>();
function bound<K, V>(m: Map<K, V>, max: number) {
  while (m.size > max) m.delete(m.keys().next().value!);
}

interface Both {
  view: ProcessesView;
  wireframes: WireframesView;
}

const kept = new Map<string, Promise<Both>>();

/** The project's processes and wireframes, read once per commit (a folder: per HEAD, model version and file count). */
async function bothOf(ctx: Ctx, floor: Floor): Promise<Both> {
  const src = await sourceOf(ctx, floor, 'main');
  const place = src ? await placeOf(src) : undefined;
  if (!place) return emptyBoth('main', 'The office couldn’t read the project’s main branch');
  const where = 'dir' in place ? 'the project folder' : src && 'branch' in src ? src.branch : 'main';
  const paths = await filesAt(place);
  const modelPath = PROCESS_MODEL_GLOBS.flatMap((g) => paths.filter((p) => globRe(g).test(p)))[0];
  // A folder: kept by the model file's version and HEAD; a commit: by its sha.
  let key = placeKey(place);
  if ('dir' in place) {
    const head = (await headOf(place.dir)) ?? '';
    let mt = '';
    try {
      mt = modelPath ? String((await stat(path.join(place.dir, modelPath))).mtimeMs) : '';
    } catch {
      // gone meanwhile
    }
    key += `\0${head}\0${mt}\0${paths.length}`;
  }
  key = `${floor.id}\0${key}`;
  let p = kept.get(key);
  if (!p) {
    p = build(ctx, floor, place, where, paths, modelPath).catch((err: Error) => emptyBoth(where, `Couldn’t read the processes: ${err.message.slice(0, 200)}`));
    kept.set(key, p);
    bound(kept, KEPT);
    // A failure isn't kept: it may pass next time.
    void p.then((v) => {
      if (!v.wireframes.built.ok && /couldn’t read/i.test(v.wireframes.built.why)) kept.delete(key);
    });
  }
  return p;
}

/** The project's processes view, as the tab shows it. Never throws: what went wrong is under `problems` or `built`. */
export async function processesView(ctx: Ctx, floor: Floor): Promise<ProcessesView> {
  return (await bothOf(ctx, floor)).view;
}

/** The project's wireframes beside the app's pages, as the Design gallery shows them. Never throws. */
export async function wireframesView(ctx: Ctx, floor: Floor): Promise<WireframesView> {
  return (await bothOf(ctx, floor)).wireframes;
}

function empty(where: string, why?: string): ProcessesView {
  return { where, lanes: [], processes: [], standalone: [], pins: [], roles: [], built: { ok: false, why: why ?? 'No process model' }, problems: [] };
}
function emptyBoth(where: string, why: string): Both {
  return { view: empty(where, why), wireframes: { where, cards: [], noWireframe: [], roles: [], built: { ok: false, why }, problems: [] } };
}

/** The wireframes folder when no model names one: the first of the usual places that has a wireframe. */
const defaultWireframesDir = (paths: string[]): string | undefined =>
  WIREFRAME_DIRS.flatMap((g) => paths.filter((p) => globRe(`${g}/*.html`).test(p)).map((p) => p.slice(0, p.lastIndexOf('/'))))[0];

async function build(ctx: Ctx, floor: Floor, place: Place, where: string, paths: string[], modelPath: string | undefined): Promise<Both> {
  const commit = 'dir' in place ? await headOf(place.dir) : place.sha;
  const view: ProcessesView = { ...empty(where, 'No process model'), ...(commit ? { commit } : {}) };
  const problems: string[] = [];
  let raw: unknown;
  if (modelPath) {
    view.modelPath = modelPath;
    const text = await textAt(place, modelPath, MODEL_MAX);
    if (text === undefined) problems.push(`${modelPath} couldn’t be read (too big, or gone)`);
    else
      try {
        raw = JSON.parse(text.replace(/^﻿/, ''));
      } catch {
        problems.push(`${modelPath} isn’t valid JSON`);
      }
  }
  // Wireframes: beside the model, unless the model names its folder; with no (readable) model, the usual places.
  const named = raw && typeof (raw as { wireframes?: unknown }).wireframes === 'string' ? (raw as { wireframes: string }).wireframes : undefined;
  const wfDir = modelPath && raw !== undefined ? wireframesDirOf(modelPath, named) : defaultWireframesDir(paths);
  const wfPaths = wfDir ? paths.filter((p) => p.startsWith(`${wfDir}/`) && !p.slice(wfDir.length + 1).includes('/') && /\.html$/i.test(p)).slice(0, WF_MAX) : [];
  const heads: WireframeFile[] = (await Promise.all(wfPaths.map(async (p) => ({ path: p, head: (await headAt(place, p)) ?? '' })))).filter((f) => f.head);
  const tsv = wfDir && paths.includes(`${wfDir}/PAGE-MAP.tsv`) ? await textAt(place, `${wfDir}/PAGE-MAP.tsv`, TSV_MAX) : undefined;
  const wf = wireframeIndex(heads, tsv);
  if (raw !== undefined) {
    const parsed = parseProcessModel(raw, wf);
    Object.assign(view, { ...(parsed.app ? { app: parsed.app } : {}), lanes: parsed.lanes, processes: parsed.processes, standalone: parsed.standalone });
    problems.push(...parsed.problems);
    try {
      view.pins = await pinsAt(place, modelPath!.replace(/process-model\.json$/, 'process-map.html'));
      countPins(view.processes, view.pins);
    } catch {
      // no pins
    }
  }
  view.problems = [...problems, ...wf.warnings].slice(0, 60);
  const wireframes: WireframesView = { where, ...(commit ? { commit } : {}), ...(wfDir ? { dir: wfDir } : {}), cards: [], noWireframe: [], roles: [], built: { ok: false, why: '' }, problems: [...wf.warnings] };
  let app: AppFacts | undefined;
  let cm: CommitModel | null = null;
  let why = '';
  if (!commit) why = 'The project folder has no commit to read the app from';
  else
    try {
      cm = await modelOf(ctx).units.commit(floor.dir, commit);
      if (!cm) why = 'The app’s model couldn’t be read at this commit (no .mpr, or this machine’s Node can’t read it)';
      else {
        const flowNames = view.processes.flatMap((p) => p.steps.flatMap((s) => s.actions));
        const shorts = new Set(flowNames.map(shortName));
        const patterns = flowNames.map(patternOf).filter((r): r is RegExp => !!r);
        const wanted = (qn: string) => shorts.has(shortName(qn)) || shorts.has(qn) || patterns.some((r) => r.test(shortName(qn)));
        app = await appFactsOf(cm, wanted);
      }
    } catch (err) {
      why = `Couldn’t read the app’s model: ${(err as Error).message.slice(0, 200)}`;
    }
  // No process map: the processes the app's navigation leads to, each screen on its wireframe.
  if (app && cm && !modelPath) {
    try {
      const d = await deriveProcesses({ ...(await navigationOf(cm, app)), app });
      if (d.processes.length) {
        view.derived = true;
        view.lanes = d.lanes;
        view.processes = d.processes;
        for (const p of d.processes) for (const st of p.steps) if (st.page) { const w = wf.resolve(st.page); if (w) st.wireframe = w; }
      }
    } catch (err) {
      view.problems.push(`Couldn’t derive the processes from the app: ${(err as Error).message.slice(0, 200)}`);
    }
  }
  if (app) {
    view.roles = overlay(view.lanes, view.processes, app);
    if (view.processes.length && !view.derived) {
      if (!view.roles.length) view.problems.push('The app has no user roles (no project security): who can open what isn’t checked');
      const unmatched = view.lanes.filter((l) => l.kind === 'role' && !l.userRole).map((l) => l.label);
      if (unmatched.length && view.roles.length) view.problems.push(`No user role in the app is called ${unmatched.join(', ')}: name the lane like the role to check who can open what`);
    }
    if (raw !== undefined || view.derived) view.built = { ok: true };
    wireframes.built = { ok: true };
    wireframes.roles = [...app.userRoles.keys()];
  } else {
    if (raw !== undefined) view.built = { ok: false, why };
    wireframes.built = { ok: false, why };
  }
  Object.assign(wireframes, wireframeCards(wf, view.lanes, view.processes, app));
  return { view, wireframes };
}

// ---------- what derive.ts reads ----------

const NAV_TYPES = new Set(['Navigation$NavigationDocument', 'Menus$MenuDocument']);
const DOC_TYPES = new Set(['Forms$Page', 'Microflows$Microflow', 'Microflows$Nanoflow']);
const docKept = new Map<string, { refs: string[]; title?: string }>();

/** Every string in a document, depth first (the names of what it refers to are strings). */
function stringsIn(v: unknown, out: string[], depth = 0): void {
  if (depth > 60) return;
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) stringsIn(x, out, depth + 1);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) stringsIn(x, out, depth + 1);
}

/** The app's navigation (profiles' home pages and menus, menu documents) and a reader of what a page or flow refers to. */
export async function navigationOf(cm: CommitModel, app: AppFacts): Promise<Omit<DeriveInput, 'app'>> {
  const known = (qn: string) => app.pages.has(qn) || app.flows.has(qn);
  const targets = (v: unknown) => {
    const out: string[] = [];
    stringsIn(v, out);
    return [...new Set(out.filter(known))];
  };
  const item = (d: BsonDoc): NavItem => ({ caption: textOf(d.Caption) ?? '', targets: targets(d.Action), children: list(d.Items).map(item) });
  const menus: NavItem[] = [];
  const later: NavItem[] = [];
  const homes: DeriveInput['homes'] = [];
  const byQn = new Map<string, { id: string; hash?: string; type: string }>();
  for (const u of cm.ix.units.values()) {
    if (u.qn && DOC_TYPES.has(u.type)) byQn.set(u.qn, u);
    if (!NAV_TYPES.has(u.type)) continue;
    const d = await cm.ix.read(u.id);
    if (u.type === 'Menus$MenuDocument') {
      later.push(...list(d?.Items).map(item));
      continue;
    }
    for (const p of list(d?.Profiles)) {
      const home = p.HomePage as BsonDoc | undefined;
      const t = str(home?.Page) || str(home?.Microflow);
      if (known(t)) homes.push({ target: t });
      for (const hi of list(p.HomeItems)) {
        const ht = str(hi.Page) || str(hi.Microflow);
        if (known(ht)) homes.push({ target: ht, ...(str(hi.UserRole) ? { role: str(hi.UserRole) } : {}) });
      }
      menus.push(...list((p.Menu as BsonDoc | undefined)?.Items).map(item));
    }
  }
  const doc = async (qn: string) => {
    const u = byQn.get(qn);
    if (!u) return { refs: [] };
    const key = `${u.type}\0${u.hash ?? u.id}`;
    let got = u.hash ? docKept.get(key) : undefined;
    if (!got) {
      const d = await cm.ix.read(u.id);
      const all: string[] = [];
      stringsIn(d, all);
      const title = u.type === 'Forms$Page' ? textOf(d?.Title) : undefined;
      got = { refs: [...new Set(all.filter((x) => x !== qn && known(x)))], ...(title ? { title } : {}) };
      if (u.hash) docKept.set(key, got), bound(docKept, 20_000);
    }
    return got;
  };
  return { menus: [...menus, ...later], homes, refs: async (qn) => (await doc(qn)).refs, titleOf: async (qn) => (await doc(qn)).title };
}
