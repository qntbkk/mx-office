// The machine check before "Hire the project team" (./index.ts), as a step wrapped round the setup's own (like
// team-server-step.ts): before anyone is hired, the project's machine check runs, and a red row stops the step with
// what to fix (its card is raised by the check). The setup's Retry runs the check again. An offline test office hires
// nobody, and an edit with no roles to add hires nobody, so neither is checked. Expert mode never reaches it (its own
// team step skips, expert-step.ts, wrapped outside this one).

import type { StepId } from '../../shared/wizard.js';
import type { StepImpl } from '../wizard/job.js';

export interface PreflightStepDeps {
  /** Why the team can't be hired yet (the machine check is red), or undefined. */
  gate(floorId: string, by: string): Promise<string | undefined>;
  /** An offline test office: nobody is hired, so nothing is checked. */
  offline?: boolean;
}

export function withPreflight(deps: PreflightStepDeps, steps: Record<StepId, StepImpl>): Record<StepId, StepImpl> {
  const { team } = steps;
  return {
    ...steps,
    async team(job, io) {
      const roles = job.addRoles ?? job.plan.roles;
      if (!deps.offline && job.floor && roles.length) {
        io.log('  checking this machine for the project first (Java, Python 3, the Playwright browser, the PostgreSQL login, the toolkit’s doctor)…');
        const why = await deps.gate(job.floor, job.by);
        if (why) throw new Error(why);
        io.log('  machine check: green');
      }
      return team(job, io);
    },
  };
}
