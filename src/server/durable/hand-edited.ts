// Reading a JSON file a person writes by hand (live-app.json and the like), never one the office writes
// itself (those are ./read.ts's). Two things went wrong with the bare `JSON.parse(readFileSync(...))` these
// files had: a file saved by Windows PowerShell 5.1 (`Set-Content`, `Out-File`) starts with a UTF-8 byte
// order mark, which JSON.parse refuses; and the catch around it read every failure as "no file", so the
// office went on with its defaults and nobody was told (an app start failed for hours on the built-in
// database password while a correct live-app.json sat in the data folder). Here a leading BOM is skipped,
// a missing file is just missing, and anything else comes back as a problem in words for the caller to say.
// The words never quote the file's text: these files can hold a password.

import { readFileSync } from 'node:fs';
import path from 'node:path';

export interface HandEdited {
  /** The parsed value; undefined when the file isn't there or has a problem. */
  value?: unknown;
  /** What is wrong with a file that is there ("live-app.json isn't valid JSON (at character 12)"); never its text. */
  problem?: string;
}

/** Text as JSON, a leading byte order mark skipped. */
export function parseHandEdited(text: string, name = 'the file'): HandEdited {
  const body = text.replace(/^\uFEFF/, '');
  if (!body.trim()) return { problem: `${name} is empty` };
  try {
    return { value: JSON.parse(body) };
  } catch (err) {
    // JSON.parse's message quotes the text around the mistake: only where it is is passed on.
    const at = /position (\d+)/.exec((err as Error).message)?.[1];
    return { problem: `${name} isn't valid JSON${at ? ` (at character ${at})` : ''}` };
  }
}

/** A hand-edited JSON file: its value, nothing when it isn't there, or what is wrong with it. */
export function readHandEdited(file: string): HandEdited {
  const name = path.basename(file);
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? {} : { problem: `${name} couldn't be read (${code ?? (err as Error).message})` };
  }
  return parseHandEdited(text, name);
}

/** The value as an object of settings; an array or a bare value is a problem too. */
export function handEditedObject(file: string): { value: Record<string, unknown>; problem?: string } {
  const r = readHandEdited(file);
  if (r.problem) return { value: {}, problem: r.problem };
  if (r.value === undefined || r.value === null) return { value: {} };
  if (typeof r.value !== 'object' || Array.isArray(r.value)) return { value: {}, problem: `${path.basename(file)} isn't a JSON object ({ "name": value, … })` };
  return { value: r.value as Record<string, unknown> };
}
