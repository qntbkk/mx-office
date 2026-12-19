// Team decides' settings per project, at <data>/auto-decide/<floor>.json: the veto window in minutes (30 unless
// the project set another) and whether the Project Manager is away (then the team decides at once). Shown and
// changed on ⚙️ Settings › 👥 Team (admins); each change is audited as settings.change with what it was and
// what it became. Small, rare writes through a temporary file; a missing or bad file is the defaults.

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cleanAutoDecide, MAX_VETO_MINUTES, type AutoDecideSettings } from '../../shared/auto-decide.js';
import { audit, human } from '../audit/index.js';

export class AutoDecideStore {
  private cache = new Map<string, AutoDecideSettings>();
  constructor(private readonly dataDir: string) {}

  private file(floorId: string) {
    return path.join(this.dataDir, 'auto-decide', `${floorId.replace(/[^A-Za-z0-9_.-]/g, '_')}.json`);
  }

  /** The project's settings (the defaults when it never chose). */
  get(floorId: string): AutoDecideSettings {
    let s = this.cache.get(floorId);
    if (!s) {
      let raw: unknown;
      try {
        raw = JSON.parse(readFileSync(this.file(floorId), 'utf8'));
      } catch {
        // None yet (the usual case): the defaults.
      }
      s = cleanAutoDecide(raw);
      this.cache.set(floorId, s);
    }
    return { ...s };
  }

  /** Changes what `patch` names ({vetoMinutes?, away?}); the settings now, or why not. */
  set(floorId: string, patch: Record<string, unknown>, who: { name: string; accountId?: string }, now = Date.now()): AutoDecideSettings | string {
    const before = this.get(floorId);
    const next: AutoDecideSettings = { ...before };
    const changed: ('vetoMinutes' | 'away')[] = [];
    if (patch.vetoMinutes !== undefined) {
      const v = patch.vetoMinutes;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 1 || v > MAX_VETO_MINUTES) return `vetoMinutes is a number of minutes from 1 to ${MAX_VETO_MINUTES}`;
      if (Math.round(v) !== before.vetoMinutes) ((next.vetoMinutes = Math.round(v)), changed.push('vetoMinutes'));
    }
    if (patch.away !== undefined) {
      if (typeof patch.away !== 'boolean') return 'away is true or false';
      if (patch.away !== before.away) ((next.away = patch.away), changed.push('away'));
    }
    if (!changed.length) return before;
    next.by = who.name;
    next.at = now;
    const file = this.file(floorId);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(next));
    renameSync(`${file}.tmp`, file);
    this.cache.set(floorId, next);
    for (const k of changed) {
      audit.record({
        floor: floorId,
        actor: human(who.name, who.accountId),
        action: 'settings.change',
        target: { kind: 'setting', id: `auto-decide.${k}`, label: k === 'away' ? 'Team decides: Project Manager away' : 'Team decides: veto window' },
        summary: k === 'away' ? `${next.away ? 'Marked the Project Manager away: the team decides at once' : 'Marked the Project Manager back: the veto window applies again'} (${who.name})` : `Set the team-decides veto window to ${next.vetoMinutes} min (was ${before.vetoMinutes} min) (${who.name})`,
        details: { before: { [k]: before[k] }, after: { [k]: next[k] } },
        severity: 'notice',
      });
    }
    return { ...next };
  }

  /** A deleted project's settings go with it. */
  forget(floorId: string): void {
    this.cache.delete(floorId);
    rmSync(this.file(floorId), { force: true });
  }
}
