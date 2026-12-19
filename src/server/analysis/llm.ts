// The analyzer's one cheap model call: Claude Haiku through the `claude` CLI the office already needs,
// asked for JSON that fits a schema, the same way the task namer asks (tasks.ts). Calls go one at a
// time, a few failures in a row pause it for a while, and there's a cap per hour, so a bug elsewhere
// can never turn it into a loop that spends money. Everything that uses it has a fallback without it.
// A caller may ask on another model at an effort (Jeff's second look: Sonnet at high effort by default),
// passed to the CLI as `--model` and `--effort` the way the workers get theirs (providers/claude.ts); those
// have a smaller cap per hour of their own and a longer timeout.

import { spawnOff, type OffChild } from '../offloop/exec.js';
import os from 'node:os';
import { meterCliResult, spendOfCliResult } from '../budget/meter.js';
import type { AgentEffort } from '../../shared/providers.js';
import { officeCliRefused } from '../testmode.js';
import { withClaudeAuth } from '../claude-auth/source.js';

const TIMEOUT_MS = 60_000;
/** A bigger model thinking at an effort takes longer. */
const THINKING_TIMEOUT_MS = 150_000;
const FAILS_BEFORE_BACKOFF = 3;
const BACKOFF_MS = 10 * 60_000;
/** The most Haiku calls in any hour, whatever asks for them. */
const MAX_PER_HOUR = 40;
/** The most calls on a bigger model in any hour (Jeff's second look: about 3 an hour on a busy floor). */
export const MAX_PER_HOUR_BY_MODEL: Record<string, number> = { haiku: MAX_PER_HOUR, sonnet: 20, opus: 10 };

/** Which model a call runs on (a `claude` CLI alias; Haiku when not said) and how hard it thinks. */
export interface CallOpts {
  model?: string;
  effort?: AgentEffort;
}

/** The answer with what the call cost (priced from the office's price list) and the model that answered. */
export interface CostedAnswer {
  value: any;
  cost?: number;
  model: string;
}

export class Haiku {
  private chain: Promise<unknown> = Promise.resolve();
  private fails = 0;
  private pausedUntil = 0;
  /** When each model's recent calls were made, for its cap per hour. */
  private recent = new Map<string, number[]>();

  /** @param claude the `claude` binary, or null for no model at all (the callers' fallbacks only). */
  constructor(
    private claude: string | null,
    private env: Record<string, string>,
  ) {}

  /** Whether there's a model behind it at all (the `claude` CLI was found). */
  get available(): boolean {
    return this.claude !== null;
  }

  get enabled(): boolean {
    return this.claude !== null && Date.now() >= this.pausedUntil;
  }

  /** The model's answer as an object, or null when there's no model, it failed, or the cap is reached. */
  async ask(system: string, input: string, schema: object, opts: CallOpts = {}): Promise<any | null> {
    return (await this.askCosted(system, input, schema, opts))?.value ?? null;
  }

  /** The same, with what it cost: null when there's no answer. */
  askCosted(system: string, input: string, schema: object, opts: CallOpts = {}): Promise<CostedAnswer | null> {
    const next = this.chain.then(() => this.once(system, input, schema, opts));
    this.chain = next.catch(() => null);
    return next;
  }

  private async once(system: string, input: string, schema: object, opts: CallOpts): Promise<CostedAnswer | null> {
    if (!this.enabled) return null;
    const model = opts.model || 'haiku';
    const now = Date.now();
    const recent = (this.recent.get(model) ?? []).filter((t) => now - t < 3_600_000);
    this.recent.set(model, recent);
    if (recent.length >= (MAX_PER_HOUR_BY_MODEL[model] ?? MAX_PER_HOUR_BY_MODEL.opus)) return null;
    recent.push(now);
    // The agents' Claude credentials as they are now (claude-auth/), not as they were when the office started.
    const out = await run(this.claude!, withClaudeAuth({ ...this.env }), system, input, JSON.stringify(schema), model, model === 'haiku' ? undefined : opts.effort);
    // Priced and booked on the floor it served (budget/meter.ts): the analyzer's, Jeff's or the summary's.
    meterCliResult(out, 'analyzer', model);
    const v = out === null ? null : parse(out);
    if (v) this.fails = 0;
    else if (++this.fails >= FAILS_BEFORE_BACKOFF) {
      this.fails = 0;
      this.pausedUntil = Date.now() + BACKOFF_MS;
    }
    if (!v) return null;
    const spend = spendOfCliResult(out!, model);
    return { value: v, model: spend?.model || model, ...(spend ? { cost: spend.usage.cost } : {}) };
  }
}

/** The CLI's arguments: Haiku with no thinking, or `model` at `effort` (Claude Code's `--effort`, as the workers get it). */
export function runArgs(system: string, schema: string, model = 'haiku', effort?: AgentEffort): string[] {
  return [
    '-p',
    '--model', model,
    ...(effort ? ['--effort', effort] : []),
    '--output-format', 'json',
    '--json-schema', schema,
    '--system-prompt', system,
    '--tools', '',
    // Not the user's or the project's settings: no hooks, no MCP servers, no plugins, no transcript.
    '--setting-sources', '',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--no-session-persistence',
  ];
}

function run(claude: string, env: Record<string, string>, system: string, input: string, schema: string, model: string, effort: AgentEffort | undefined): Promise<string | null> {
  if (officeCliRefused(claude)) return Promise.resolve(null);
  const args = runArgs(system, schema, model, effort);
  return new Promise((resolve) => {
    let out = '';
    let settled = false;
    const finish = (v: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(v);
    };
    let child: OffChild;
    try {
      // A neutral directory, so it doesn't pick up a project's CLAUDE.md. Started off the event loop
      // (offloop/exec.ts): starting the claude binary holds the thread that asks for 0.6 s or more on
      // Windows, and the analyzer, the summaries and Jeff ask often (the stall pass, 2026-10-08).
      // No thinking on the cheap calls; a call at an effort thinks as the effort says (MAX_THINKING_TOKENS 0 would cancel it).
      child = spawnOff(claude, args, { cwd: os.tmpdir(), env: effort ? { ...env } : { ...env, MAX_THINKING_TOKENS: '0' }, stdin: true });
    } catch {
      return resolve(null);
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(null);
    }, effort ? THINKING_TIMEOUT_MS : TIMEOUT_MS);
    child.on('stdout', (d: string) => (out += d));
    child.on('error', () => finish(null));
    child.on('close', (code: number | null) => finish(code === 0 ? out : null));
    child.write(input);
    child.end();
  });
}

function parse(out: string): any | null {
  try {
    const res = JSON.parse(out);
    if (res?.is_error) return null;
    const v = res?.structured_output ?? (typeof res?.result === 'string' ? JSON.parse(res.result.replace(/^```(json)?|```$/g, '')) : null);
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}
