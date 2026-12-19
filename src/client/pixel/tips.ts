// The office's hover cards, for both of its views (the 2D Office view, pixel.ts, and the 3D view,
// office3d/pointer.ts): a worker's (its status, role and team, what it's on, what it runs on, its desk),
// a free desk's, and one of the things about the room's (pixel/hotspots.ts).

import { store } from '../state';
import { DESK_BY_ID } from '../../shared/layout';
import { ZONE_BY_TEAM } from '../../shared/zones';
import type { WorkerInfo } from '../../shared/protocol';
import { clip, h, STATUS_LABEL } from '../ui/dom';
import { modelBadge, providerLabel } from '../ui/provider';
import { memberOf, zoneOf } from './teams';
import type { Hotspot } from './hotspots';

const lines = (xs: (HTMLElement | null | undefined | false | '')[]) => xs.filter((x): x is HTMLElement => !!x);

/** A thing about the room: what it is, what it says now, and what a click does. */
export function hotspotTip(s: Hotspot): HTMLElement[] {
  return lines([h('b', {}, s.title), h('div.px-dim', {}, s.sub()), s.action && h('div.px-hint', {}, `🖱️ ${s.action}`)]);
}

/** A free desk (or bean bag): a click gives someone new work there. */
export function deskTip(id: string): HTMLElement[] {
  return [h('b', {}, `${DESK_BY_ID.get(id)?.label ?? 'Desk'} · free`), h('div.px-hint', {}, '✨ Click to give someone new work here')];
}

/** A worker: its name and status, its role and team (or whose patch it's borrowing a desk in), what it's on and what it runs on. */
export function workerTip(w: WorkerInfo): HTMLElement[] {
  const member = memberOf(w), zone = zoneOf(w);
  const team = member ? ZONE_BY_TEAM.get(member.team) : undefined;
  const role = member ? `${member.icon} ${member.title} · ${team?.name ?? member.team}` : zone ? `Not on the team · at a desk in the ${zone.name}` : 'Not on the team · open floor';
  const task = w.task?.name ?? w.title ?? (w.prompt ? clip(w.prompt, 90) : undefined);
  const now = w.status === 'needs_input' ? `🙋 ${w.activity ?? 'Waiting on an answer'}` : w.status === 'done' ? w.task?.summary && `✅ ${clip(w.task.summary, 120)}` : (w.task?.summary ?? w.activity);
  const model = w.kind === 'agent' ? modelBadge(w.provider, w.model, w.effort, w.usage?.model) : undefined;
  const runs = w.kind === 'agent' ? `⚙️ ${providerLabel(w.provider, store.project)}${model ? ` · ${model}` : member ? ` · 🧠 ${member.model}` : ''}` : '🐚 shell';
  return lines([
    h('b', {}, w.name, h('span.pill', { class: w.status }, STATUS_LABEL[w.status] ?? w.status)),
    h('div.px-role', { style: team ? `--team: ${team.color}` : '' }, role),
    task && h('div.px-task', {}, task),
    now && h('div', {}, clip(now, 140)),
    h('div.px-dim', {}, [runs, DESK_BY_ID.get(w.deskId)?.label, w.pr && `🔀 PR #${w.pr.number}`].filter(Boolean).join(' · ')),
    h('div.px-hint', {}, '🖱️ Terminal · right-click for more'),
  ]);
}
