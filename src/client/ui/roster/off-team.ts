// The Team tab's "Not on the team" strip, under the org chart: everyone at a desk who isn't one of the team,
// the workers this project's agents hired (server/roster/hire-guard.ts, "off-team · hired by <agent>") first
// among them and anyone a person hired from a desk ("not on the team · hired by <person>"), each with who hired
// it, who approved it and when, and its terminal. They are not seats in the Playbooks and nobody hands them a
// Lead's job; this keeps them out of the team above and in plain sight. Nothing shows when there are none. The
// helper hires still waiting are counted, with a way to the approvals.

import type { RosterView } from '../../../shared/roster/types';
import { offTeamTag } from '../../../shared/roster/helper-hires';
import { h, timeAgo } from '../dom';

export interface OffTeamDeps {
  /** Opens a worker's terminal (the 1D view's). */
  openWorker(id: string): void;
  /** Shows the approvals (where a waiting helper hire is decided); none where the page can't. */
  openApprovals?(): void;
}

/** The strip, or null when everyone at a desk is on the team and no helper hire waits. */
export function offTeamStrip(v: RosterView, deps: OffTeamDeps): HTMLElement | null {
  const rows = v.offTeam ?? [];
  const waiting = v.approvals.filter((a) => a.kind === 'hire').length;
  if (!rows.length && !waiting) return null;
  return h(
    'section.ro-offteam',
    { 'aria-label': 'Not on the team' },
    h('h3.ro-offteam-h', {}, '👷 Not on the team', h('span.ro-count', {}, String(rows.length))),
    h('p.ro-dim', {}, 'At a desk but outside the team above: helpers this project’s agents hired, and anyone hired from a desk. Not named in any Playbook, and billed apart from the team.'),
    rows.length
      ? h(
          'ul.ro-offteam-list',
          {},
          ...rows.map((o) =>
            h(
              'li.ro-offteam-row',
              { 'data-worker': o.workerId },
              h('b', {}, o.name),
              h('span.ro-offteam-tag', { class: o.byPerson ? 'ro-offteam-person' : '' }, offTeamTag(o.by, o.byPerson)),
              h('span.ro-dim-inline', {}, `${o.approvedBy ? `approved by ${o.approvedBy} · ` : ''}${timeAgo(o.at)}`),
              h('button.btn.small', { type: 'button', title: `Open ${o.name}'s terminal`, onclick: () => deps.openWorker(o.workerId) }, '🖥️ Terminal'),
            ),
          ),
        )
      : null,
    waiting
      ? h(
          'p.ro-offteam-wait',
          {},
          `🙋 ${waiting} helper hire${waiting === 1 ? '' : 's'} ${waiting === 1 ? 'waits' : 'wait'} for the Project Manager’s approval`,
          deps.openApprovals ? h('button.btn.small', { type: 'button', onclick: () => deps.openApprovals!() }, '✅ Open the approvals') : null,
        )
      : null,
  );
}
