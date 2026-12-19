// Adding a Mendix Marketplace widget or module to a project (shared/marketplace.ts says the whole flow):
//   ask      an agent's request (hooks/office-marketplace.ts): recorded, looked up when the office has a
//            token it may use, and shown on the Needs-you card (shared/decisions/marketplace.ts);
//   approve  the PM's "Download and add": the office downloads it with ITS token (./token.ts, ./download.ts),
//            checks the package, places and commits it in the agent's branch (./place.ts); the content id is
//            what was asked for, so a package named or kinded otherwise than the agent guessed is kept for one
//            confirm (./resolve.ts), and one of another version fails for good (not downloaded again);
//   file     the PM's "Use a package file…": a .mpk they picked (uploaded, or a path on the office's
//            machine), checked against the request (kind, name, version), then placed the same way; no token;
//            one of another version is refused (recorded and audited), one named otherwise kept for the confirm;
//   confirm  the PM's one click, "Add it as module XLSReport": the kept package, placed as what it really is;
//   reask    the PM's "Ask again as …": the request filed again as the package says, replacing this one;
//   decline  with the PM's words, told to the agent.
//   wait     a module approved while the agent's app has uncommitted changes isn't a failure: the checked package
//            is kept (<data>/marketplace/waiting/<rid>.mpk), the request waits, the agent is told to commit, and
//            the office tries again every minute (retryWaiting) until the app is clean (WAIT_MAX_MS at most);
//   supersede an agent's corrected request for the same item closes its earlier failed ones;
//   library  every package the office downloaded, or a PM gave it matching the request outright, that passed the
//            check is kept once in the office-wide library (./library.ts); a request for an item and version it
//            holds uses that copy (still checked, audited as marketplace.library-hit, said when it came from a
//            file), with no download and no token; a file's copy only when the office can't download; for
//            "latest" the office asks the Marketplace for the latest version number first, and without an
//            answer uses its newest copy;
//   needs    a module whose install the mx check after it (./verify.ts, in the office's own copy) finds needs
//            another module is never committed: the request fails with "needs module … first", and the PM's
//            "Ask for …" files that request.
// Each PM action claims its request first (claim: synchronously, before any await), so a double click, another
// tab or a decline meanwhile is refused instead of racing it.
// Every step is audited without any token; the agent is told the outcome as the office's own message, and
// about every failure once.

import { randomBytes } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { askAgainAs, askAs, askCommand, askWords, isVersion, marketplaceOpen, packageMismatch, packageWords, readMarketplaceAsk, type LibraryEntry, type LibraryNote, type MarketplaceAsk, type MarketplaceRequest, type MarketplaceView, type ModelCheckNote, type PackageFacts } from '../../shared/marketplace.js';
import { MPK_MAX_BYTES, readPackage, zipEntries } from './mpk.js';
import { failedText, keepForConfirm, recordRefusal, resolvedDir, resolvedFile, type Failed, type ResolveDeps } from './resolve.js';
import { download, lookUp, type Run } from './download.js';
import { pathWords, placeAndCommit } from './place.js';
import { MarketplaceStore } from './store.js';
import { PackageLibrary } from './library.js';
import { checkWords, type ModelCheck } from './verify.js';

export interface MarketplaceDeps {
  dataDir: string;
  now?: () => number;
  mxcli: () => string | undefined;
  token: () => { token: string } | { why: string };
  /** A project's folder: a request's folder stored relative (by an older office) is resolved against it, never the office's working directory. */
  floorDir?: (floor: string) => string | undefined;
  run?: Run;
  identity?: () => { name: string; email: string } | undefined;
  /** Tells the agent (the office's own message); false when it couldn't. */
  tell: (floor: string, workerId: string, text: string) => boolean;
  /** The projects with requests to look at for retryWaiting (every project the office has). */
  floors?: () => string[];
  /** The office's mx check of an agent's app after a module install, before the commit (./verify.ts); none: not checked. */
  verify?: (floor: string, mpr: string, pkg: PackageFacts) => Promise<ModelCheck>;
  /** A project's name, for the library's "downloaded … for <project>". */
  floorName?: (floor: string) => string | undefined;
  /** Records an audit event (never given a token). */
  audit: (floor: string, action: string, actor: { kind: 'human' | 'agent' | 'office'; name: string; id?: string }, summary: string, details: Record<string, unknown>, target: { kind: string; id: string; label: string }) => void;
}

export type Outcome = { ok: true; request: MarketplaceRequest } | { ok: false; error: string; status: number };

const fail = (error: string, status = 400): Outcome => ({ ok: false, error, status });
/** How long an approved request waits for the agent's app to be clean before it's said to have failed. */
export const WAIT_MAX_MS = 8 * 60 * 60_000;
/** The same Marketplace item: its content id, or the same package name. */
const sameItem = (a: Pick<MarketplaceRequest, 'id' | 'name'>, b: Pick<MarketplaceAsk, 'id' | 'name'>) => a.id === b.id || (!!a.name && !!b.name && a.name.toLowerCase() === b.name.toLowerCase());
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const failedOf = (out: string | Failed | Outcome): Failed | undefined => (typeof out === 'string' ? { failed: out } : 'failed' in out ? out : undefined);
const newRid = (now: number) => `mkt_${now.toString(36)}${randomBytes(4).toString('hex')}`;
const RECIPE = (r: MarketplaceRequest, p: PackageFacts, check?: ModelCheckNote) =>
  p.kind === 'widget'
    ? `Run \`mxcli widget init -p <app>.mpr\` in your folder so mxcli knows it, then \`mxcli widget describe ${p.name.toLowerCase()} -p <app>.mpr\` for its MDL properties, and use it in your MDL (pull/rebase first if your folder isn't where the commit is).`
    : `It's in the model now: \`mxcli describe module ${p.name} -p <app>.mpr\`.${p.bundled?.length ? ` It brought its widgets along (${p.bundled.map((w) => w.widgetIds[0] ?? w.name).join(', ')}): run \`mxcli widget init -p <app>.mpr\` before using them in MDL.` : ''} ${checkWords(check ?? { status: 'unchecked', why: 'the office has no check set up' })} (Request ${r.rid}.)`;

/** A request's folder as an absolute path: as it is when absolute, else against the project's folder; undefined when that isn't known. */
export function resolveFolder(folder: string, floorDir: string | undefined): string | undefined {
  if (path.isAbsolute(folder)) return folder;
  return floorDir ? path.resolve(floorDir, folder) : undefined;
}

export class MarketplaceService {
  readonly store: MarketplaceStore;
  readonly library: PackageLibrary;
  private busy = new Set<string>();
  constructor(private readonly deps: MarketplaceDeps) {
    this.store = new MarketplaceStore(deps.dataDir);
    this.library = new PackageLibrary(deps.dataDir, () => this.now());
  }

  /** A library entry as the card says it: when, how and for which project it was first kept. */
  libraryNote(e: LibraryEntry, offline = false): LibraryNote {
    const first = e.projects[0];
    const project = first ? (this.deps.floorName?.(first) ?? first) : undefined;
    return { ...(e.version ? { version: e.version } : {}), source: e.source, firstAt: e.firstAt, ...(project ? { project } : {}), ...(offline ? { offline } : {}) };
  }

  /** The library's copy a request would use: its version's, or (no version asked) the newest. */
  private libraryFor(r: Pick<MarketplaceRequest, 'id' | 'version'>) {
    return r.version ? this.library.find(r.id, r.version) : this.library.newest(r.id);
  }

  private get rd(): ResolveDeps {
    return { dataDir: this.deps.dataDir, store: this.store, now: () => this.now(), audit: this.deps.audit, tell: this.deps.tell };
  }

  private now() {
    return this.deps.now?.() ?? Date.now();
  }

  async view(floor: string, admin: boolean): Promise<MarketplaceView> {
    const requests = [...(await this.store.list(floor))].sort((a, b) => b.at - a.at).slice(0, 50);
    // Where the token is resolved only matters while something waits (Teams gathers every project's view).
    const t = requests.some((r) => r.status === 'pending' || r.status === 'failed') ? this.deps.token() : { why: '' };
    // A request the library can answer says so on its card (shown only: never stored); a copy from a PM's file
    // only when the office can't download (approve downloads instead).
    const download = 'token' in t && !!this.deps.mxcli();
    const shown = await Promise.all(
      requests.map(async (r) => {
        if (r.status !== 'pending' && !(r.status === 'failed' && !r.failure?.hard && !r.resolved)) return r;
        const e = await this.libraryFor(r).catch(() => undefined);
        return e && (e.source === 'download' || !download) ? { ...r, library: this.libraryNote(e) } : r;
      }),
    );
    return { floor, admin, canDownload: 'token' in t, ...('why' in t && t.why ? { noDownload: t.why } : {}), requests: shown };
  }

  /**
   * An agent's request: joins an open one for the same item and version from the same folder, else a new card.
   * A corrected ask joins a request kept for the confirm (or confirmed and waiting) also when it names the kept
   * package's version, or none: the corrected command the agent is sent adds the package's version.
   */
  async ask(floor: string, who: { id: string; name: string }, folder: string, branch: string | undefined, a: MarketplaceAsk): Promise<{ request: MarketplaceRequest; joined: boolean }> {
    const sameVersion = (r: MarketplaceRequest) => {
      if ((r.version ?? '') === (a.version ?? '')) return true;
      const kept = r.status === 'confirm' ? r.resolved?.pkg.version : r.status === 'waiting' && r.confirmedAs ? (r.confirmedAs.version ?? '') : undefined;
      return kept !== undefined && (!a.version || a.version === kept);
    };
    const open = (await this.store.list(floor)).find((r) => (r.status === 'pending' || r.status === 'working' || r.status === 'waiting' || r.status === 'confirm') && r.id === a.id && sameVersion(r) && r.folder === folder);
    if (open) return { request: open, joined: true };
    const r: MarketplaceRequest = { ...a, rid: newRid(this.now()), floor, status: 'pending', by: who, folder, ...(branch ? { branch } : {}), at: this.now() };
    const t = this.deps.token();
    const mxcli = this.deps.mxcli();
    if ('token' in t && mxcli) {
      const info = await lookUp({ mxcli, token: t.token, run: this.deps.run, cwd: os.tmpdir() }, a.id);
      if (info) r.info = info;
    }
    await this.store.put(r);
    // A corrected re-request (another version, name or id of the same item, from the same agent) closes its failed ones (and one kept for a confirm).
    for (const old of (await this.store.list(floor)).filter((x) => x.rid !== r.rid && (x.status === 'failed' || x.status === 'confirm') && x.by.id === who.id && sameItem(x, a) && !this.busy.has(x.rid))) {
      await this.letGo(old);
      await this.store.put({ ...old, status: 'superseded', supersededBy: r.rid, note: `${old.note ? `${old.note} · ` : ''}replaced by ${who.name}’s new request ${r.rid}`, done: { by: 'the office', at: this.now() } });
      this.deps.audit(floor, 'marketplace.superseded', { kind: 'office', name: 'Marketplace' }, `Closed ${who.name}’s failed request for ${askWords(old)}: replaced by its new request ${r.rid}`, { rid: old.rid, supersededBy: r.rid }, { kind: 'marketplace', id: old.rid, label: askWords(old) });
    }
    this.deps.audit(floor, 'marketplace.request', { kind: 'agent', name: who.name, id: who.id }, `${who.name} asked to add ${askWords(r)} from the Mendix Marketplace (item ${r.id})${branch ? ` to ${branch}` : ''}`, { rid: r.rid, id: r.id, kind: r.kind, version: r.version, name: r.name, branch }, { kind: 'marketplace', id: r.rid, label: askWords(r) });
    return { request: r, joined: false };
  }

  /**
   * A request one of the PM's actions may act on, CLAIMED for it (in `busy`, synchronously after the check, before
   * any await): a second click, another tab, a decline or an agent's corrected ask can't act on it meanwhile. The
   * caller releases it (`release`) when done. `ok` (on what it may be), or why not.
   */
  private async claim(floor: string, rid: string, ok: (r: MarketplaceRequest) => Outcome | undefined): Promise<MarketplaceRequest | Outcome> {
    const r = await this.store.get(floor, rid);
    if (!r) return fail('No such Marketplace request', 404);
    const no = ok(r);
    if (no) return no;
    if (this.busy.has(rid)) return fail('Already being added', 409);
    this.busy.add(rid);
    // Read again once claimed: an action that finished just before the claim has its outcome stored.
    const now = await this.store.get(floor, rid).catch(() => undefined);
    const again = now ? ok(now) : fail('No such Marketplace request', 404);
    if (again) {
      this.busy.delete(rid);
      return again;
    }
    return now!;
  }

  private release(rid: string) {
    this.busy.delete(rid);
  }

  private open(floor: string, rid: string, waiting = false): Promise<MarketplaceRequest | Outcome> {
    return this.claim(floor, rid, (r) => {
      if (r.status === 'waiting' && !waiting) return fail(`Already approved: it’s added once ${r.by.name}’s app has no uncommitted changes`, 409);
      if (r.status === 'confirm' && !waiting) return fail(`The package is kept: it is ${r.resolved ? packageWords(r.resolved.pkg) : 'not what was asked'}. Confirm adding it as that, or decline`, 409);
      if (r.status !== 'pending' && r.status !== 'failed' && !(waiting && (r.status === 'waiting' || r.status === 'confirm'))) return fail(`Already ${r.status}${r.done ? ` by ${r.done.by}` : ''}`, 409);
      return undefined;
    });
  }

  /** The PM's "Download and add": the office's own download with its own token, then check, place, commit. */
  async approve(floor: string, rid: string, by: string): Promise<Outcome> {
    const r = await this.open(floor, rid);
    if ('ok' in r) return r;
    try {
      return await this.approveClaimed(r, by);
    } finally {
      this.release(rid);
    }
  }

  private async approveClaimed(r: MarketplaceRequest, by: string): Promise<Outcome> {
    // The same item and version gives the same package: a hard failure isn't downloaded again.
    if (r.failure?.hard) return fail(`The office already downloaded ${askWords(r)}: ${r.failure.why}. Downloading it again gives the same package: ${askAgainAs(r) ? `ask again as ${askCommand(askAs(r, askAgainAs(r)!))}, ` : ''}use a package file, or decline`, 409);
    if (r.resolved && r.status === 'failed') return fail(`The package is kept (${packageWords(r.resolved.pkg)}): add it as that, or decline`, 409);
    const t = this.deps.token();
    const mxcli = this.deps.mxcli();
    // The version to get: the request's, else the latest the Marketplace names (asked only when the office can).
    let version = r.version;
    if (!version && 'token' in t && mxcli) {
      const latest = (await lookUp({ mxcli, token: t.token, run: this.deps.run, cwd: os.tmpdir() }, r.id))?.latest;
      if (isVersion(latest)) version = latest;
    }
    // The office library first: that version's copy, or (the latest couldn't be asked) the newest copy, said so.
    // A copy a PM gave as a file never stands in for the office's own download when it can download.
    const hit = version ? await this.library.find(r.id, version) : await this.library.newest(r.id);
    const usable = hit && (hit.source === 'download' || !('token' in t && mxcli));
    const bytes = hit && usable ? await this.library.read(hit) : undefined;
    if (hit && bytes) return this.fromLibrary(r, by, hit, bytes, !version);
    if (!('token' in t)) return fail(t.why);
    if (!mxcli) return fail('mxcli isn’t set up on the office’s machine (🔌 Connections › Paths)');
    return this.withTemp(r, by, async (dir) => {
      const got = await download({ mxcli, token: t.token, run: this.deps.run, cwd: dir }, r.id, version, dir);
      if (typeof got === 'string') return got;
      return this.checkAndPlace(r, got.file, path.basename(got.file), by, 'download', { version });
    });
  }

  /** A library copy used instead of a download: audited, marked used, then checked and placed like a download. */
  private async fromLibrary(r: MarketplaceRequest, by: string, e: LibraryEntry, bytes: Buffer, offline: boolean): Promise<Outcome> {
    const used = await this.library.used(e, r.floor);
    const note = this.libraryNote(used, offline);
    this.deps.audit(r.floor, 'marketplace.library-hit', { kind: 'office', name: 'Marketplace' }, `Used the office library’s copy of item ${r.id} (${e.kind} ${e.name}${e.version ? ` ${e.version}` : ''}, ${e.source === 'file' ? 'a package file a PM gave it' : 'downloaded'} ${new Date(e.firstAt).toISOString().slice(0, 10)}${note.project ? ` for ${note.project}` : ''}) for ${r.by.name}: nothing downloaded${offline ? '; the latest version couldn’t be asked, so the newest copy' : ''}`, { rid: r.rid, contentId: e.contentId, key: e.key, version: e.version, sha256: e.sha256, source: e.source, offline }, { kind: 'marketplace', id: r.rid, label: askWords(r) });
    // Placed as how it first came (a download, or a PM's file): said so on the card, in the audit and to the agent.
    return this.withTemp(r, by, async (dir) => {
      const file = path.join(dir, e.file);
      await writeFile(file, bytes);
      return this.checkAndPlace(r, file, e.file, by, e.source, { version: e.version, library: note });
    });
  }

  /**
   * The PM's "Ask for <Name>" after an install that needs module <Name> first: a request for it, filed for the
   * same agent, folder and branch, when the office library knows its content id; else the agent is told to ask.
   */
  async askFor(floor: string, rid: string, by: string, name: string): Promise<Outcome> {
    const r = await this.store.get(floor, rid);
    if (!r) return fail('No such Marketplace request', 404);
    const need = r.failure?.needs?.find((n) => n.toLowerCase() === name.toLowerCase());
    if (!need) return fail(`${askWords(r)} doesn’t say it needs ${name}`, 409);
    const what = r.failure?.pkg?.name ?? r.name ?? `item ${r.id}`;
    const e = await this.library.moduleNamed(need);
    this.deps.audit(floor, 'marketplace.dependency', { kind: 'human', name: by }, `${by} asked for module ${need}, which ${what} needs first (${r.by.name}’s request ${rid})`, { rid, needs: need, contentId: e?.contentId }, { kind: 'marketplace', id: rid, label: askWords(r) });
    if (!e) {
      this.deps.tell(floor, r.by.id, `The Project Manager (${by}) asks you to request module ${need}, which ${what} needs first (request ${rid}): \`office-marketplace add --id <its content id> --kind module --name ${need} --why "needed by ${what}"\` (the content id is the number in its Marketplace URL). Once it's in, the PM adds ${what} again. Don't install either some other way.`);
      return { ok: true, request: r };
    }
    const a = readMarketplaceAsk({ id: e.contentId, kind: 'module', name: e.name, why: `needed first by ${what} (request ${rid})` });
    if (typeof a === 'string') return fail(`The office library’s module ${need} can’t be asked for: ${a}`, 409);
    const { request } = await this.ask(floor, r.by, r.folder, r.branch, a);
    this.deps.tell(floor, r.by.id, `The Project Manager (${by}) asked for module ${e.name} (item ${e.contentId}) for you: ${what} needs it first (request ${request.rid}). Once it's in, the PM adds ${what} again; you're told each time. Don't install either some other way.`);
    return { ok: true, request };
  }

  /** The PM's package file: bytes they uploaded (`bytes`, named `name`), or a path on the office's machine. */
  async importFile(floor: string, rid: string, by: string, src: { bytes: Buffer; name: string } | { path: string }): Promise<Outcome> {
    const r = await this.open(floor, rid);
    if ('ok' in r) return r;
    try {
      return await this.importClaimed(r, by, src);
    } finally {
      this.release(rid);
    }
  }

  private async importClaimed(r: MarketplaceRequest, by: string, src: { bytes: Buffer; name: string } | { path: string }): Promise<Outcome> {
    let bytes: Buffer;
    let name: string;
    if ('path' in src) {
      if (!path.isAbsolute(src.path) || !/\.mpk$/i.test(src.path)) return fail('Give the full path of a .mpk file on the office’s machine');
      try {
        const s = await stat(src.path);
        if (!s.isFile()) return fail('That is not a file');
        if (s.size > MPK_MAX_BYTES) return fail(`The file is over ${MPK_MAX_BYTES / 1024 / 1024} MB`);
        bytes = await readFile(src.path);
      } catch {
        return fail(`No such file on the office’s machine: ${src.path}`);
      }
      name = path.basename(src.path);
    } else {
      if (!/\.mpk$/i.test(src.name)) return fail('Pick a .mpk file (a Mendix package from the Marketplace website)');
      bytes = src.bytes;
      name = path.basename(src.name);
    }
    // Checked before anything is written into the project: a wrong package changes nothing there; it is recorded and audited.
    const pkg = readPackage(bytes, name);
    if (typeof pkg === 'string') {
      await recordRefusal(this.rd, r, { file: name, sha256: sha256(bytes), why: pkg, by });
      return fail(`That file can’t be used: ${pkg}`);
    }
    const wrong = packageMismatch(pkg, r);
    if (wrong?.hard) {
      await recordRefusal(this.rd, r, { file: name, kind: pkg.kind, name: pkg.name, ...(pkg.version ? { version: pkg.version } : {}), sha256: pkg.sha256, why: wrong.why, by });
      return fail(`That file can’t be used: ${wrong.why}`);
    }
    // A real package named otherwise: kept, and the card offers "Use it as …" (one confirm).
    if (wrong && r.confirmedAs?.sha256 !== pkg.sha256) return keepForConfirm(this.rd, r, bytes, name, pkg, wrong, 'file', by);
    return this.withTemp(r, by, async (dir) => {
      const file = path.join(dir, name);
      await writeFile(file, bytes);
      return this.checkAndPlace(r, file, name, by, 'file');
    });
  }

  /** The PM's Decline, with their words (told to the agent). */
  async decline(floor: string, rid: string, by: string, words: string): Promise<Outcome> {
    const r = await this.open(floor, rid, true);
    if ('ok' in r) return r;
    const text = words.replace(/\s+/g, ' ').trim().slice(0, 1000);
    // The note is the PM's words, or none: an earlier failure's note is never kept as their reason.
    const next: MarketplaceRequest = { ...r, status: 'declined', note: text || undefined, done: { by, at: this.now() } };
    try {
      await this.letGo(r);
      await this.store.put(next);
    } finally {
      this.release(rid);
    }
    this.deps.audit(floor, 'marketplace.decline', { kind: 'human', name: by }, `${by} declined adding ${askWords(r)} for ${r.by.name}`, { rid: r.rid, words: text.length ? { length: text.length } : undefined }, { kind: 'marketplace', id: r.rid, label: askWords(r) });
    // With words, the words are the instruction (they may say how to go on); without, carry on without it.
    this.deps.tell(floor, r.by.id, `The Project Manager (${by}) declined adding ${askWords(r)} from the Mendix Marketplace (request ${r.rid}).${text ? `\n\nTheir words: ${text}` : "\n\nCarry on without it: don't install it some other way."}`);
    return { ok: true, request: next };
  }

  /** The PM's one click on a kept package ("Add it as module XLSReport"): placed as what it really is, from the kept file, never downloaded again. */
  async confirm(floor: string, rid: string, by: string): Promise<Outcome> {
    const r = await this.claim(floor, rid, (x) => (!x.resolved || (x.status !== 'confirm' && x.status !== 'failed') ? fail(`Nothing to confirm: it is ${x.status}`, 409) : undefined));
    if ('ok' in r) return r;
    try {
      return await this.confirmClaimed(r, by);
    } finally {
      this.release(rid);
    }
  }

  private async confirmClaimed(r: MarketplaceRequest, by: string): Promise<Outcome> {
    const floor = r.floor;
    const rid = r.rid;
    const k = r.resolved!;
    const file = resolvedFile(this.deps.dataDir, r);
    const bytes = await readFile(file).catch(() => undefined);
    if (!bytes || sha256(bytes) !== k.pkg.sha256) {
      await this.store.put({ ...r, status: 'failed', resolved: undefined, note: 'the kept package is gone or changed: download it again' });
      return fail('The kept package is gone or changed: download it again (or use a package file)', 409);
    }
    const next: MarketplaceRequest = { ...r, confirmedAs: { kind: k.pkg.kind, name: k.pkg.name, ...(k.pkg.version ? { version: k.pkg.version } : {}), sha256: k.pkg.sha256, by, at: this.now() } };
    this.deps.audit(floor, 'marketplace.confirmed', { kind: 'human', name: by }, `${by} confirmed adding ${packageWords(k.pkg)} for ${r.by.name} (asked as ${r.kind}${r.name ? ` ${r.name}` : ''})`, { rid, requested: { kind: r.kind, name: r.name }, actual: { kind: k.pkg.kind, name: k.pkg.name, version: k.pkg.version }, sha256: k.pkg.sha256 }, { kind: 'marketplace', id: rid, label: askWords(r) });
    return this.withTemp(next, by, async () => this.checkAndPlace(next, file, k.name, by, k.how));
  }

  /** The PM's "Ask again as …": the request filed again as the package the office saw says (kind, name, version), replacing this one. */
  async reask(floor: string, rid: string, by: string): Promise<Outcome> {
    const r = await this.claim(floor, rid, (x) => (!marketplaceOpen(x.status) || x.status === 'working' || x.status === 'waiting' ? fail(`Can’t ask again now: it is ${x.status}`, 409) : undefined));
    if ('ok' in r) return r;
    try {
      return await this.reaskClaimed(r, by);
    } finally {
      this.release(rid);
    }
  }

  private async reaskClaimed(r: MarketplaceRequest, by: string): Promise<Outcome> {
    const floor = r.floor;
    const rid = r.rid;
    const as = askAgainAs(r);
    if (!as) return fail('The office hasn’t seen a package for it yet: nothing to ask again as', 409);
    // Checked as an agent's ask is: a package's name or version that the agent API would refuse is never filed.
    const a = readMarketplaceAsk(askAs(r, as));
    if (typeof a === 'string') return fail(`It can’t be asked again as what the package says: ${a}`, 409);
    await this.letGo(r);
    // Closed first, so the new request doesn't join it.
    await this.store.put({ ...r, status: 'superseded', done: { by, at: this.now() } });
    const { request: next } = await this.ask(floor, r.by, r.folder, r.branch, a);
    await this.store.put({ ...r, status: 'superseded', supersededBy: next.rid, note: `${r.note ? `${r.note} · ` : ''}asked again by ${by} as ${next.rid}`, done: { by, at: this.now() } });
    this.deps.audit(floor, 'marketplace.superseded', { kind: 'human', name: by }, `${by} asked again for ${r.by.name} as ${askWords(a)}: ${next.rid} replaces ${rid}`, { rid, supersededBy: next.rid }, { kind: 'marketplace', id: rid, label: askWords(r) });
    this.deps.tell(floor, r.by.id, `The Project Manager (${by}) asked again for you as \`${askCommand(a)}\` (request ${next.rid}, replacing ${rid}). Use these names from now on; you're told once it's in. Don't ask again yourself.`);
    return { ok: true, request: next };
  }

  /** A request's kept packages (waiting for a clean app, kept for a confirm) let go. */
  private async letGo(r: MarketplaceRequest) {
    await rm(this.waitFile(r), { recursive: true, force: true }).catch(() => undefined);
    await rm(resolvedDir(this.deps.dataDir, r), { recursive: true, force: true }).catch(() => undefined);
  }

  /** A failure: said on the card with its facts, audited, and told to the agent once (not again for the same reason). */
  private async markFailed(r: MarketplaceRequest, f: Failed, by: string): Promise<MarketplaceRequest> {
    const again = !!r.failure?.told && r.failure.why === f.failed;
    const told = again || this.deps.tell(r.floor, r.by.id, failedText(r, f));
    const next: MarketplaceRequest = { ...r, status: 'failed', note: f.failed, waiting: undefined, failure: { hard: !!f.hard, why: f.failed, ...(f.pkg ? { pkg: f.pkg } : {}), told, at: this.now(), ...(f.needs?.length ? { needs: f.needs } : {}) }, done: { by, at: this.now() } };
    await this.store.put(next);
    this.deps.audit(r.floor, 'marketplace.failed', { kind: 'office', name: 'Marketplace' }, `Couldn’t add ${askWords(r)} for ${r.by.name}: ${f.failed}`, { rid: r.rid, hard: !!f.hard, ...(f.needs?.length ? { needs: f.needs } : {}), ...(f.pkg ? { actual: { kind: f.pkg.kind, name: f.pkg.name, version: f.pkg.version }, sha256: f.pkg.sha256 } : {}) }, { kind: 'marketplace', id: r.rid, label: askWords(r) });
    return next;
  }

  /** Runs `fn` in a temporary folder for a request its caller has claimed (`claim`), the request said working meanwhile. */
  private async withTemp(r: MarketplaceRequest, by: string, fn: (dir: string) => Promise<string | Failed | Outcome>): Promise<Outcome> {
    await this.store.put({ ...r, status: 'working' });
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mx-office-mpk-'));
    try {
      const out = await fn(dir);
      const f = failedOf(out);
      if (!f) return out as Outcome;
      // A failure: said on the card, the PM may try again (or another way, or ask again when it is hard).
      await this.markFailed(r, f, by);
      return fail(f.failed, 422);
    } catch (err) {
      const why = `Something went wrong adding it: ${(err as Error).message.slice(0, 200)}`;
      await this.store.put({ ...r, status: 'failed', note: why, done: { by, at: this.now() } });
      return fail(why, 500);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async checkAndPlace(r: MarketplaceRequest, file: string, name: string, by: string, how: 'download' | 'file', o: { version?: string; library?: LibraryNote } = {}): Promise<string | Failed | Outcome> {
    const bytes = await readFile(file);
    const pkg = readPackage(bytes, name);
    // Hard (the same every time) only for a whole zip that isn't a Mendix package; a cut-off or damaged download may be fetched again.
    if (typeof pkg === 'string') return { failed: `the ${how === 'download' ? 'download' : 'file'} isn’t usable: ${pkg}`, hard: how === 'download' && typeof zipEntries(bytes) !== 'string' };
    const wrong = packageMismatch(pkg, r);
    if (wrong?.hard) return { failed: wrong.why, hard: true, pkg };
    // Into the office library (once): a download of the right version, whatever its name (the content id was
    // fetched by number: the Marketplace's own answer; not again when it is confirmed); a PM's file only when it
    // matches the request outright (never one accepted by a confirm: nothing shows it is that item). Not again on
    // every minute's retry, nor for the library's own copy.
    const accepted = !wrong || r.confirmedAs?.sha256 === pkg.sha256;
    if (!o.library && r.status !== 'waiting' && (how === 'download' ? !r.confirmedAs : !wrong))
      await this.library.keep({ contentId: r.id, version: pkg.version ?? (how === 'download' ? o.version : undefined), pkg, bytes, file: name, source: how, by, project: r.floor, ...(r.info?.title ? { title: r.info.title } : {}) }).catch((err) => console.error(`agent-office: marketplace: couldn't keep ${name} in the library: ${(err as Error).message}`));
    // Named or kinded otherwise than asked: kept for the PM's one confirm, unless this very package was confirmed.
    if (!accepted) return keepForConfirm(this.rd, r, bytes, name, pkg, wrong!, how, by);
    const folder = resolveFolder(r.folder, this.deps.floorDir?.(r.floor));
    if (!folder) return `${r.by.name}'s folder was recorded as "${r.folder}", relative to the project, and the office doesn't know the project's folder any more: ${r.by.name} can ask again`;
    const verify = this.deps.verify;
    const placed = await placeAndCommit({ run: this.deps.run, mxcli: this.deps.mxcli(), identity: this.deps.identity?.(), ...(verify ? { verify: (mpr: string, p: PackageFacts) => verify(r.floor, mpr, p) } : {}) }, { ...r, folder }, file, pkg);
    if (!placed.ok && placed.dirty) return this.wait(r, file, by, how, placed.error, placed.blocking ?? [], o.library, placed.moved);
    if (!placed.ok) return placed.needs ? { failed: placed.error, pkg, needs: placed.needs } : placed.error;
    await this.letGo(r);
    const lib = o.library ?? r.waiting?.library;
    const next: MarketplaceRequest = { ...r, status: 'added', note: undefined, waiting: undefined, resolved: undefined, failure: undefined, added: { how, pkg, commit: placed.commit, files: placed.files, by, at: this.now(), ...(placed.check ? { check: placed.check } : {}), ...(lib ? { library: lib } : {}) }, done: { by, at: this.now() } };
    await this.store.put(next);
    const short = placed.commit.slice(0, 7);
    this.deps.audit(r.floor, 'marketplace.added', { kind: 'human', name: by }, `Added ${packageWords(pkg)} to ${r.branch ?? r.by.name + '’s folder'} for ${r.by.name} (${lib ? `from the office library${how === 'file' ? ', a package file a PM gave it' : ''}` : how === 'download' ? 'downloaded by the office' : 'from a package file'}), commit ${short}`, { rid: r.rid, how, kind: pkg.kind, name: pkg.name, version: pkg.version, sha256: pkg.sha256, bytes: pkg.bytes, commit: placed.commit, files: placed.files.slice(0, 50), library: !!lib, check: placed.check?.status }, { kind: 'marketplace', id: r.rid, label: askWords(r) });
    const as = r.confirmedAs ? ` It is what item ${r.id} really holds (you asked for ${r.kind}${r.name ? ` ${r.name}` : ''}): use ${pkg.kind} ${pkg.name} from now on.` : '';
    this.deps.tell(r.floor, r.by.id, `The office added ${packageWords(pkg)} to your branch${r.branch ? ` ${r.branch}` : ''} (request ${r.rid}${lib ? `, from the office library${how === 'file' ? ' (a package file a Project Manager gave it)' : ''}: nothing downloaded` : ''}): commit ${short}, ${pathWords(placed.files, 12)}${pkg.version ? '' : '. The package states no version of its own: check it is the one you wanted'}.${as} ${RECIPE(r, pkg, pkg.kind === 'module' ? placed.check : undefined)}`);
    return { ok: true, request: next };
  }

  /** Where a waiting request's checked package is kept until the app is clean (under its own file name: a version may be read from it). */
  private waitFile(r: Pick<MarketplaceRequest, 'rid'>) {
    return path.join(this.deps.dataDir, 'marketplace', 'waiting', r.rid.replace(/[^A-Za-z0-9_-]/g, '_'));
  }

  /** The app has uncommitted changes: the package is kept, the request waits, the agent is told once (retryWaiting tries again). */
  private async wait(r: MarketplaceRequest, file: string, by: string, how: 'download' | 'file', why: string, blocking: string[], library?: LibraryNote, moved?: boolean): Promise<Outcome> {
    const first = r.status !== 'waiting';
    if (first) {
      await mkdir(this.waitFile(r), { recursive: true });
      await copyFile(file, path.join(this.waitFile(r), path.basename(file)));
      // A package kept for the confirm moves here (confirmedAs still says which package was confirmed).
      if (r.resolved) await rm(resolvedDir(this.deps.dataDir, r), { recursive: true, force: true }).catch(() => undefined);
    }
    const next: MarketplaceRequest = { ...r, status: 'waiting', note: why, resolved: undefined, waiting: { since: r.waiting?.since ?? this.now(), how, by, name: r.waiting?.name ?? path.basename(file), tries: (r.waiting?.tries ?? 0) + 1, blocking: blocking.slice(0, 20), ...((library ?? r.waiting?.library) ? { library: library ?? r.waiting?.library } : {}) } };
    await this.store.put(next);
    if (first) {
      this.deps.audit(r.floor, 'marketplace.waiting', { kind: 'human', name: by }, `${by} approved adding ${askWords(r)} for ${r.by.name}: waiting for its app to have no uncommitted changes`, { rid: r.rid, how }, { kind: 'marketplace', id: r.rid, label: askWords(r) });
      if (moved) this.deps.tell(r.floor, r.by.id, `The Project Manager (${by}) approved adding ${askWords(r)} from the Mendix Marketplace (request ${r.rid}). The office installed it in its own copy, but you committed model changes meanwhile (${pathWords(blocking, 12)}), so it installs it again on top of them in a minute and tells you once it's in. Nothing for you to do; don't install it some other way.`);
      else this.deps.tell(r.floor, r.by.id, `The Project Manager (${by}) approved adding ${askWords(r)} from the Mendix Marketplace (request ${r.rid}), but your app has uncommitted changes a module install would run into (it rewrites model files): ${pathWords(blocking, 12)}. Commit your work (or put it aside) in ${r.folder}: the office adds the module by itself as soon as those are committed (it looks every minute) and tells you. Untracked tool files elsewhere (.claude/, AGENTS.md and the like) don't hold it up and are never committed by the office. Don't install it some other way.`);
    }
    return { ok: true, request: next };
  }

  /**
   * Every waiting request tried again (a timer, every minute, ./index.ts): added once the agent's app is clean, still
   * waiting while it isn't, failed after WAIT_MAX_MS or when something else goes wrong (said on the card). Never throws.
   */
  async retryWaiting(floors = this.deps.floors?.() ?? []): Promise<void> {
    for (const floor of floors) {
      let list: MarketplaceRequest[];
      try {
        list = (await this.store.list(floor)).filter((r) => r.status === 'waiting');
      } catch {
        continue;
      }
      for (const listed of list) {
        if (this.busy.has(listed.rid)) continue;
        this.busy.add(listed.rid);
        try {
          // Read again once claimed: a decline or a give-up since the list was read stands.
          const r = await this.store.get(floor, listed.rid);
          if (r?.status !== 'waiting') continue;
          const how = r.waiting?.how ?? 'file';
          const by = r.waiting?.by ?? 'the Project Manager';
          const file = path.join(this.waitFile(r), r.waiting?.name ?? 'package.mpk');
          const gone = !(await stat(file).then((s) => s.isFile(), () => false));
          const late = this.now() - (r.waiting?.since ?? r.at) > WAIT_MAX_MS;
          const out = gone ? 'the kept package is gone: approve it again' : late ? `${r.by.name}’s app still had uncommitted changes after ${Math.round(WAIT_MAX_MS / 3_600_000)} h: ask ${r.by.name} to commit, then approve it again` : await this.checkAndPlace(r, file, path.basename(file), by, how);
          const f = failedOf(out);
          if (f) {
            await this.markFailed(r, f, by);
            await rm(this.waitFile(r), { recursive: true, force: true }).catch(() => undefined);
          }
        } catch (err) {
          console.error(`agent-office: marketplace: couldn't try ${listed.rid} again: ${(err as Error).message}`);
        } finally {
          this.busy.delete(listed.rid);
        }
      }
    }
  }
}
