// Adding a Mendix Marketplace widget or module to a project (server/marketplace/): an agent asks with
// `office-workers marketplace add` (or the MCP tool), the Project Manager approves it on a Needs-you card,
// and the office, never the agent, downloads it with the office's own Mendix credential (or takes a
// package file the PM picked), checks it, puts it in the requesting agent's branch and commits it as the
// office. The types, the request as an agent sends it, and the package check, written once for the server,
// the page and the tests. Pure.

export type MarketplaceKind = 'widget' | 'module';
export const MARKETPLACE_KINDS: readonly MarketplaceKind[] = ['widget', 'module'];

/** What an agent asks for. */
export interface MarketplaceAsk {
  /** The Marketplace content id (the number in the item's URL, e.g. 235351). */
  id: string;
  /** The version wanted; none means the latest the office can get. */
  version?: string;
  kind: MarketplaceKind;
  /**
   * The package's own name, to check a file against: a widget's id or package name (com.mendix.widget.web.FileUploader),
   * a module's name. Often not the listing title (item "Excel Exporter" holds module XLSReport): when the package says
   * otherwise, the PM confirms it as what it really is in one click and the agent is told the real name.
   */
  name?: string;
  /** What it's for, in a sentence. */
  why?: string;
}

/** What the Marketplace says about the item, when the office could look it up (only with its own Mendix credential). */
export interface MarketplaceInfo {
  /** The listing's title ("Excel Exporter"): not the package's own name. */
  title?: string;
  publisher?: string;
  /** A licence's name, or the link to it (the Marketplace gives only a link). */
  licence?: string;
  /** The latest version's number. */
  latest?: string;
  /** What the Marketplace lists the item as, when that is a widget or a module. */
  kind?: MarketplaceKind;
}

/** A widget package inside a module package (widgets/*.mpk): a module can bring the widgets it needs along. */
export interface BundledWidget {
  name: string;
  version?: string;
  widgetIds: string[];
}

/** What a package file holds (server/marketplace/mpk.ts reads it). */
export interface PackageFacts {
  kind: MarketplaceKind;
  /** A widget's clientModule name, a module's module name. */
  name: string;
  /** A widget's clientModule version; a module package states none (read from its file name when it has one). */
  version?: string;
  /** Where the version came from. */
  versionFrom?: 'package' | 'file name';
  /** A widget's widget ids (com.mendix.widget.web.fileuploader.FileUploader). */
  widgetIds: string[];
  /** A module's bundled widgets (File Uploader 2.6 is a module that brings its widget along). */
  bundled?: BundledWidget[];
  sha256: string;
  bytes: number;
}

/**
 * waiting: approved, the package checked and kept, the agent's app has uncommitted changes: the office tries again
 * every minute and adds it once the app is clean (the agent is told to commit). confirm: the package is a real
 * Mendix package of the right version, kept, but its name or kind isn't what the agent guessed (item 726 holds
 * module XLSReport, not ExcelExporter): one click of the PM's adds it as what it really is, without another
 * download. superseded: the agent (or the PM for it) asked again, corrected, so this one is closed.
 */
export type MarketplaceStatus = 'pending' | 'working' | 'waiting' | 'confirm' | 'added' | 'declined' | 'failed' | 'superseded';

/** Whether a request still needs the Project Manager or the office (its Needs-you card is up). */
export const marketplaceOpen = (s: MarketplaceStatus) => s === 'pending' || s === 'failed' || s === 'working' || s === 'waiting' || s === 'confirm';

/** A package file the PM picked that was refused (kept on the request, the last few, and audited). */
export interface MarketplaceRefusal {
  file: string;
  /** What it really is, when it is a Mendix package at all. */
  kind?: MarketplaceKind;
  name?: string;
  version?: string;
  sha256: string;
  why: string;
  by: string;
  at: number;
}

/**
 * A package the office keeps in its office-wide library (server/marketplace/library.ts): every package it downloaded,
 * or a PM gave it, that passed the package check, kept once (by sha256) so a later project asking for the same item
 * and version gets it from there instead of the internet. `key` is its version, or `sha-<12>` when none is known.
 */
export interface LibraryEntry {
  contentId: string;
  key: string;
  version?: string;
  kind: MarketplaceKind;
  name: string;
  widgetIds: string[];
  bundled?: BundledWidget[];
  /** The listing's title, when the office had looked it up. */
  title?: string;
  /** The kept file's name (mxcli's own download name, or the PM's file name). */
  file: string;
  sha256: string;
  bytes: number;
  source: 'download' | 'file';
  /** Who gave or approved it first (a PM's name, never a token). */
  by: string;
  firstAt: number;
  lastAt: number;
  /** The projects it was used for (their ids), the first one first. */
  projects: string[];
  uses: number;
}

/** GET /api/marketplace/library: the office's package library, newest use first, and its bounds. */
export interface LibraryView {
  admin: boolean;
  entries: (LibraryEntry & { project?: string })[];
  bytes: number;
  maxBytes: number;
}

/** Where a request's package comes (or came) from the office library: for the card ("from the office library, downloaded 18 Dec for …"). */
export interface LibraryNote {
  version?: string;
  source: 'download' | 'file';
  firstAt: number;
  /** The project it was first kept for, by name when the office knows it. */
  project?: string;
  /** The office couldn't ask the Marketplace for the latest version: the newest library copy is used. */
  offline?: boolean;
}

/**
 * The office's mx check after a module install, before the commit (server/marketplace/verify.ts). pass: no errors;
 * errors: errors, none naming a module the app doesn't have (committed, said); unchecked: it couldn't run (said,
 * committed as before); missing never reaches a commit (installed only in the office's copy: failure.needs).
 */
export interface ModelCheckNote {
  status: 'pass' | 'errors' | 'unchecked';
  errors?: number;
  warnings?: number;
  codes?: string[];
  why?: string;
}

export interface MarketplaceRequest extends MarketplaceAsk {
  /** mkt_<base36 time><random>. */
  rid: string;
  floor: string;
  status: MarketplaceStatus;
  /** The agent that asked: its id and name, and the folder and branch it asked from. */
  by: { id: string; name: string };
  folder: string;
  branch?: string;
  at: number;
  info?: MarketplaceInfo;
  /** Set once it was added: how, the package as checked, the commit and the file(s) it put in the project. */
  added?: { how: 'download' | 'file'; pkg: PackageFacts; commit?: string; files: string[]; by: string; at: number; check?: ModelCheckNote; library?: LibraryNote };
  /** Approved and waiting for a clean app (status waiting): since when, how the package came, who approved it, the tries. */
  waiting?: { since: number; how: 'download' | 'file'; by: string; /** The kept package's file name. */ name: string; tries: number; /** The paths in the app that hold it up (the last try's, the first few). */ blocking?: string[]; /** The package came from the office library. */ library?: LibraryNote };
  /**
   * The checked package kept for the PM's one confirm (status confirm): what it really is, how it differs from the
   * request, how it came and the kept file's name (<data>/marketplace/resolved/<rid>/).
   */
  resolved?: { pkg: PackageFacts; what: 'kind' | 'name'; why: string; bundled?: string; how: 'download' | 'file'; name: string; by: string; at: number };
  /** The PM confirmed adding it as what it really is: this package (by sha256), as this kind and name. */
  confirmedAs?: { kind: MarketplaceKind; name: string; /** The package's version, when it states one. */ version?: string; sha256: string; by: string; at: number };
  /**
   * The last failure, as facts. hard: the same item and version gives this same package every time (another
   * version, not a Mendix package), so the office doesn't download it again for this request; told: the agent
   * was told about it.
   */
  failure?: { hard: boolean; why: string; pkg?: PackageFacts; told?: boolean; at: number; /** Modules the install needs first (the mx check after it named them; nothing was committed). */ needs?: string[] };
  /** Set by the view only (never stored): the office library holds the package this request would use. */
  library?: LibraryNote;
  /** Package files the PM picked that were refused, the last few. */
  refusals?: MarketplaceRefusal[];
  /** The corrected request that replaced this one (status superseded). */
  supersededBy?: string;
  /** Why it was declined or failed, in words (never a token). */
  note?: string;
  done?: { by: string; at: number };
}

/** GET /api/marketplace?floor=: the project's requests, newest first, and what the office can do. */
export interface MarketplaceView {
  floor: string;
  admin: boolean;
  /** Whether the office can download from the Marketplace itself (it has a Mendix credential it may use). */
  canDownload: boolean;
  /** Why it can't, when it can't ("this is a test office…", "no Mendix token in Connections"). */
  noDownload?: string;
  requests: MarketplaceRequest[];
}

const ID = /^\d{1,9}$/;
const VERSION = /^\d+(?:\.\d+){0,3}(?:[-+][0-9A-Za-z.-]{1,40})?$/;
const NAME = /^[A-Za-z_][A-Za-z0-9_.-]{0,119}$/;

/** An agent's request, read and checked, or why it won't do. */
export function readMarketplaceAsk(body: unknown): MarketplaceAsk | string {
  const b = (body ?? {}) as Record<string, unknown>;
  const id = typeof b.id === 'number' ? String(b.id) : typeof b.id === 'string' ? b.id.trim() : '';
  if (!ID.test(id)) return 'Give the Marketplace content id: the number in the item’s Marketplace URL (e.g. --id 235351)';
  const kind = b.kind;
  if (kind !== 'widget' && kind !== 'module') return 'Say what it is: --kind widget or --kind module';
  const version = typeof b.version === 'string' && b.version.trim() ? b.version.trim() : undefined;
  if (version !== undefined && !VERSION.test(version)) return `--version is a version number like 2.5.1 (got ${version.slice(0, 40)})`;
  const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim() : undefined;
  if (name !== undefined && !NAME.test(name)) return '--name is the package’s own name: a widget id or package name (com.mendix.widget.web.FileUploader) or a module name';
  const why = typeof b.why === 'string' ? b.why.replace(/\s+/g, ' ').trim().slice(0, 600) : '';
  return { id, kind, ...(version ? { version } : {}), ...(name ? { name } : {}), ...(why ? { why } : {}) };
}

const low = (s: string) => s.toLowerCase();

/**
 * The names a package answers to: its own name, its widget ids, and each widget id's package
 * (com.mendix.widget.web.fileuploader). With `bundled`, a module's bundled widgets' names too: only ever for a
 * widget request (a module that bundles Datagrid must not answer to a request for the Datagrid module).
 */
export function packageNames(p: Pick<PackageFacts, 'name' | 'widgetIds' | 'bundled'>, bundled = false): string[] {
  const out = new Set<string>([low(p.name)]);
  const ids = (w: Pick<PackageFacts, 'name' | 'widgetIds'>) => {
    for (const id of w.widgetIds) {
      out.add(low(id));
      const dot = id.lastIndexOf('.');
      if (dot > 0) out.add(low(id.slice(0, dot)));
    }
  };
  ids(p);
  if (bundled) for (const w of p.bundled ?? []) (out.add(low(w.name)), ids(w));
  return [...out];
}

/**
 * Why package `p` isn't what request `r` asked for. hard: never usable for it (another version: the request
 * named one, the package states another); soft: a real package, only named or kinded otherwise than the agent
 * guessed (a listing title for a module name, a widget that now comes as a module), usable after one confirm.
 * `bundled`: the widget the request named, found inside this module package.
 */
export interface PackageMismatch {
  hard: boolean;
  what: 'kind' | 'name' | 'version';
  why: string;
  bundled?: string;
}

/**
 * Whether package `p` is what request `r` asked for: its version when the request gave one (a module package
 * states no version of its own: its file name's is checked when it has one, else the version is left
 * unconfirmed, said so on the card, never refused for it), the same kind, and its name when the request gave
 * one. A widget request is answered by a module that bundles that widget only as a soft mismatch (adding a
 * module rewrites the model: the PM confirms). Undefined when it is.
 */
export function packageMismatch(p: PackageFacts, r: Pick<MarketplaceAsk, 'kind' | 'name' | 'version'>): PackageMismatch | undefined {
  const widgetIn = r.kind === 'widget' && p.kind === 'module' && r.name ? (p.bundled ?? []).find((w) => packageNames(w).includes(low(r.name!))) : undefined;
  const versions = [p.version, widgetIn?.version].filter(Boolean);
  if (r.version && versions.length && !versions.includes(r.version))
    return { hard: true, what: 'version', why: `This package is version ${p.version ?? widgetIn?.version}${p.version && p.versionFrom === 'file name' ? ' (by its file name)' : ''}, and the request is for ${r.version}` };
  if (widgetIn) return { hard: false, what: 'kind', bundled: widgetIn.widgetIds[0] ?? widgetIn.name, why: `This is a module package (${p.name}) that bundles the widget ${widgetIn.widgetIds[0] ?? widgetIn.name}, and the request is for a widget` };
  if (p.kind !== r.kind) return { hard: false, what: 'kind', why: `This is a ${p.kind} package (${p.name}), and the request is for a ${r.kind}` };
  if (r.name && !packageNames(p).includes(low(r.name))) return { hard: false, what: 'name', why: `This package is ${p.name}${p.widgetIds.length ? ` (${p.widgetIds.join(', ')})` : ''}, not ${r.name}` };
  return undefined;
}

/** What a package is, in words: "widget FileUploader 2.4.1 (com.mendix.widget.web.fileuploader.FileUploader)". */
export const packageWords = (p: PackageFacts): string =>
  `${p.kind} ${p.name}${p.version ? ` ${p.version}` : ' (version not stated in the package)'}${p.widgetIds.length ? ` (${p.widgetIds.join(', ')})` : ''}${p.bundled?.length ? `, bundling ${p.bundled.map((w) => `widget ${w.name}${w.version ? ` ${w.version}` : ''}`).join(', ')}` : ''}`;

/** The item, in words, for a card or a message: "widget 235351 (File Uploader) 2.5.1". */
export const askWords = (r: MarketplaceAsk & { info?: MarketplaceInfo }): string => `${r.kind} ${r.info?.title ?? r.name ?? `Marketplace item ${r.id}`} ${r.version ?? '(latest)'}`;

/** What a kept package is added as, on the confirm button: "Add it as module XLSReport" (a download), "Use it as …" (a file the PM picked). */
export const confirmWords = (x: { pkg: Pick<PackageFacts, 'kind' | 'name'>; how: 'download' | 'file' }): string => `${x.how === 'file' ? 'Use' : 'Add'} it as ${x.pkg.kind} ${x.pkg.name}`;

/** The request as the package says it should have been: its kind, its own name and its version (the request's when the package states none). */
export const askAs = (r: Pick<MarketplaceAsk, 'id' | 'why' | 'version'>, p: Pick<PackageFacts, 'kind' | 'name' | 'version'>): MarketplaceAsk => {
  const version = p.version ?? r.version;
  return { id: r.id, kind: p.kind, name: p.name, ...(version ? { version } : {}), ...(r.why ? { why: r.why } : {}) };
};

/** What a request may be asked again as: the package the office last saw for it (a failure's, the kept one's, or a refused file's). */
export function askAgainAs(r: MarketplaceRequest): Pick<PackageFacts, 'kind' | 'name' | 'version'> | undefined {
  if (r.failure?.pkg) return r.failure.pkg;
  if (r.resolved) return r.resolved.pkg;
  const f = [...(r.refusals ?? [])].reverse().find((x) => x.kind && x.name);
  return f ? { kind: f.kind!, name: f.name!, ...(f.version ? { version: f.version } : {}) } : undefined;
}

/**
 * The exact office-marketplace command for an ask: `office-marketplace add --id 726 --kind module --name XLSReport --version 8.3.3`.
 * Agents run it as it is, so only parts the agent API itself takes go in (a name or version it would refuse is left out).
 */
export const askCommand = (a: MarketplaceAsk): string =>
  `office-marketplace add --id ${ID.test(a.id) ? a.id : '<content id>'} --kind ${a.kind === 'widget' ? 'widget' : 'module'}${isPackageName(a.name) ? ` --name ${a.name}` : ''}${isVersion(a.version) ? ` --version ${a.version}` : ''}`;

/** Whether `v` reads as a version number (older offices stored the listing title as the latest version). */
export const isVersion = (v: string | undefined): v is string => !!v && VERSION.test(v);

/** Whether `v` is a name the agent API takes as --name (a module name, a widget id or package name): letters, digits, '.', '_', '-'. */
export const isPackageName = (v: string | undefined): v is string => !!v && NAME.test(v);

/** Where a package goes in the app folder: a widget's file under widgets/, named as Studio Pro names it. */
export function widgetFileName(p: Pick<PackageFacts, 'name' | 'widgetIds'>): string {
  const id = p.widgetIds[0];
  // com.mendix.widget.web.fileuploader.FileUploader → com.mendix.widget.web.FileUploader.mpk (Studio Pro's own name for it).
  const base = id && id.includes('.') ? `${id.slice(0, id.lastIndexOf('.', id.lastIndexOf('.') - 1) + 1)}${p.name}` : p.name;
  return `${base.replace(/[^A-Za-z0-9_.-]/g, '_')}.mpk`;
}

/** A version read from a module package's file name (BusinessEvents_3.12.0.mpk, Connector-v6.3.0.mpk), if it has one. */
export function versionFromFileName(file: string): string | undefined {
  const m = /[_-]v?(\d+(?:\.\d+){1,3})(?:\.mpk)?$/i.exec(file.replace(/\.mpk$/i, ''));
  return m?.[1];
}

/** Compares two version numbers part by part (2.10.0 after 2.9.1); a pre-release tail only breaks ties. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.split(/[-+]/)[0].split('.').map((x) => Number(x) || 0);
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return a.localeCompare(b);
}

/** The card's words for a package from the office library: "From the office library (downloaded 2026-12-18 for Receipts)". */
export const libraryWords = (n: LibraryNote): string =>
  `From the office library${n.version ? ` (${n.version}` : ' ('}${n.version ? ', ' : ''}${n.source === 'download' ? 'downloaded' : 'given as a package file'} ${new Date(n.firstAt).toISOString().slice(0, 10)}${n.project ? ` for ${n.project}` : ''})${n.offline ? ': the office couldn’t ask the Marketplace for the latest version, so this is the newest copy it has' : ''}`;
