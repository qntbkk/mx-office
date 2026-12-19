---
title: Approvals
description: Everything waiting for the Project Manager in one list - escalations, proposals, subagent actions, merges and the cost cap.
weight: 12
---

The **✅ Approvals** tab collects everything waiting for the Project Manager on this project. The badge on the tab is its count.

![Approvals](../images/approvals.png)

## What appears here

| Item | Comes from | You can |
|---|---|---|
| 🚩 **Escalations** | An agent's `office-workers escalate`, a handoff note's `AWAITING-PM:` line, Jeff (when On), or an *ask* gate | Reply, Approve, Reject |
| 📝 **Proposals** | The standup | Approve, Reject, Change |
| 🧰 **Subagent actions** | A Lead's warn, bench or swap-model whose gate is *propose* | Approve, Reject |
| 🙋 **Helper hires** | An agent's `office-workers hire` (or `hire_worker`) on a project with a team: who asks, why, the model, the estimated cost per hour and per busy day, the desk ([Helper hires](../teams-and-agents/team-model.md#helper-hires)) | Approve (starts it as asked), Reject (with why, told to the agent) |
| 🔀 **Merges** | Team pull requests ready to merge, when your level asks you to approve merges (levels 1 to 3) | Review on GitHub |
| 💸 **Daily cost cap reached** | The project's cap for its level is spent | Raise it in Settings |

Open escalations are in Jeff's order when his **Priority** is on, with the **🧑‍⚖️ #1 · resolve first** chip beside the top one. See [Jeff · Router](../automation/jeff-router.md#priority-which-escalation-first).

The top of the tab says which autonomy level is set, and: *You, the Project Manager, always have the final say.* With a helper hire waiting, a line under it says agents' hires wait for you, with **Let agents hire without asking** (and, once on, **Ask me first again**). When there's nothing: *Nothing needs you right now.*

See [Autonomy levels](../teams-and-agents/autonomy.md) and [Escalations](../teams-and-agents/escalations.md).
