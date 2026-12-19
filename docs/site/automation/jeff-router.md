---
title: Jeff · Router
description: Jeff, the office's quick judge - powered by Jev with a Claude Haiku fallback, and a second look on Sonnet (high effort) with the project's context before he acts; Off, Shadow and On modes; priority sorting of escalations; his key file; and what data leaves the laptop.
weight: 1
aliases: [/docs/jeff]
---

**Jeff · Router** is staff, not an agent. He is the office's quick judge, powered by **Jev**: TypeSafe AI's fast "System One" model, which answers typed questions about a piece of text. He sits beside the Project Coordinator on the org chart, and in his own glass room in the 2D view.

## What he judges

| Judgement | Question | The office's own rule | When **On**, Jeff… |
|---|---|---|---|
| 🙋 **Waiting on you** | An agent just ended its turn. Is it waiting on the Project Manager? | It is *needs input*, or has an open escalation | raises the escalation the agent forgot (important, *blocked*), when he's sure (≥ 0.7), the rule says no, its message really asks you something (see [When he escalates](#when-he-escalates)) and his [second look](#the-second-look-sonnet-with-the-projects-context) is at least 85% sure it's a new ask; at Autonomous a question the team could answer goes to the member covering that team instead |
| 💬 **The lead's chat** | The same, for whoever covers Management (the Coordinator, or the lead on a Solo or Startup team) | It filed an escalation in that turn | files the ask for it, titled *From the chat: …* (`question`, or `needs-human` for a hands-on action), when its last message really asks you something; the same ask once a day at most, and another open escalation doesn't hold it back |
| 🏷️ **Issue triage** | A new issue appeared. Which team is it for? | Its `team:` label | labels an unlabelled issue when he's sure (≥ 0.75) |
| 🧑‍⚖️ **Priority** | An escalation is open. How soon should the Project Manager resolve it? | Urgency, then age | puts the escalation lists in his order, with a chip (see below). Advisory only |

## Modes

Set each judgement in [Settings](../using-the-office/settings.md) → **Jeff · Router**:

- **Off**: never asked.
- **Shadow** (the default for Waiting on you and Triage): asked, and his verdict is logged next to the office's own rule. He never acts.
- **The lead's chat** is **On** by default: the lead's asks used to reach the Project Manager only when they asked it, so its asks are filed straight away. Set it back to Shadow (or Off) in the same section. No extra model calls: he was already asked in Shadow.
- **On**: he acts as above. **Priority** is Off or On only, and On by default: it only orders lists, so there is nothing to watch in shadow first.

Watch the **Jeff · Router** section of the [Analysis](../using-the-office/model-analysis.md) tab. It shows how often he agrees with the rule and the recent disagreements. When he agrees with *you*, switch that judgement to On.

## When he escalates

With **Waiting on you** On, **When to escalate** (⚙️ Settings › ⚖️ Jeff · Router, `/lite?tab=settings&section=jeff`) says what it takes for him to raise an escalation the office's rule missed:

- **Only a real ask** (the default, `agree`): he says it's waiting *and* the end of its last message (its last three paragraphs) asks you something: a question put to you, a request or approval (*should I…*, *can you…*, *waiting on you*, *until you decide*, *needs your approval*, *for you to merge*), or an `AWAITING-PM:` line. *Waiting on you* counts only as the agent's own wait and not denied (*none of mine is waiting on you* isn't one), and someone else's ask passed on (*I'm still waiting on your decision on Sophie's request*) isn't one either, unless it's a question. A progress report (*Still running: …*, *I also told Keith…*), a condition (*If you meant something else, tell me*) or the future (*Merging it will need your approval when I open its PR*) isn't one. When he says it's waiting but there's no real ask, nothing is raised: the row is logged as a disagreement, marked *held: no real ask* on the Analysis tab.
- **His say-so** (`model`): his verdict alone is enough, as he worked before. Progress reports get escalated too.

Then, before anything is raised, his [second look](#the-second-look-sonnet-with-the-projects-context) decides. Either way he never raises what the agent already raised: an escalation of its own about the same (the same title, or nearly) that is open, or was answered in the last 6 hours, is *held: raised already*. An ask that names an escalation (`ESC-<id>`), its decision id, or a command Claude Code denied is folded into that escalation and never filed again (see [Escalations](../teams-and-agents/escalations.md#one-that-names-another-escalation-or-the-same-decision)). When the rule already says it's waiting (it's *needs input*, or has an open escalation), there is nothing for him to raise.

> [!NOTE]
> Agents raising the same thing are merged too: an agent's `office-workers escalate` whose title matches an open escalation on the project (nearly word for word) adds a **+1 from** *name* with its details to that one instead of opening a second, and the agent hears your answer as well. See [Escalations](../teams-and-agents/escalations.md).

## The second look: Sonnet with the project's context

The first look (Jev, or Claude Haiku) is quick and cheap: *is there an ask at all?* When it says yes and he is about to act (the judgement is **On**, the office's rule missed it, the message really asks something, and it isn't the same title as one the agent raised), a second look on the project's **judgement model** reads the ask with what decides it:

- the project's escalations **open now**, and those **answered in the last 6 hours** (title and answer), numbered so he can name one;
- the project's **autonomy level**, what the team decides itself there (with your veto, see [Autonomy](../teams-and-agents/autonomy.md)), the hands-on actions the team may take, and what stays yours at every level (the client, money, credentials, security, data loss, a sign-off or consent, your own instructions or deadline);
- the plan deadline as the team wrote it down: the first line naming a deadline (or due date, target date, go-live) in the project's `architecture/build-plan.md`, else in `PROJECT.md` (*none recorded* otherwise);
- the agent's own last answered card.

He answers four things: is it **new**, the same as one **open** or **answered** (by meaning, not words), or **no ask** at all; could **the team** answer it at this level, and who (you, or the team whose member should); how **urgent** it is; and how **sure** he is. He acts only at **85% or more**:

| Second look | What happens | On the Analysis tab |
|---|---|---|
| New ask, yours | raised to you as before; *urgent* when he says so, else *important*; his line (*Jeff's second look (Sonnet): a new ask, high priority, 92% sure: …*) is in its details | acted |
| New ask the team could answer, at Autonomous | filed as a *team decides* question for the member covering the team he named (Management's own questions go to the Lead named, never back to itself): you see an FYI with a veto window, as for the agents' own (see [Autonomy](../teams-and-agents/autonomy.md#team-decides-you-may-veto)). Below Autonomous, or anything that stays yours, it comes to you | acted, *→ name* |
| The same as one open or answered in the last 6 hours, naming it | nothing raised | *held: raised already* |
| The same as one open or answered, naming none on the list | raised to you (a duplicate it can't point to isn't held) | acted |
| No ask | nothing raised | *held: no real ask* |
| Under 85% sure | nothing raised | *held: not sure enough* |
| No answer (the call failed, timed out, or hit the hourly cap) | raised to you on his first look, never routed; its details say the second look was unavailable | acted |

With no Claude CLI at all there is no second look, and the first look's call stands. Shadow never asks it (nothing would be acted on).

**Model and effort.** ⚙️ Settings › ⚖️ Jeff · Router → **Judgement model** (Haiku, **Sonnet**, Opus) and **Effort** (low to max, **high**), or the **Model** picker on his card on the Analysis tab (admins). A project saved before the second look existed gets Sonnet at high effort. Effort doesn't apply to Haiku. Sonnet calls are capped at 20 an hour office-wide (Opus 10), on a runner of their own, so a long think never holds up the quick first looks; on a busy project he needs about 3 an hour.

## The same ask in other words

When an agent's new escalation matches no open one by title, and **Waiting on you** isn't Off (Shadow counts), Jeff is asked whether it asks you for the same thing as one of the project's open ones: the same decision, the same action, the same missing secret or access, however it's worded. He reads the new title and the start of its details, and the newest 8 open escalations' titles and details, redacted like everything he reads. Only a pick he's at least **85%** sure of joins it as a +1; *none*, a lower confidence, no answer within 10 seconds or any failure raises it as its own. He's asked at most 30 times an hour per project, and the Haiku fallback's own hourly cap applies too.

This is what would have turned mx-spike's nine escalations about two CI secrets (*Set repo secret …*, *One command to set the e2e secret …*, *Secret 404 …*) into what they were: two asks.

## Priority: which escalation first

With **Priority** on (the default, ⚙️ Settings › ⚖️ Jeff · Router → **Priority**: Off or On), Jeff rates every open escalation that isn't FYI, once, and again at most once an hour or when its text changes. He picks a level, from *Can wait days* to *Blocking work right now, or a critical risk*, and says how true two things are: *agents are stopped until you answer* (blocking) and *delaying it risks security, data loss, budget overrun or a client milestone* (risk). The office turns that into a score:

```text
score = 100 × (0.45 × level + 0.35 × blocking + 0.20 × risk)  +  20 × blocking × min(1, hours open / 24)
```

So an old blocker climbs past a fresh one of the same weight, while an old nice-to-have doesn't climb at all.

- **Needs you** on the [Command Center](../using-the-office/command-center.md) (the Overview) and the [Approvals](../using-the-office/approvals.md) tab list the open escalations in his order, under the note *Sorted by Jeff · Router — resolve from the top*.
- Beside each card is a chip: **🧑‍⚖️ #1 · resolve first**, then **#2**, **#3**… Hover it for *Jeff (Jev) ranks this #1: blocking 92%, risk 40%* and his level.
- A **critical** or **urgent** escalation he hasn't rated yet (just raised, or he's down) stays above his list; other unrated ones go below it.
- Off, or nothing rated yet: the lists keep their usual order (urgency, then age).

It only orders the lists: nothing is answered, raised or hidden for you.

## Jev and the Haiku fallback

- With a key, Jeff's first look asks Jev (`api.typesafe.ai`), with a 3-second timeout.
- Without a key, while Jev is failing (2 failures in a row skip it for 5 minutes), or when Jev doesn't answer, the first look runs on **Claude Haiku** through the `claude` CLI, up to 40 calls an hour.
- If neither answers, the office keeps its own rule.
- He is named after his judgement model: **Jeff (Sonnet)**, and his pill says **Sonnet · high**; hover it for where the first look answers from. With no Claude CLI for the second look he shows as **Jeff (Jev)**, or **Jeff (on Haiku)** on the fallback.

## What he costs

His card on the Analysis tab says which model gives the first look and the second, and what he cost the project **today** and over **14 days** (both looks; Jev isn't priced), with how many second looks ran today. The Budget tab books the same calls under *Jeff (the Router)*.

## His key

The launcher passes only the **path** of the key file: `AGENT_OFFICE_JEV_KEY_FILE` pointing at `~/.agent-office-jev-key`. The office reads the file's first line (re-reading it at most every 30 seconds). You can set `TYPESAFE_API_KEY` instead.

> [!IMPORTANT]
> Workers never get the key: both variables are removed from every worker's environment. Never print or paste the key file.

## What data leaves the laptop

With a key, an agent's last message and new issues' text go to TypeSafe. Before they leave:

- tokens and secrets are **redacted** (GitHub tokens, `sk-…` keys, Slack tokens, AWS keys, `Bearer …`, private keys, and the value of `token=`, `password=` and similar);
- the text is **clipped to 4000 characters** (the end of an agent's last words, the start of an issue).

Without a key, the same text goes to Claude Haiku instead. The second look goes to the judgement model through the `claude` CLI: the end of the agent's message (up to 5000 characters) and the titles and answers of the project's open and recently answered escalations, all redacted the same way.

## Where his verdicts are kept

`<office data>/judge/<project>.jsonl`, one line per verdict: when, which judgement, the subject, Jev or Haiku, the model, how long it took, Jeff's verdict, the rule's, whether they agree, whether he acted, why he held back, what it cost, the second look (its model, new/open/answered/none, the escalation it named, team or not, who, priority, how sure, what came of it), and the first 300 characters of the text. The file is trimmed past 5000 lines.
