#!/usr/bin/env node
// build-guard: Claude Code's PreToolUse hook for Bash, PowerShell and the Agent tool on a floor's workers, while the office holds
// Build (src/server/build-hold/): the project's Stage 3 (Architecture & Design) or Stage 4 (Build Plan) isn't clear yet
// and the Project Manager hasn't allowed Build for a while. The office writes a marker,
// <floor>/.agent-office/build-hold.json, while it holds Build and takes it away once Build may go; this reads it and
// denies the commands that write the model (studio-guard.js's reading: mxcli exec, fix, the toolkit's bin/exec.sh …) and
// the Lead Developer's Build dispatches (the toolkit's mdl-agent, and the developer subagent sent to draft or build MDL,
// not to draft the architecture or the build plan). Planning and architecture work, reads and mxcli check go through.
// A denial is told to the office (/office/build-hold on the hook port) for the audit log and the card, best effort.
// Plain Node, no build step, no dependencies; the decision is pure and exported for the tests.
//
//   node build-guard.js <marker>    (the PreToolUse payload on stdin)

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lineWrite } from './studio-guard.js';

export const MARKER_NAME = 'build-hold.json';

/** Subagents whose every dispatch is Build (the toolkit's MDL agent). */
const BUILD_AGENTS = new Set(['mdl-agent']);
/** Subagents that draft both: held only when the task reads as Build and not as architecture or build plan work. */
const DRAFTING_AGENTS = new Set(['developer']);

/** Build work in a task's words: MDL, exec, implementing or building pages, microflows, entities, modules. */
const BUILD_WORDS = /\b(mxcli\s+exec|exec\.sh|\.mdl\b|mdl\s+(script|file|for)s?|implement(s|ing)?\b|(build(ing)?|create|creating)\s+(\S+\s+){0,3}?(pages?|microflows?|nanoflows?|modules?|entit(y|ies)|domain model|workflows?|screens?|slices?|features?)\b)/i;
/** Architecture and build plan work: drafting the documents the toolkit's Stages 3 and 4 stand for. */
const PLANNING_WORDS = /\b(draft|write|update|revise|prepare|produce|create|fill in|finish|complete)\s+(the\s+|a\s+|an\s+)?(project'?s\s+)?(architecture|blueprint|build[- ]?plan|adrs?\b|module[- ]briefs?|domain[- ]model\.md|design system|wireframes?)/i;

/** Whether an Agent call (its tool_input) is a Build dispatch; a string says which, undefined that it isn't. */
export function buildDispatch(input) {
  const type = String(input?.subagent_type ?? '').toLowerCase();
  const text = [input?.description, input?.prompt].filter((s) => typeof s === 'string').join('\n');
  if (BUILD_AGENTS.has(type)) return `a Build dispatch to ${type}`;
  if (DRAFTING_AGENTS.has(type) && BUILD_WORDS.test(text) && !PLANNING_WORDS.test(text)) return `a Build dispatch to ${type}`;
  return undefined;
}

/** The marker's contents, when it's there and readable. */
export function readMarker(file) {
  try {
    const m = JSON.parse(readFileSync(file, 'utf8'));
    return m && typeof m === 'object' ? m : undefined;
  } catch {
    return undefined;
  }
}

const FALLBACK = 'Build is held: the project’s architecture (Stage 3) or build plan (Stage 4) isn’t clear yet. Work on those meanwhile; the Project Manager can allow Build for a few hours.';

/**
 * The hook's decision on one PreToolUse payload: undefined to let it run, or what to deny it with. `marker` is the
 * marker's contents (undefined: Build isn't held).
 */
export function decide(payload, marker) {
  if (!marker) return undefined;
  const tool = payload?.tool_name;
  let why;
  // PowerShell's command is a command line like Bash's: lineWrite finds mxcli exec, exec.sh … in it just the same.
  if (tool === 'Bash' || tool === 'PowerShell') {
    const command = payload?.tool_input?.command;
    if (typeof command === 'string') why = lineWrite(command);
  } else if (tool === 'Agent' || tool === 'Task') why = buildDispatch(payload?.tool_input);
  if (!why) return undefined;
  const reason = typeof marker.reason === 'string' && marker.reason ? marker.reason : FALLBACK;
  return { why, reason: `${reason} (Held: ${why}.)` };
}

/** What the office is told about the held call: the command, or the dispatch's description. */
const whatOf = (payload) => String(payload?.tool_input?.command ?? payload?.tool_input?.description ?? payload?.tool_input?.prompt ?? '').slice(0, 300);

/** Tells the office a Build call was held, for the audit log and the card; never waits long, never fails the hook. */
function report(payload, why) {
  const { AGENT_OFFICE_HOOK_URL: base, AGENT_OFFICE_WORKER_ID: worker, AGENT_OFFICE_HOOK_TOKEN: token } = process.env;
  if (!base || !worker) return Promise.resolve();
  return new Promise((resolve) => {
    import('node:http')
      .then(({ default: http }) => {
        const url = new URL(`${base}/office/build-hold`);
        url.searchParams.set('worker', worker);
        const req = http.request(url, { method: 'POST', timeout: 1500, headers: { authorization: `Bearer ${token ?? ''}`, 'content-type': 'application/json' } }, (res) => {
          res.resume();
          res.on('end', resolve);
        });
        req.on('error', () => resolve());
        req.on('timeout', () => req.destroy());
        req.end(JSON.stringify({ why, command: whatOf(payload) }));
      })
      .catch(() => resolve());
  });
}

async function main() {
  let body = '';
  for await (const c of process.stdin) body += c;
  let payload;
  try {
    payload = JSON.parse(body || '{}');
  } catch {
    return;
  }
  const file = process.argv[2];
  if (!file || !existsSync(file)) return;
  const d = decide(payload, readMarker(file));
  if (!d) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: d.reason } }));
  await report(payload, d.why);
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === self) {
  main().catch(() => undefined);
}
