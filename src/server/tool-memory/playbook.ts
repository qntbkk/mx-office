// The Playbook's tool-memory lines (./index.ts): every role asks the office before downloading or installing anything,
// and records what it installed, so the next project on this computer reuses it instead of fetching it again. Whether
// an install needs a person is the project's own rule (the Playbook's hands-on asks), not this one's.
// roster/playbooks.ts adds it for every role.

import type { RoleId } from '../../shared/roster/roles.js';

export const TOOLS_HEADING = '## Tools the office already has';

export const TOOL_MEMORY_RULE = [
  TOOLS_HEADING,
  '- Before downloading or installing anything (a program such as Python, a JDK, psql or jq; an npm or pip package; a Playwright browser; an installer or archive), ask the office first: `office-tools find <name> [--version <v>]` (MCP `tools_find`). When it already has it on this computer or in its cache, it answers with the path or the command to reuse it: use that, never fetch it again.',
  '- Right after you install one, record it: `office-tools record --name <name> --version <v> --kind system|npm|pip|playwright|java --path <where it is> --command "<how to install or use it>"` (MCP `tools_record`), with `--file <installer>` for an installer or archive you downloaded (the office keeps a copy in its cache). The next project on this computer reuses it. Never put a password, token or key in it.',
  '- Mendix Marketplace modules and widgets never come this way: ask with `office-marketplace add`; the office’s package library keeps them. Whether an install needs a person first is your Playbook’s rule for hands-on asks.',
  '',
];

export const toolMemoryLines = (_role: RoleId): string[] => TOOL_MEMORY_RULE;
