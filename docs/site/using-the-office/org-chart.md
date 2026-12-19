---
title: Org chart
description: The team as an org chart - hire with a model, wake, bench, rename, change model, edit skills and manage subagents.
weight: 10
aliases: [/docs/team]
---

The **🏢 Org chart** tab shows the project's team under **This project's team** and its count (*3 of 5 hired (2 at work, the rest benched)*: a benched member still holds its seat): the **Project Coordinator** and **Jeff · Router** on top, the four **Leads** below. These are the seats the project's Playbooks name. Anyone else at a desk is not among them: they are listed apart in **Not on the team** at the bottom.

![The org chart](../images/org-chart.png)

On top of the tab: an **Autonomy N · Name** chip (it opens Settings), and **💸 paused** when hiring is paused by the cost cap.

## A member's card

- Its icon, name, title and status.
- What it's doing now, and facts: **🧠 model · 💵 cost · ⏳ benched in N min · 🪑 benched for · 📝 handoff kept**.
- Its **subagents**, folded (see below), and its journal `📓 docs/team/<team>.md` with the latest entry.

## Actions

| Button | Who | Does |
|---|---|---|
| **🤝 Hire** | admin | Starts the member. Pick a **model** (Fable 5.1, Opus 5.5, Sonnet 5.5, Haiku 4.5) and an optional first task. |
| **👥 From your agents** | admin | On a seat with no session: hire one of this project's [agents](agents.md) into it, in a fresh session (other projects' agents behind **Show agents from other projects**). One working on another project is moved here (benched there first, its handoff note staying there) only after you confirm. |
| **👤 Profile** | anyone | Opens its agent profile: its projects and dates. See [Agents](agents.md). |
| **⏰ Wake** | anyone | Wakes an asleep member in its saved session. |
| **🖥️ Terminal** | anyone | Opens its terminal. |
| **🧰 Skills** | admin edits | Its skills and gates. See [Skills and gates](../automation/skills.md). |
| **🪑 Bench** | admin | Asks it to write a handoff note, then clears its session. Only when it's idle or asleep. |
| **✏️** | admin | Renames it (up to 24 characters; unique across the office, and its agent profile takes the name). |
| **🧠 model** | admin | Changes its model. Applies from the next hire. |

## Jeff's card

*Jeff · Router (Jev)*, *Staff · the office's quick judge, not an agent*. You can't hire or bench him. **📊 His judgements** opens the Analysis tab. See [Jeff · Router](../automation/jeff-router.md).

## Subagents

Each Lead's card has its subagents folded under one line, *👥 Subagents · 2 team · 1 ad-hoc*. Open it to see two groups:

- **Team subagents**: the ones the team's coverage defines (a Lead Tester's Testers, a Chief Analyst's Business and Data Analysts), each with its first name (*Nia*).
- **Ad-hoc helpers**: any other subagent type the Lead used for a job (*general-purpose*, *Explore*, one it made itself). They are tagged **ad-hoc** and go by their type, not a person's name, because they are not part of the team. They go by their type everywhere else too: in the approvals, their detail, the 2D view, the activity and their Lead's messages. They have no **✏️ Rename**.

Each row shows:

- grade, name (an ad-hoc helper's type) and model;
- *N runs · X% accepted · N reworks*, and 📉 when it underperforms;
- its state: *active*, *⚠️ warning* or *🪑 benched until HH:MM*.

Admin buttons for subagents: **⚠️ Warn**, **🪑 Bench**, **🔁 Model** (haiku, sonnet, opus, or the Lead's), **✏️ Rename** (team subagents only) and **✅ Reinstate**. See [Subagents](../automation/subagents.md).

## Not on the team

At the bottom, **👷 Not on the team** lists everyone at a desk who isn't one of the team. A worker an agent hired shows *off-team · hired by &lt;agent&gt;*, including one hired before helper hires needed approval. A worker a person hired from a desk, or from a task they queued, shows *not on the team · hired by &lt;person&gt;*. Each row also shows who approved it and when, and has **🖥️ Terminal**. Board agents at their stations, meeting seats and shells are left out. These workers are not named in any Playbook, and the budget and the Agents page label them the same way. When a helper hire is still waiting for you, the strip says so, with **✅ Open the approvals**. With none of either, the strip isn't shown. See [Helper hires](../teams-and-agents/team-model.md#helper-hires).
