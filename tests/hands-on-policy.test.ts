// The hands-on policy (shared/roster/hands-on.ts): one table of hands-on actions with tiers. Credentials, the
// client, money, admin rights, restarting the office and deleting data are a person's at every level; merging
// after review, installing a tool into the user profile and user-scope config files are the team's at
// Autonomous, restarting its own preview from Delegated. isHandsOn, the proposal kind, every level's Playbook,
// prompt and standup wording, and the audit of a team action taken all read that one table.
import test from 'node:test';
import assert from 'node:assert/strict';
import { autonomyBrief, reviewBrief, type AutonomyLevel } from '../src/shared/roster/autonomy.js';
import { HANDS_ON, handsOnAction, handsOnBrief, handsOnKind, isHandsOn, personActions, teamActions, teamMay, type HandsOnId } from '../src/shared/roster/hands-on.js';
import { askThePm, primePrompt, standupPrompt, autonomyPrompt } from '../src/server/roster/prompts.js';
import { playbook, type PlaybookContext } from '../src/server/roster/playbooks.js';
import { blockerLines, handsOnLine } from '../src/server/roster/playbook-blockers.js';
import { ROLES, type RoleId } from '../src/shared/roster/roles.js';
import { teamActionOf, TEAM_ACTION_AUDIT } from '../src/server/hands-on/index.js';

const LEVELS: AutonomyLevel[] = [1, 2, 3, 4];
const names = Object.fromEntries(ROLES.map((r) => [r.id, r.title.split(' ')[0]])) as Record<RoleId, string>;
const ctx = (level: AutonomyLevel): PlaybookContext => ({ project: 'travel-approval', name: 'Sam', level, lessons: '.ai-context/skills/project-lessons/SKILL.md', names, earlyDrafts: true });

/** Words that ask for each action, as agents write them (neutral examples). */
const ASKS: Record<HandsOnId, string[]> = {
  credentials: ['Run mxcli auth login on the build machine', 'Paste the Azure API key into .env', 'Set the DB password environment variable', 'Create a user-scope config file holding the deploy token', 'Sign in to the Mendix portal again', 'Set GITHUB_TOKEN so CI can push', 'Put MENDIX_PAT in the user .env', 'Provide the _authToken for the registry'],
  client: ['Email the client the demo link', 'Send the test plan to the client', 'Call the client about the go-live date', 'Send the stakeholders the demo link'],
  money: ['Raise the budget to $40 for today', 'Buy a licence for the PDF module', 'Increase the cost cap'],
  admin: ['Install Studio Pro 10.18', 'Install the JDK 21 on the machine', 'Needs admin rights to change the firewall', 'Add it system-wide for all users', 'Install Python with the all-users installer', 'winget install the Git CLI', 'Install node with choco', 'Run msiexec for the driver'],
  allow: ['Allow the mxcli permission at the terminal', 'Grant the bot access to the repo'],
  'restart-office': ['Restart the office so the new PATH is seen', 'Restart Studio Pro', 'Reboot the machine', 'Restart the production runtime on the cloud node', 'Restart the shared database server'],
  'delete-data': ['Delete the old records from the Request table', 'Drop the staging database', 'Reset the test database before the demo', 'Remove the old rows from the audit table', 'Force-push main to fix history', 'Run rm -rf on the exports folder'],
  merge: ['Merge PR #51 — it has sat four days', 'Please merge the feature branch', 'Merged pull request #12 after the review'],
  install: ['Install headless Chromium for the e2e tests', 'Installed the gh CLI into my user profile', 'Install Playwright browsers'],
  'user-config': ['Create a user-scope config file for mxcli', 'Add the tools folder to the user PATH'],
  'restart-own': ['Restart the preview so the new theme loads', 'Restart my dev server', 'Restart the local runtime'],
};

test('the table: every action has its asks, a person\'s rows come first, and team rows say from which level', () => {
  assert.deepEqual(Object.keys(ASKS).sort(), HANDS_ON.map((a) => a.id).sort());
  const firstTeam = HANDS_ON.findIndex((a) => a.tier === 'team');
  assert.ok(HANDS_ON.slice(firstTeam).every((a) => a.tier === 'team'), "a person's rows come first, so words that name both are the person's");
  for (const a of HANDS_ON) assert.equal(a.tier === 'team', a.from !== undefined, a.id);
  for (const [id, lines] of Object.entries(ASKS)) for (const line of lines) assert.equal(handsOnAction(line)?.id, id, line);
});

test("credentials, the client, money, admin rights, restarting the office and deleting data are a person's at every level", () => {
  const person: HandsOnId[] = ['credentials', 'client', 'money', 'admin', 'allow', 'restart-office', 'delete-data'];
  for (const l of LEVELS) {
    for (const id of person) {
      assert.ok(personActions(l).some((a) => a.id === id), `level ${l}: ${id}`);
      for (const line of ASKS[id]) {
        assert.equal(isHandsOn(line, l), true, `level ${l}: ${line}`);
        assert.equal(handsOnKind(line, l), 'human-action', `level ${l}: ${line}`);
      }
    }
  }
  // A user-scope config file is the team's at Autonomous, but not one holding a secret.
  assert.equal(isHandsOn('Create a user-scope config file for mxcli', 4), false);
  assert.equal(isHandsOn('Create a user-scope config file holding the deploy token', 4), true);
  // An install that needs admin rights is the person's even where installs are the team's.
  assert.equal(isHandsOn('Install the JDK 21 on the machine', 4), true);
  assert.equal(isHandsOn('Install the JDK 21', 4), false);
});

test("team actions: the PM's below their level, the team's from it (Autonomous: merge, install, user config; Delegated: its own preview)", () => {
  const from: Partial<Record<HandsOnId, AutonomyLevel>> = { merge: 4, install: 4, 'user-config': 4, 'restart-own': 3 };
  for (const [id, level] of Object.entries(from) as [HandsOnId, AutonomyLevel][]) {
    for (const l of LEVELS) {
      for (const line of ASKS[id]) assert.equal(isHandsOn(line, l), l < level, `level ${l}: ${line}`);
      assert.equal(teamActions(l).some((a) => a.id === id), l >= level, `level ${l}: ${id}`);
    }
  }
  assert.deepEqual(teamActions(1), []);
  assert.deepEqual(teamActions(2), []);
  assert.equal(handsOnKind('Merge PR #51', 4), 'merge');
  assert.equal(handsOnKind('Install headless Chromium', 4), 'task');
  // Without a level: whether it names any hands-on action at all (the old reading).
  for (const lines of Object.values(ASKS)) for (const line of lines) assert.equal(isHandsOn(line), true, line);
  for (const line of ['Build the login page', 'Add an API key field to Settings', 'Merge the Request and Trip entities', 'Install the Marketplace module docs in the wiki', 'Restore the deleted page', 'Remove the mock data from the seed script', 'Add a GitHub token field to Settings']) assert.equal(isHandsOn(line), false, line);
});

test("every level's rendered prompt and Playbook agree with the table", () => {
  for (const l of LEVELS) {
    const brief = handsOnBrief(l);
    assert.ok(autonomyBrief(l).includes(brief), `autonomyBrief ${l}`);
    assert.ok(autonomyPrompt(l).includes(brief), `autonomyPrompt ${l}`);
    assert.ok(primePrompt('lead-developer', 'Sam', l).includes(brief), `primePrompt ${l}`);
    const book = playbook('lead-developer', ctx(l));
    assert.ok(book.includes(brief), `playbook ${l}`);
    assert.ok(book.includes(handsOnLine(l)), `playbook blockers ${l}`);
    assert.deepEqual(blockerLines('lead-developer', undefined, names, l).filter((x) => x.includes('Hands-on asks')), [handsOnLine(l)]);
    const up = standupPrompt('lead-developer', '2026-10-13', '2026-10-13 09:00', '', l);
    const [pmLine] = brief.split('\n');
    for (const a of personActions(l)) {
      // Each action only a person can take is listed as the PM's, in the brief, the blockers line and the standup question; never as the team's.
      for (const text of [pmLine, handsOnLine(l).split(' At this level the team')[0], up.split('\n').find((x) => x.startsWith('A hands-on action'))!]) assert.ok(text.includes(a.label), `level ${l}: ${a.id} as the PM's`);
      assert.ok(!brief.split('\n')[1].includes(a.label), `level ${l}: ${a.id} not the team's`);
    }
    for (const a of teamActions(l)) {
      assert.ok(brief.split('\n')[1].includes(a.label), `level ${l}: ${a.id} as the team's`);
      assert.ok(!pmLine.includes(a.label), `level ${l}: ${a.id} not the PM's`);
      assert.ok(up.includes(`What the team takes itself at this level (`) && up.includes(a.label), `level ${l}: standup ${a.id}`);
    }
    // The old fixed list (install a tool, restart a preview as a person's) is gone from every level that lets the team.
    if (l === 4) assert.doesNotMatch(pmLine, /install a tool|merge a pull request|restart your own/);
  }
});

test('the Playbook template gives options only for a decision the PM owns at this level, and one rule per level', () => {
  for (const l of LEVELS) {
    const r = reviewBrief(l, 'docs/team/x.md');
    assert.match(r, /\[--option "A" --option "B" --recommend "A"\]/);
    assert.match(r, /Give `--option` and `--recommend` only for a decision the Project Manager owns at this level/);
    assert.match(r, /an FYI with no options/);
    // Where the team decides, a recommendation alone is team decides: never "an FYI with options is filed as a decision" beside it.
    if (l >= 3) {
      assert.match(r, /give `--recommend` alone: it is filed as \*team decides\*/);
      assert.doesNotMatch(r, /an FYI with options is filed as a decision/);
    } else assert.match(r, /an FYI with options is filed as a decision/);
  }
});

test('the ask-the-PM rule is level-aware: no merge as the PM’s at Autonomous, options only for what the PM owns where the team decides', () => {
  for (const l of LEVELS) {
    const a = askThePm(l);
    assert.ok(primePrompt('lead-developer', 'Sam', l).includes(a), `primePrompt ${l}`);
    assert.ok(playbook('lead-developer', ctx(l)).includes(a), `playbook ${l}`);
    assert.equal(/merge a PR/.test(a), l < 4, `level ${l}: merge as the PM's`);
    assert.equal(/anything with options or that needs an answer is a decision/.test(a), l < 3, `level ${l}`);
  }
});

test('the Management blocker sweep marks what only the PM can clear, so team decides never takes it', () => {
  const book = playbook('pm', ctx(4));
  assert.match(book, /the title starting `PM only:`/);
});

test('a team action taken: an FYI naming it is audited once, allowed or not by the level', () => {
  assert.equal(TEAM_ACTION_AUDIT, 'hands-on.team-action');
  const fyi = (title: string, level: AutonomyLevel, fyiToo = true) => ({ fyi: fyiToo, title, details: '', level });
  const done = teamActionOf(fyi('Done: installed headless Chromium into the user profile', 4));
  assert.deepEqual(done && { id: done.action.id, allowed: done.allowed }, { id: 'install', allowed: true });
  assert.equal(teamActionOf(fyi('Done: installed headless Chromium', 2))?.allowed, false, 'below the level it is recorded as outside the policy');
  assert.equal(teamActionOf(fyi('Done: pasted the token into .env', 4))?.allowed, false, "a person's action is never allowed");
  assert.equal(teamActionOf(fyi('Merge PR #51', 4, false)), undefined, 'an ask (not FYI) is not a team action taken');
  assert.equal(teamActionOf(fyi('Done: the login page', 4)), undefined);
  for (const a of HANDS_ON) assert.equal(teamMay(a, 4), a.tier === 'team');
});
