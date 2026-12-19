---
title: Autonomy levels
description: The four autonomy levels - what each one escalates to you, what needs your approval, and what always reaches you whatever the level.
weight: 2
---

The **autonomy level** decides how often the agents on a project need you. A new project's level is chosen in the **New project** flow's required autonomy step ([Create your first project](../get-started/first-project.md#autonomy-how-much-the-team-does-without-asking-you)): nothing is preselected there, 2 Guided is only recommended. Change it later per project in [Settings](../using-the-office/settings.md). A project made another way (an older caller of the setup API, a project set up by hand, or one from before the step) works at **2 Guided** unless changed, and keeps its settings.

## The levels

| Level | Leads escalate to you… | Needs your approval | Revision rounds before escalating | Quietest urgency that still alerts you |
|---|---|---|---|---|
| **1 Directive** | every outcome that changes plan, scope, design or architecture, revisions used up, anything blocked, milestones, repeated failures, budget risk; and they ask before every next step | every kind of decision | 2 | info |
| **2 Guided** *(default)* | scope, design or architecture changes; work failing review twice; anything blocking | everything except routine tasks | 2 | important |
| **3 Delegated** | milestones, repeated failures, budget risk | merges, milestones, client milestones, budget | 3 | urgent |
| **4 Autonomous** | only critical things, and budget risk | client milestones, budget | 3 | critical |

## Always escalated

Whatever the level, these always reach you: **security**, **data loss**, **client milestone**, **budget overrun**, and **blocked with no way forward**. And whatever the level, **you have the final say**.

## Hands-on actions: yours, or the team's

One table in the office (`src/shared/roster/hands-on.ts`) says who takes each hands-on action at each level; every Playbook, the prime and standup prompts, the standup's proposal kinds and Jeff's chat filings are written from it, so they can't disagree.

| Hands-on action | Who takes it |
|---|---|
| Sign in, or provide a key, token, password or other secret (also into a config file) | you, at every level |
| Contact the client (or its stakeholders, business owner or sponsor) | you, at every level |
| Spend money: raise the budget or the cost cap, buy a licence, a subscription or credits | you, at every level |
| Anything machine-wide or needing admin rights (a system-wide or all-users install, winget or choco, Studio Pro, Docker, the registry, the firewall) | you, at every level |
| Allow something at the terminal, or grant access or rights | you, at every level |
| Restart the office itself, Studio Pro, the machine, or anything shared, cloud or production | you, at every level |
| Delete or overwrite data (records, a table, a database, a backup, a force-push over history) | you, at every level |
| Merge a pull request, only after a recorded Lead review, through the office's merge path (never `gh pr merge` directly; with no merge path, it is escalated to you) | the team at **4 Autonomous**; you below |
| Install a tool the project needs, into the user profile only | the team at **4 Autonomous**; you below |
| Create a user-scope config file or a user PATH entry (never one holding a secret) | the team at **4 Autonomous**; you below |
| Restart its own processes or preview (its local preview or dev server; never a shared, cloud or production one) | the team from **3 Delegated**; you below |

What is still yours at the project's level an agent raises with `--trigger needs-human` (a standup proposal for it is the **human-action** kind, which waits for you). What the team takes itself it doesn't ask for: it does it, then posts it as an FYI (`office-workers escalate --urgency info --title "Done: …"`, with no trigger and no options), and the office records each such FYI in the [Audit log](../using-the-office/audit-log.md) as `hands-on.team-action`, with the action and whether the level allowed it (a warning when it didn't). A standup proposal for a merge at level 4 is the team's (`merge`, decided by the team) instead of waiting for you.

## FYI escalations

An escalation that your level wouldn't stop for becomes an **FYI**. It is kept and shown on the Command Center with **✓ Noted**, but makes no toast or desktop alert. Critical ones are never FYI. The Playbooks tell agents to give answer options and a recommendation only for a decision that is yours at the project's level: an FYI carries none (one with options is filed as a decision), unless the team decides it (below).

## Team decides, you may veto

At **3 Delegated** and **4 Autonomous**, some escalations are the team's to decide even when an agent raises them with options. When an agent escalates one of these **with a recommendation**, the office files it as **team decides** instead of a decision for you:

| Level | The team decides |
|---|---|
| 1 Directive, 2 Guided | nothing: every escalation with options is your decision |
| 3 Delegated | a change to the plan, a design or architecture change, work still failing review, a hands-on action the team may take at the level |
| 4 Autonomous | the same, plus a scope change, anything blocking (with a recommendation), a go-ahead to resume, a milestone-level issue, repeated failures, and an escalation with no trigger; a question goes to whoever covers Management first (below) |

Never for a critical trigger (security, data loss, a client milestone, a budget overrun, blocked with no path), a budget risk, a merge (the office's merge path checks the review, a timer never does), or anything whose title, recommendation or recommended option involves the client, money, credentials (also a secret named the way env vars name it, such as `GITHUB_TOKEN`), data loss (a delete, drop, reset or overwrite of data, a force-push), a sign-off or consent, your own instructions ("two instructions conflict"), or a hands-on action only you can take at the level, or whose title says `PM only` (the Management blocker sweep marks what only you can clear that way). The details are read too, for a hands-on action only you can take, data loss or a named secret. Those stay your decision, as before.

A team-decides escalation shows in **Needs you** as an FYI with a countdown and **Veto / change**, and doesn't count as waiting on you. The window is **30 minutes** unless you change it under **⚙️ Settings › 👥 Team › Team decides**, where you can also tick **I'm away**: then the team decides at once. When the window ends without a veto, the office answers the agent with its recommendation, through the same delivery as your own answers (it reaches the agent even if it went home), and records `escalation.auto-decided` in the [Audit log](../using-the-office/audit-log.md). The deadline is kept with the escalation, so a restart doesn't lose it: a window that ended while the office was off is decided soon after it starts.

- **Veto / change before the window ends**: it becomes your decision, with its options, like any other. Write an answer in the dialog to send it straight away.
- **Veto / change after**: the agent is told the team's decision is overruled, to undo what it did for it where it can, and what to do instead if you wrote it. When the go-ahead hasn't reached the agent yet, or the agent isn't at work, the veto replaces it as the answer owed to the agent, so it never gets the go-ahead without the veto.

Both are audited as `escalation.auto-decide-vetoed`. **✓ Noted** can't close a team-decides card in its window: the agent would never hear. Answering the card yourself in its window makes it yours: the office never answers it as well. When another agent raises the same ask while the window runs it joins the card as a +1, and a +1 that recommends something else, or asks for your decision, hands the card back to you.

At **4 Autonomous**, a `question` (with or without a recommendation, which goes along as a proposal) goes first to the member who covers Management (on an Enterprise team, the Project Coordinator), who answers the agent directly with `office-workers tell`, naming its `ESC-` id; you see it as an FYI and can take it over with Veto / change before its window ends (the member is then told not to answer). When the window ends the office closes it only if that member answered; if not, it comes to you as a decision. A question from the member who covers Management stays with you, and so does one when nobody covering Management is at work. Jeff's asks from an agent's chat follow the same rule: when his [second look](../automation/jeff-router.md#the-second-look-sonnet-with-the-projects-context) is at least 85% sure the team could answer a question at this level, it goes to the member covering the team he names (the Coordinator's own questions to the Lead named), as a *team decides* FYI you can veto; anything that stays yours comes to you.

## What changing the level does

- Every hired member's Playbook is rewritten for the new level, and the ones at work are told.
- Default **gates** of skills change with the level. For example, benching a subagent is *ask* at level 1, *propose* at 2, *tell* at 3 and *FYI* at 4. See [Skills and gates](../automation/skills.md).
- The project's **daily cost cap** is the one set for the new level. See [Models and costs](models-and-costs.md).
- At **3 Delegated** and **4 Autonomous**, a team member's finished turn no longer puts a **✅ Review** in Needs you, dings or sends a desktop notification: the team works on its own there, and what needs you comes as an escalation. Its card still shows it done. See [Quiet turns](../concepts/workers-and-worktrees.md#quiet-turns).

## How the level was set, and changing it

**⚙️ Settings › 👥 Team** says under the levels how the project's level was set: *2 Guided, chosen by Alex Lee on 20 Oct 2026* (in the New project flow; *(shared password)* when no account was signed in), *set by your organisation's policy, acknowledged by …*, *the default for a project created without the autonomy step (older caller)*, or, for a project from before the step, *No choice recorded … It keeps its settings.* The latest change since is added: *Changed from 2 Guided to 3 Delegated by Sam Okafor on 21 Oct 2026.*

Saving a new level asks first, in a window with ✕ and Esc that gives focus back to **Save settings**. It says what the change does:

- It applies to **new work**: the proposals the Leads make at the next standups, and escalations raised from now on.
- What already **waits for you keeps its status**: pending proposals, open escalations (with the alert level they were raised with) and pending subagent actions. Raising the level never approves them. Lowering it leaves what the team already decided on its own decided.
- At **4 Autonomous** the team's open pull requests stop being listed under Approvals (the office never blocked a merge; only branch protection on GitHub does).
- Every Lead at work gets its Playbook rewritten and is told the new level in a short message, as before (not while it is asking you something, nor past the daily cap; an asleep one reads its Playbook when it wakes).
- The change is recorded: `roster.autonomy` in the audit log with who, when and both levels.

**Organisation policy.** An admin can set an office-wide **Autonomy policy for new projects** under ⚙️ Settings › 👥 Team (off by default; audited as `settings.change`): limit the levels new projects may choose, or fix one level. The New project step honours it, and a later level change on Settings that leaves the policy is refused with the reason; a project's current level is never moved by it.

## Autonomy by pipeline stage

On a toolkit project you can let the stage pick the level: **⚙️ Settings › 👥 Team → Autonomy → By pipeline stage** (`/lite?tab=settings&section=team`), off by default. The project works at the first level (2 Guided unless you pick another) while the pipeline analyses, specifies and designs, and at the second (3 Delegated) once the build plan's gate, Stage 4, has passed. The office reads the gate the way the [setup panel](../using-the-office/command-center.md) does (the verdicts gate-check wrote into `index.html`, or a confirmed Stage 4 decision) once a minute, and when the stage calls for another level it changes it exactly as if you had picked it: Playbooks rewritten, the Leads at work told, the cap for the new level applied, a line in the recent activity, and `roster.autonomy` in the audit log.

While it's on, the level buttons only show the level (the stage picks it), and the Team tab's chip reads **Autonomy 2 · by stage**. A project without a pipeline keeps the level you picked. Turn it off and the level is yours to pick again.

On a project whose level was chosen in the New project step, autonomy by stage is on only if you ticked *Let the level rise to 3 Delegated once the build plan is approved* there (or turn it on here): the [budget level](../using-the-office/budget.md#budget-levels) never turns it on or off. On a project from before the step, Lean and Fast still turn it on, as they always did.

> [!TIP]
> **2 Guided** is the level recommended for a new project (a badge in the New project step, never a preselection). Move to **3 Delegated** once the build plan is approved and the team's reviews look good on the [Workers](../using-the-office/workers.md) tab, or let [autonomy by pipeline stage](#autonomy-by-pipeline-stage) make that move for you.
