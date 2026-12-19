// Jeff's judgement model in the 1D view: the words for it ("Sonnet · high"), the model and effort selects the
// team settings show (ui/roster/settings.ts, saved with 💾 Save), and the Router card's line on the Analysis tab
// (ui/jeff.ts): which models he runs on, what he cost today and over 14 days, and, for an admin, a model picker
// that saves at once (POST /api/roster/action settings, only his model changes).

import { JEFF_MODEL_NAME, JEFF_MODELS, type JeffModel, type JeffSettings, type JeffStatus, type JudgeSummary } from '../../shared/judge';
import { AGENT_EFFORTS, type AgentEffort } from '../../shared/providers';
import { h } from './dom';
import { act } from './roster/api';

/** "Sonnet · high", or "Haiku" (effort doesn't apply to Haiku). */
export function modelWords(model: JeffModel, effort: AgentEffort | undefined): string {
  return model === 'haiku' || !effort ? JEFF_MODEL_NAME[model] : `${JEFF_MODEL_NAME[model]} · ${effort}`;
}

/** His first look in words: Jev, the Haiku fallback, or neither. */
export const firstLookWords = (s: JeffStatus) => (s.state === 'jev' ? 'Jev' : s.state === 'haiku' ? 'Claude Haiku' : 'nothing (no Jev key, no Claude CLI)');

const usd = (n: number) => (n > 0 && n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`);

/** The team settings' two selects: the judgement model and its effort, written into `s` (saved with 💾 Save). */
export function jeffModelSelects(s: Pick<JeffSettings, 'model' | 'effort'>, off: boolean): HTMLElement[] {
  const model = h('select.ro-select', { disabled: off, 'aria-label': 'Jeff: Judgement model' }, ...JEFF_MODELS.map((m) => h('option', { value: m, selected: s.model === m }, JEFF_MODEL_NAME[m])));
  const effort = h('select.ro-select', { disabled: off || s.model === 'haiku', 'aria-label': 'Jeff: Effort' }, ...AGENT_EFFORTS.map((e) => h('option', { value: e, selected: s.effort === e }, e)));
  model.addEventListener('change', () => {
    s.model = model.value as JeffModel;
    effort.disabled = off || s.model === 'haiku';
  });
  effort.addEventListener('change', () => (s.effort = effort.value as AgentEffort));
  return [h('label.ro-jeff-mode', {}, h('b', {}, 'Judgement model'), model), h('label.ro-jeff-mode', {}, h('b', {}, 'Effort'), effort)];
}

/** The Router card's line: first look, second look's model, cost; an admin gets the model picker. */
export function routerLine(s: JudgeSummary, saved: (model: JeffModel) => void = () => {}): HTMLElement {
  const model = s.status.model ?? 'sonnet';
  const facts = h(
    'span.jf-model-facts',
    {},
    `First look: ${firstLookWords(s.status)} · second look: ${s.status.judging === false ? 'unavailable (no Claude CLI)' : modelWords(model, s.status.effort)}`,
    ` · ${usd(s.cost.today)} today · ${usd(s.cost.days14)} in 14 days`,
    s.cost.secondToday ? ` · ${s.cost.secondToday} second look${s.cost.secondToday === 1 ? '' : 's'} today` : '',
  );
  if (!s.admin) return h('p.jf-model', {}, facts);
  const pick = h('select.ro-select', { 'aria-label': 'Jeff: Judgement model' }, ...JEFF_MODELS.map((m) => h('option', { value: m, selected: model === m }, JEFF_MODEL_NAME[m])));
  pick.addEventListener('change', async () => {
    const next = pick.value as JeffModel;
    pick.disabled = true;
    const r = await act(s.floor, 'settings', { settings: { jeff: { model: next } } });
    pick.disabled = false;
    if (r) saved(next);
    else pick.value = model;
  });
  return h('p.jf-model', {}, h('label.ro-jeff-mode', {}, h('b', {}, 'Model'), pick), ' ', facts);
}
