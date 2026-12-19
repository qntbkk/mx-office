---
title: The team model
description: The Project Manager, the Project Coordinator, the four Leads and their subagents - each role's mission, rules and default model.
weight: 1
---

## The roles

| Role | Mission | Its subagents | Toolkit skills it works from (examples) |
|---|---|---|---|
| **Project Manager: you** | The final say. Approve proposals, merges and milestones; answer escalations; set the autonomy level. | none | none |
| 🧭 **Project Coordinator** | Keeps the plan, coordinates the Leads, runs the daily standup, summarises escalations for you. | none | conversion-runbook, iterative-build-loop, close-the-loop |
| 🎨 **Lead Designer** | Reviews and approves design changes: Atlas design system, wireframes, page layouts. | UI/UX Designers | design-artifacts, ui-review-loop, learned-page-patterns |
| 🛠️ **Lead Developer** | Does all the programming. **The only one who writes to the Mendix model** (`mxcli exec`). | Developers (draft and check MDL) | architecture-blueprint, walking-skeleton, mdl-cookbook-microflows |
| 🧪 **Lead Tester** | Approves testing and improves the test framework. Mission: fewest bugs, highest quality. | Testers (unit tests `tests/*.test.mdl`, Playwright `tests/e2e`) | testing-shape, e2e-harness-base, journey-proof |
| 📈 **Chief Analyst** | High-quality business requirements (the BRD), analysis of each app's development cycle, R&D. Writes a weekly insight memo. | Business Analysts, Data Analysts | interview-protocol, brd-generation, app-analysis |

This is the **Enterprise** team. A Solo or Startup team has fewer agents, and each team is covered by one of them: see [Team shapes and coverage](team-shapes.md). There, the 🧑‍🚀 **Solo Lead** (role id `solo-lead`) runs the whole project alone with every subagent type, and is the one writer of the `.mpr`.

The **Project Coordinator** (role id `pm`) is an agent. The **Project Manager** is always the human: anyone signed in with the office password, that is, an admin.

**⚖️ Jeff · Router** sits beside the Coordinator on the org chart. He is staff, not an agent: you can't hire or bench him. See [Jeff · Router](../automation/jeff-router.md).

## Names and models

- Each role gets a name when the roster is made (Ada, Grace, Linus…). Rename it with ✏️ on its card.
- Every role starts on **Sonnet 5.5**. Change the model in the hire window (dropdown) or with **🧠** on the card; it applies from the next hire. The Data Analyst subagent defaults to Haiku.
- Names and models are per project.

## Rules every role follows

They are written into each role's **Playbook** in the project. See [Playbooks and journals](playbooks-and-journals.md).

- **One writer per Mendix app.** Only the Lead Developer applies changes to the `.mpr`. Everyone else drafts, checks and reviews. The Lead Tester may write, but only under `tests/`.
- **Review loop.** A Lead reviews every subagent result and continues, sends it back, or escalates. See [The review loop](review-loop.md).
- **Skills and gates.** Each member's skills say what it may do and how: ask you, propose, tell the Coordinator, or FYI. See [Skills and gates](../automation/skills.md).
- **Team journals.** Each team writes dated entries to `docs/team/<team>.md`: kickoffs, reviews, handoffs, proposals.
- **Team labels.** Each team's work carries a `team:<team>` label.

## Hiring and staffing

Hire members on the [Org chart](../using-the-office/org-chart.md). Hiring is admin-only. A member that was benched comes back as a fresh session, primed with its handoff note. See [Benching and handoffs](benching-and-handoffs.md).

## Helper hires

An agent can ask for an extra worker with `office-workers hire` or the `hire_worker` MCP tool (a Lead running two test suites at once, say). That worker is **not on the team**: it has no role, no Playbook and costs money by the hour. So on a project with a team (anyone on its roster hired), an agent's hire does not start. It becomes a card under **✅ Approvals**, and so in **Needs you**, with:

- **who asks** (and their role), and **why**: the `--reason` they gave, else the first line of the task;
- the **model** it would run on: the one asked for; with only a provider named, that provider's own default; with nothing named, the office's default worker's at the time of asking. It is written into the request, so Approve starts exactly what the card shows, even if the office's default worker changes in the meantime;
- the **estimated cost**, per hour and per busy day: the median of what one worker on the same model family spent in a day on this project, else on the office's other projects, else a default rate, with the hour taken as a quarter of a busy day. The card says which;
- the **desk** it would get, and the task folded away.

**✅ Approve** starts it exactly as the agent asked (the next free desk if that one was taken meanwhile), and the agent is told who it got, where and on which branch. If the asking agent isn't at work any more (benched or sent home), Approve refuses, because nobody would give the helper its work: wake the agent first, or Reject. A member woken as a new session gets the answer in that session. If the agent can't be told (the spend cap is reached, or the project is on hold), the answer still stands and you get a warning to pass it on. **❌ Reject** asks why (optional) and tells the agent, through the usual delivery, not to start one another way. Until you answer, the agent was told *Asked the Project Manager to approve hiring a helper on &lt;model&gt;; wait for the answer*. Asking again for the same task joins the same card, and one agent can have at most 3 waiting. Cards are kept on disk (`<office data>/hire-guard/<project>.json`), so they survive a restart. Each step is in the audit log: `worker.hire-ask`, `worker.hire-approve`, `worker.hire-reject`.

A task the **Task queue** board agent queues would start a worker too. So on such a project it goes the same way: it becomes a helper hire card from the board agent, not a queue entry. Telling the board agent to queue a task is no way round your approval.

Leads are never hired this way: hire them from the Org chart with their fixed names. A worker an agent hired is tagged **off-team · hired by &lt;agent&gt;** on the floor, on the [Agents page](../using-the-office/workers.md) and in the [budget](../using-the-office/budget.md). One hired before helper hires needed approval is recognised by who created it. A worker a person hired is labelled **not on the team · hired by &lt;person&gt;** on the Agents page, in the budget and in the Org chart's **Not on the team** list.

The [autonomy table](autonomy.md#helper-hires)'s **helper hires** row is off at every level. Under the approvals, **Let agents hire without asking** lets this project's agents start helpers at once (still tagged off-team); **Ask me first again** turns it back. A project without a team hires as it always did.
