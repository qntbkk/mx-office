// The review gate's push cards on a project off GitHub (Mendix Team Server, or kept on this machine; Dec 2026). With no
// pull requests, every commit the agents merged into main with plain git was flagged as its own card, "reached main
// without a pull request", each asking the lead for a "Review:" comment on a PR that can't exist: one live project had
// thirty of them in a day. There, a commit counts as reviewed when it came through the office's merge (the local-merge
// book: the Project Manager's merge, or the team's `office-workers merge`); every other first-parent commit folds into
// ONE rolling card per project, "N commits reached main without review since <sha>", updated as more land (a new
// commit is a new id, so a hidden card comes back). Its Acknowledge all marks those commits as seen in the push
// state (./pushes.ts `acked`, kept while their events are): the card comes back only for new ones. Force pushes and
// moves the office can't follow stay cards of their own. Projects on GitHub keep one card per commit (./pushes.ts).

import type { AskItem } from '../../shared/asks.js';
import { editPushState, KEEP, pushItem, type PushEvent, type PushLook } from './pushes.js';

const PREFIX = 'gate-pushes-';
const ID = /^gate-pushes-([0-9a-f]{7})-([0-9a-f]{7})$/;
/** The newest commits the card lists by name; the rest are counted. */
const SHOWN = 8;
const short = (sha: string) => sha.slice(0, 7);
const commits = (n: number) => `${n} commit${n === 1 ? '' : 's'}`;

/** The direct pushes nobody acknowledged yet, oldest first. */
export const unacked = (events: readonly PushEvent[], acked: readonly string[] = []): PushEvent[] => events.filter((e) => e.kind === 'direct' && !acked.includes(e.sha));

/** The one rolling card for the direct pushes not acknowledged yet, or none. */
export function rollingItem(look: Pick<PushLook, 'events' | 'acked'>, lead?: string): AskItem | undefined {
  const open = unacked(look.events, look.acked);
  if (!open.length) return undefined;
  const first = open[0];
  const last = open[open.length - 1];
  // The kept list is full and its oldest is one of these: older ones fell off it, so "at least".
  const more = look.events.length >= KEEP && look.events[0] === first ? '+' : '';
  const n = open.length;
  const named = open.slice(-SHOWN).reverse().map((e) => `${short(e.sha)} “${e.subject}” (${e.author})`);
  return {
    id: `${PREFIX}${short(first.sha)}-${short(last.sha)}`,
    kind: 'gate',
    level: 'info',
    text: `${n}${more} commit${n === 1 && !more ? '' : 's'} reached ${last.branch} without review since ${short(first.sha)}`,
    ...(first.at ? { since: first.at } : {}),
    lines: [
      ...named,
      ...(n > SHOWN ? [`…and ${commits(n - SHOWN)} before them`] : []),
      `None came through the office's merge, so no review is recorded for ${n === 1 ? 'it' : 'them'}. This project is not on GitHub: reviewed branches go into ${last.branch} with office-workers merge <branch>, which records the review.`,
    ],
    acts: [...(lead ? [{ act: 'ask-lead' as const, label: `Ask ${lead} about it` }] : []), { act: 'seen', label: 'Acknowledge all' }],
    offGitHub: true,
  };
}

/** The push cards of a look: one per event on GitHub (unchanged); off GitHub, the rolling card and the force or unknown moves. */
export function pushCards(look: Pick<PushLook, 'events' | 'acked'>, lead: string | undefined, off: boolean): AskItem[] {
  if (!off) return look.events.map((e) => pushItem(e, lead));
  const rolled = rollingItem(look, lead);
  return [...look.events.filter((e) => e.kind !== 'direct').map((e) => pushItem(e, lead, true)), ...(rolled ? [rolled] : [])];
}

/**
 * Acknowledge all on the rolling card `id`: the direct pushes up to its newest commit are kept as seen. What to tell
 * the person, or undefined when `id` isn't the rolling card (or nothing was left to acknowledge).
 */
export async function acknowledgeRolling(dataDir: string, floorId: string, id: string): Promise<string | undefined> {
  const m = ID.exec(id);
  if (!m) return undefined;
  let n = 0;
  await editPushState(dataDir, floorId, async (s) => {
    let upTo = -1;
    s.events.forEach((e, i) => e.sha.startsWith(m[2]) && (upTo = i));
    if (upTo < 0) return undefined;
    const acked = new Set(s.acked ?? []);
    for (const e of s.events.slice(0, upTo + 1)) if (e.kind === 'direct' && !acked.has(e.sha)) (acked.add(e.sha), n++);
    return n ? { ...s, acked: [...acked] } : undefined;
  });
  return n ? `Acknowledged ${commits(n)}: the card comes back only when more reach main without review` : undefined;
}
