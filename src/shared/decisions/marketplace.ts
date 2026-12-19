// A Mendix Marketplace request in Needs you (server/marketplace/, shared/marketplace.ts): "Add widget File
// Uploader 2.5.1 to dev/receipts?", naming the item, version, publisher and licence where the office could look
// them up, who asked and why. Its own buttons (ui/marketplace/card.ts): Download and add (only when the office
// has a Mendix credential it may use), Use a package file… (always: the path for test offices and people
// without a token), Decline with words. A failed attempt stays on the card with why, to try again; one that
// fails the same way every time (another version) offers Ask again as … instead of downloading again. A
// package named or kinded otherwise than the agent guessed is kept: the card shows what it really is and ONE
// button, "Add it as module XLSReport", plus Decline. A package the office library holds says so ("From the office
// library (8.3.3, downloaded … for …)"); a module that needs another module first names it, with "Ask for …". Pure.

import type { NeedItem } from '../needsyou.js';
import { askAgainAs, askWords, isVersion, libraryWords, marketplaceOpen, packageWords, type MarketplaceRequest, type MarketplaceView } from '../marketplace.js';
import type { Candidate } from './candidates.js';

/** What the card's buttons need besides the request. */
export interface MarketplaceCard {
  request: MarketplaceRequest;
  canDownload: boolean;
  noDownload?: string;
}

export const MARKETPLACE_AFTER =
  'After you answer: Download and add has the office download it with its own Mendix credential; Use a package file… takes a .mpk you downloaded from the Marketplace website. Either way the office checks it is the package asked for (when only its name or kind differs, you confirm it as what it really is in one click), commits it to the agent’s branch as the office and tells the agent. Decline tells the agent, with your words.';

export function marketplaceCandidates(v: MarketplaceView | undefined, floor: string | undefined): Candidate[] {
  if (!v || !floor || v.floor !== floor) return [];
  return v.requests
    .filter((r) => marketplaceOpen(r.status))
    .map((r) => {
      const what = askWords(r);
      const text = `${r.by.name} asks to add ${what} from the Mendix Marketplace${r.branch ? ` to ${r.branch}` : ''}`;
      const k = r.status === 'confirm' || r.status === 'failed' ? r.resolved : undefined;
      const hard = r.status === 'failed' && !k && r.failure?.hard;
      const real = k ? `${k.pkg.kind} ${k.pkg.name}` : '';
      const need: NeedItem = {
        key: `marketplace-${r.rid}`,
        kind: 'marketplace',
        icon: '🧩',
        text: k ? `${text}: the package is ${real}, confirm to add it as that` : r.status === 'failed' ? `${text}: the last try failed` : r.status === 'waiting' ? `${text}: approved, waiting for ${r.by.name} to commit its work` : text,
        since: r.at,
        level: r.status === 'working' || r.status === 'waiting' ? 'info' : 'warn',
        action: 'Review',
        target: { to: 'floor', floor },
      };
      const i = r.info ?? {};
      // Older offices stored the listing title as the latest version: only a version number is shown as one.
      const latest = isVersion(i.latest) ? i.latest : undefined;
      const refused = r.refusals?.at(-1);
      const facts = [
        { label: `Marketplace item ${r.id}${i.title ? ` (${i.title})` : ''}`, where: `https://marketplace.mendix.com/link/component/${r.id}` },
        ...(i.kind ? [{ label: `Listed on the Marketplace as a ${i.kind}${i.kind !== r.kind ? ` (the request says ${r.kind})` : ''}` }] : []),
        { label: `Version: ${r.version ?? `the latest${latest ? ` (${latest})` : ''}`}` },
        { label: `Publisher: ${i.publisher ?? 'not known (the office couldn’t look it up)'}` },
        { label: `Licence: ${i.licence ?? 'not known: check it on the Marketplace page'}` },
        ...(r.name ? [{ label: k ? `Asked for as: ${r.kind} ${r.name}` : `Package name to check: ${r.name}` }] : []),
        ...(k ? [{ label: `In the package: ${packageWords(k.pkg)} · sha256 ${k.pkg.sha256.slice(0, 12)}`, where: k.how === 'download' ? 'downloaded by the office' : `${k.by}’s package file` }] : []),
        ...(hard && r.failure?.pkg ? [{ label: `In the package: ${packageWords(r.failure.pkg)} · sha256 ${r.failure.pkg.sha256.slice(0, 12)}` }] : []),
        ...(r.library && !k ? [{ label: `${libraryWords(r.library)}${r.version ? '' : ': used when the Marketplace’s latest is this version, or when the office can’t ask'}`, where: 'nothing to download' }] : []),
        ...(r.failure?.needs?.length ? [{ label: `Needs first: ${r.failure.needs.map((n) => `module ${n}`).join(', ')} (the office’s mx check after the install named ${r.failure.needs.length === 1 ? 'it' : 'them'}; nothing was committed)` }] : []),
        ...(refused && !k ? [{ label: `Last package file refused: ${refused.file}${refused.kind ? ` (${refused.kind} ${refused.name}${refused.version ? ` ${refused.version}` : ''})` : ''}: ${refused.why}` }] : []),
        { label: `Goes into ${r.by.name}’s folder`, where: r.branch ?? r.folder },
      ];
      const kept = k
        ? ` ${k.how === 'download' ? `Item ${r.id}${i.title ? ` (${i.title})` : ''} holds` : 'The package file you picked is'} ${packageWords(k.pkg)}, not the ${r.kind}${r.name ? ` ${r.name}` : ''} ${r.by.name} guessed${k.bundled ? ` (it is a module that bundles the widget ${k.bundled})` : ''}. One click adds it as ${real}, from the kept package: nothing is downloaded again. ${r.by.name} was told the real name.`
        : '';
      return {
        need,
        source: { id: `mkt:${r.rid}`, type: 'other' as const, label: 'Add from Marketplace', text, target: need.target },
        keys: [],
        kind: 'decision' as const,
        prio: 4,
        body: {
          question: k ? `Add ${real} (item ${r.id}) to ${r.branch ?? `${r.by.name}’s folder`}?` : `Add ${what} to ${r.branch ?? `${r.by.name}’s folder`}?`,
          detail: `${r.by.name} asked for it${r.why ? `: “${r.why}”` : '.'}${kept}${r.status === 'failed' && r.note ? ` The last try failed: ${r.note}` : ''}${hard ? ` Downloading it again gives the same package: ${askAgainAs(r) ? 'ask again as what it is, use a package file, or decline' : 'use a package file, or decline'}.` : ''}${r.status === 'working' ? ' The office is adding it now.' : ''}${r.status === 'waiting' ? ` Approved: ${r.by.name}’s app has uncommitted changes a module install would run into${r.waiting?.blocking?.length ? ` (${r.waiting.blocking.slice(0, 3).join(', ')}${r.waiting.blocking.length > 3 ? ` and ${r.waiting.blocking.length - 3} more` : ''})` : ''}, so the office adds it by itself once they’re committed (it looks every minute; ${r.by.name} was told).` : ''}${r.failure?.needs?.length ? ` Ask for ${r.failure.needs.join(', ')} first; once it is in, add this one again (the office keeps the package).` : ''}`,
          evidence: facts,
          blocks: [],
          owner: r.by.name,
          after: MARKETPLACE_AFTER,
          notes: [r.name || k ? '' : 'No package name was given: a package file is checked for its kind and version only.', v.canDownload || k ? '' : (v.noDownload ?? '')].filter(Boolean),
          marketplace: { request: r, canDownload: v.canDownload, ...(v.noDownload ? { noDownload: v.noDownload } : {}) },
        },
      };
    });
}
