// When the package isn't what the agent guessed (./service.ts): the Marketplace item, not the agent's --name, is
// what was asked for. A listing title is often not the module inside (item "Excel Exporter" holds module
// XLSReport), and a widget can come as a module that bundles it (File Uploader 2.6), so:
//   keep      a real package of the right version, named or kinded otherwise (a soft mismatch), is kept at
//             <data>/marketplace/resolved/<rid>/<its file name> with its sha256; the request moves to confirm and
//             the card offers ONE click, "Add it as module XLSReport", that uses the kept file (never another
//             download); the agent is told the real name once; audited as marketplace.resolved;
//   refuse    a package file the PM picked that can't be used (not a package, another version) is kept on the
//             request (the last few: file name, what it really is, sha256) and audited as marketplace.refused;
//   tell      every failure tells the requesting agent once, with the package's facts and the exact corrected
//             office-marketplace command.
// Never a token anywhere here.

import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { askAs, askCommand, askWords, packageWords, type MarketplaceRefusal, type MarketplaceRequest, type PackageFacts, type PackageMismatch } from '../../shared/marketplace.js';
import type { MarketplaceDeps, Outcome } from './service.js';
import type { MarketplaceStore } from './store.js';

/** A failure in words, and, when it came from the package itself, whether it is the same every time (hard) and what the package is. */
export interface Failed {
  failed: string;
  hard?: boolean;
  pkg?: PackageFacts;
  /** Modules the package needs first (its install was never committed). */
  needs?: string[];
}

/** How many refused package files a request keeps. */
const REFUSALS_KEPT = 5;

export interface ResolveDeps {
  dataDir: string;
  store: MarketplaceStore;
  now: () => number;
  audit: MarketplaceDeps['audit'];
  tell: MarketplaceDeps['tell'];
}

const target = (r: MarketplaceRequest) => ({ kind: 'marketplace', id: r.rid, label: askWords(r) });
const safe = (s: string) => s.replace(/[^A-Za-z0-9_.-]/g, '_');

/** Where a request's kept package waits for the PM's confirm. */
export const resolvedDir = (dataDir: string, r: Pick<MarketplaceRequest, 'rid'>) => path.join(dataDir, 'marketplace', 'resolved', safe(r.rid));
export const resolvedFile = (dataDir: string, r: MarketplaceRequest) => path.join(resolvedDir(dataDir, r), safe(r.resolved?.name ?? 'package.mpk'));

/** The item and what it is listed as, for a message: "item 726 (Excel Exporter)". */
const itemWords = (r: MarketplaceRequest) => `item ${r.id}${r.info?.title ? ` (${r.info.title})` : ''}`;

/** What the agent hears when its request's package is named or kinded otherwise than it asked: the real name, and that the PM confirms it. */
export function resolvedText(r: MarketplaceRequest, pkg: PackageFacts, m: PackageMismatch, how: 'download' | 'file'): string {
  const asked = `${r.kind}${r.name ? ` ${r.name}` : ''}`;
  const bundle = m.bundled ? ` It is a module now that bundles the widget ${m.bundled}: once the module is in, so is the widget.` : '';
  return (
    `${how === 'download' ? `The office downloaded ${itemWords(r)}` : `The package file the Project Manager picked for ${itemWords(r)}`} (request ${r.rid}): it holds ${packageWords(pkg)}, not the ${asked} you asked for.${bundle} ` +
    `The module name inside a package is often not the listing title. The Project Manager is asked to confirm adding it as ${pkg.kind} ${pkg.name}: you don't need to ask again, and you're told once it's in. ` +
    `Use the name ${pkg.name} from now on (for a later request: \`${askCommand(askAs(r, pkg))}\`). Don't install it some other way.`
  );
}

/** What the agent hears when adding it failed: why, what the package is when known, and the command to ask again corrected. */
export function failedText(r: MarketplaceRequest, f: Failed): string {
  const pkg = f.pkg;
  const again = pkg ? ` If that will do, ask again with \`${askCommand(askAs(r, pkg))}\`; otherwise ask for the version you need.` : '';
  const what = pkg ? ` ${itemWords(r)} gave ${packageWords(pkg)}.` : '';
  const next = f.hard ? ' The office won’t download it again for this request.' : ' The Project Manager can try again.';
  if (f.needs?.length)
    return `The office couldn't add ${askWords(r)} (request ${r.rid}): ${f.failed}. Ask for ${f.needs.map((n) => `module ${n}`).join(' and ')} first (\`office-marketplace add --id <its content id> --kind module --name ${f.needs[0]}\`), or wait: the Project Manager may ask for it for you. Once it's in, the PM adds ${pkg?.name ?? 'this one'} again (the office keeps the package: no download). Carry on with what doesn't need it; don't install it some other way.`;
  return `The office couldn't add ${askWords(r)} (request ${r.rid}): ${f.failed}.${what}${next}${again} Carry on with what doesn't need it; don't install it some other way.`;
}

/**
 * A soft mismatch: keeps the checked package (`bytes`, named `name`) for the PM's one confirm, moves the request to
 * confirm, audits it with what was asked and what the package is, and tells the agent the real name (once per
 * real name: a second package of the same name isn't told again).
 */
export async function keepForConfirm(d: ResolveDeps, r: MarketplaceRequest, bytes: Buffer, name: string, pkg: PackageFacts, m: PackageMismatch, how: 'download' | 'file', by: string): Promise<Outcome> {
  const dir = resolvedDir(d.dataDir, r);
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  await mkdir(dir, { recursive: true });
  const kept = safe(path.basename(name));
  await writeFile(path.join(dir, kept), bytes);
  const toldBefore = !!r.resolved && r.resolved.pkg.kind === pkg.kind && r.resolved.pkg.name === pkg.name;
  const what = m.what === 'kind' ? 'kind' : 'name';
  const next: MarketplaceRequest = {
    ...r,
    status: 'confirm',
    note: m.why,
    confirmedAs: undefined,
    failure: undefined,
    resolved: { pkg, what, why: m.why, ...(m.bundled ? { bundled: m.bundled } : {}), how, name: kept, by, at: d.now() },
  };
  await d.store.put(next);
  d.audit(
    r.floor,
    'marketplace.resolved',
    { kind: 'office', name: 'Marketplace' },
    `${how === 'download' ? `Downloaded ${itemWords(r)}` : `${by}’s package file for ${itemWords(r)}`} for ${r.by.name}: it is ${packageWords(pkg)}, not ${r.kind}${r.name ? ` ${r.name}` : ''}. Kept for one confirm`,
    { rid: r.rid, how, requested: { kind: r.kind, name: r.name, version: r.version }, actual: { kind: pkg.kind, name: pkg.name, version: pkg.version }, bundled: m.bundled, sha256: pkg.sha256, bytes: pkg.bytes, file: kept },
    target(r),
  );
  if (!toldBefore) d.tell(r.floor, r.by.id, resolvedText(r, pkg, m, how));
  return { ok: true, request: next };
}

/** A package file the PM picked that can't be used: kept on the request (the last few) and audited; nothing else changes. */
export async function recordRefusal(d: ResolveDeps, r: MarketplaceRequest, x: Omit<MarketplaceRefusal, 'at'>): Promise<MarketplaceRequest> {
  const refusal: MarketplaceRefusal = { ...x, at: d.now() };
  const next: MarketplaceRequest = { ...r, refusals: [...(r.refusals ?? []), refusal].slice(-REFUSALS_KEPT) };
  await d.store.put(next);
  const actual = x.kind && x.name ? `${x.kind} ${x.name}${x.version ? ` ${x.version}` : ''}` : 'not a usable package';
  d.audit(r.floor, 'marketplace.refused', { kind: 'human', name: x.by }, `Refused ${x.by}’s package file ${x.file} for ${askWords(r)} (${r.by.name}): ${x.why}`, { rid: r.rid, file: x.file, actual, kind: x.kind, name: x.name, version: x.version, sha256: x.sha256 }, target(r));
  return next;
}

