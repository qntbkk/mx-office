// The plan's deadline for Jeff's second look (context.ts): the first line that names one in the build plan
// (architecture/build-plan.md, "Deadline for the whole build: …"), else in PROJECT.md, as the project's
// checkout has it. The office keeps no deadline of its own, so this is what the team wrote down; none found is
// "none recorded". Read when he's about to act (a few times an hour at most), clipped and redacted by context.ts.

import { readFile } from 'node:fs/promises';
import path from 'node:path';

/** Where the deadline is looked for, in order. */
export const DEADLINE_FILES = ['architecture/build-plan.md', 'PROJECT.md'];
const MAX_LINE = 200;

/** The first line of `text` that names a deadline, without its markdown; undefined when none does. */
export function deadlineLine(text: string): string | undefined {
  for (const raw of text.split(/\r?\n/)) {
    if (!/\b(?:deadline|due (?:date|by)|target date|go-live)\b/i.test(raw)) continue;
    const line = raw.replace(/^\s*(?:[-*>|#]+\s*)+/, '').replace(/\*\*|__|`/g, '').replace(/\s*\|\s*$/, '').trim();
    if (line) return line.slice(0, MAX_LINE);
  }
  return undefined;
}

/** The project's recorded deadline line at `dir`; undefined when no file names one. */
export async function planDeadline(dir: string | undefined): Promise<string | undefined> {
  if (!dir) return undefined;
  for (const f of DEADLINE_FILES) {
    const text = await readFile(path.join(dir, f), 'utf8').catch(() => '');
    const line = text ? deadlineLine(text) : undefined;
    if (line) return line;
  }
  return undefined;
}
