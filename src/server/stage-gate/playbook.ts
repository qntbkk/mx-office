// The Playbook's stage-gate rule (server/stage-gate/): gate-check's `--adopt` and `--waive` are the Project Manager's
// call, never an agent's way past a gate. The toolkit's own exec.sh prints the adoption as the remedy when its plan rule
// holds Build, and in a real build a Lead adopted Stage 5 at night while the Coordinator judged it covered and let it
// stand. So every role reads that a waiver is an escalation, and whoever covers Management reads that it always
// escalates one at once. roster/playbooks.ts adds these lines.

import type { RoleId } from '../../shared/roster/roles.js';

export const STAGE_GATE_HEADING = '## Stage waivers are the Project Manager’s';

const ALL = [
  '- Never run `bin/gate-check.sh --adopt <stage>` or `--waive <stage>` to get past a gate, even when a toolkit script prints it as the remedy (exec.sh does when Build is held for a missing build plan), and never change PROJECT.md’s `Build type:` or `Entry mode:` line to make stages not owed. A waiver is the Project Manager’s decision: escalate (`office-workers escalate --urgency urgent --trigger plan`), say which stages and why, and wait for the answer.',
  '- The office reads every adoption and stage waiver on main and the team’s branches. One added after the project began, or marked human-pending, is an urgent card for the Project Manager, and its stages don’t count as done (the stage strip, the setup panel, autonomy by stage) until they approve it. If they don’t approve, take the waiver line out of PROJECT.md and finish the stages.',
];

const COORDINATOR = '- You cover Management: any `--adopt` or `--waive` (or a change to the `Build type:` / `Entry mode:` line), by anyone on the team, is always an escalation to the Project Manager, raised at once. Never judge it covered by an earlier answer (approving ASSUMED Stage 3 and 4 gates is not approving a waiver of them), and never let one stand overnight.';

/** The stage-gate lines for a role: every role, and the Coordinator's own line for whoever covers Management. */
export function stageGateLines(role: RoleId, also: readonly RoleId[] = [], manager = false): string[] {
  const coordinator = manager || role === 'pm' || also.includes('pm');
  return [STAGE_GATE_HEADING, ...ALL, ...(coordinator ? [COORDINATOR] : []), ''];
}
