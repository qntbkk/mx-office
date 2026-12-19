// The Build hold's enforcement: the PreToolUse hook every Claude worker on a floor gets for Bash, PowerShell and the Agent tool
// (bin/build-guard.js, through the floor's claude-hooks.json like Studio mode's guard, providers/claude.ts). It does
// nothing (a shell test, no Node) unless the floor's marker is there, which the office writes only while it holds Build
// (./marker.ts); a held call is told to /office/build-hold (./guard.ts). Hooks fire for a Lead's subagents' calls too.
// No imports from the rest of the Build hold, so the provider can load it.

import path from 'node:path';
import { BUILD_HOLD_MARKER } from '../../shared/build-hold.js';
import { binScript, shq } from '../workers/process.js';

/** A path as the hook's shell (sh, or Git Bash on Windows) and Node both take it. */
const shellPath = (p: string) => (process.platform === 'win32' ? p.replace(/\\/g, '/') : p);

/** Bash, PowerShell (Claude Code's shell tool on Windows, where a model write goes just as well), and the subagent tool under both of its names. */
export const BUILD_GUARD_MATCHER = 'Bash|PowerShell|Agent|Task';

/**
 * The PreToolUse entry in a floor's Claude hook settings (`dataDir` is the floor's .agent-office): a shell test for the
 * marker, and the guard only when it's there. Undefined when the guard script can't be found (an install without bin/).
 */
export function buildGuardHook(dataDir: string, script = binScript('build-guard.js'), node = process.execPath): { matcher: string; hooks: { type: 'command'; command: string; timeout: number }[] } | undefined {
  if (!script) return undefined;
  const marker = shq(shellPath(path.join(dataDir, BUILD_HOLD_MARKER)));
  const command = `if [ -f ${marker} ]; then ${shq(shellPath(node))} ${shq(shellPath(script))} ${marker}; fi`;
  return { matcher: BUILD_GUARD_MATCHER, hooks: [{ type: 'command', command, timeout: 10 }] };
}
