// The Playbook's Build hold lines (server/build-hold/): Build waits until the architecture and the build plan are clear,
// and the office holds model writes and Build dispatches until then. The Lead Developer (who writes the model and sends
// the developer subagents) reads what is held and what isn't; whoever covers Management reads that the override is the
// Project Manager's card, never a waiver. roster/playbooks.ts adds these lines on a toolkit project.

import type { RoleId } from '../../shared/roster/roles.js';

export const BUILD_HOLD_HEADING = '## Build waits for the architecture and the build plan';

const DEV = [
  '- Until Stage 3 (Architecture & Design) and Stage 4 (Build Plan) have passed (or the Project Manager approved a waiver of them), the office holds every model write (`mxcli exec`, `bin/exec.sh`) and Build dispatches to your subagents, and says why. Architecture and build plan work is never held: draft architecture/ files, build-plan.md and module briefs, and run `mxcli check` and reads, meanwhile.',
  '- The Project Manager gets a card when Build is held and can allow it for a few hours. Don’t work around the hold (another tool, a script, `--adopt` / `--waive`): finish the stages, or escalate if Build is truly needed now.',
];

const COORDINATOR = '- You cover Management: when the office holds Build, the Project Manager’s card is the only way to allow it early. Steer the team to finish the architecture and the build plan; never tell anyone to adopt or waive the stages instead.';

/** The Build hold lines for a role: the Lead Developer's, and the Coordinator's for whoever covers Management; none for the others. */
export function buildHoldLines(role: RoleId, also: readonly RoleId[] = [], manager = false): string[] {
  const dev = role === 'lead-developer' || also.includes('lead-developer');
  const coordinator = manager || role === 'pm' || also.includes('pm');
  if (!dev && !coordinator) return [];
  return [BUILD_HOLD_HEADING, ...(dev ? DEV : []), ...(coordinator ? [COORDINATOR] : []), ''];
}
