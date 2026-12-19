---
title: The toolkit
description: The mxcli-project-toolkit - its stages from P (kickoff) to 7 (cutover), the ✋ gates that need a CONFIRMED decision, where the office's clone comes from, and how the office shows it.
weight: 3
---

The **mxcli-project-toolkit** is the process every project follows. It is an open-source toolkit with a public upstream repository on GitHub; the office can also run from a fork of it. It ships 120+ skills the roles read, scripts for setting up a project, and a gate check.

## The stages

| Stage | Name | Gate |
|---|---|---|
| **P** | Kickoff | |
| **0** | Triage & scope | ✋ |
| **1** | Analysis | |
| **2** | Requirements | |
| **3** | Architecture & design | ✋ |
| **4** | Build plan | ✋ |
| **5** | Build | |
| **6** | Test | |
| **7** | Cutover | |

A **✋ gate** needs an explicit `CONFIRMED` decision in the project's `PROJECT.md` (`## Decisions`). The agents record it only when you (or the client) say so. A ✋ gate is not the same as a team member's [skill gate](../automation/skills.md) (ask, propose, tell or FYI).

## In the office

- The **wizard** creates a new project's Mendix app at the repository's root (`mx create-project`), runs the toolkit's `init-project.sh`, installs its pre-commit hook, writes `intake.md`, records the Stage P decisions and runs `gate-check.sh`. See [Create your first project](../get-started/first-project.md).
- The Command Center's **🧰 Project setup** panel shows stages **P to 4** with their status (from `intake.md` and the gate check), the next step and open questions, and **🔄 Re-check gates**, and the project's [🩺 Machine check](#machine-check). It goes away once Stage 4 is confirmed. See [Command Center](../using-the-office/command-center.md#project-setup).
- Everything the office starts for a project (its agents and shells, queue workers, **🔄 Re-check gates**, the wizard's toolkit runs, the live app) gets the keys in the project's `.claude/toolkit.env` (`MXBUILD_PATH` and the rest) over the office's own environment. The toolkit's scripts let the environment win over `toolkit.env`, so without this an `MXBUILD_PATH` the office was started with would build every project with that one mxbuild. A project without `toolkit.env` keeps the office's environment. The wizard writes `MXCLI_VERSION=nightly` there: there is no per-project mxcli version.
- Each project runs on its **own pinned commit** of the toolkit (a read-only copy in the pins folder next to the clone, `<clone>-pins/<sha12>`), not on whatever the shared clone is on, and its session-start ritual no longer pulls. The setup panel's Toolkit line and the progress bar's 🧰 chip show the commit and the newer ones on the clone's `origin`; **Update toolkit** previews the gate verdicts with the new commit before moving the pin. See [Toolkit versions](../administration/toolkit-versions.md).
- A **✋ MANUAL** stage puts *Stage X waits for your sign-off* in Needs you once it's the stage in play (every stage before it PASS or WAIVED). gate-check can't certify such a stage from files (it reports Stage 5, Build, MANUAL from the first run): its verdict is a CONFIRMED row in PROJECT.md's Decisions. **Sign off** tells the team lead *Signed off: Stage X* with that row to add.
- The project summary's phase dots follow `PROJECT.md`.

## Stage waivers need you

gate-check can mark stages done without their work: `--adopt <stage> --reason "…"` writes `Adopted at stage: <stage> — <reason>` into `PROJECT.md` and marks every stage before it (never P) **WAIVED**, and `--waive <stage>` does the same for one stage (`Waived stage <N>: <reason>`). The toolkit even prints the adoption as the way past its own Build hold. The register's mode lines do it too: `Build type: poc` makes Stages 0 to 4, 6 and 7 *not owed (mode: …)* while they are empty, and an `Entry mode:` such as requirements-driven, existing-app or a-la-carte skips stages of its own. So the office treats any such waiver an agent adds as your decision:

- It reads the register's waiver lines and the build log's `TOOLKIT-ADOPTED-AT` / `STAGE-WAIVED` lines on the default branch **and the team's recent branches** (local and on GitHub), every two minutes and soon after main moves.
- A waiver added after the project's first version of `PROJECT.md`, or one the toolkit marked **human-pending** (an adoption past the design or build plan stage under `Interview mode: auto`), is an urgent card in Needs you, raised for the agent who committed it: *Ava waived Stages 0–4: approve / reject*, with the reason, the commit and where it is. A waiver already in the first `PROJECT.md` is how the project joined the toolkit: no card. A `Build type:` or `Entry mode:` line set while the project was still at intake (no Decisions row for Stages 0 to 7 yet) is the project's shape: no card either; changed after that, or taken out and put back, it is a card like any other waiver (*Ava waived Stages 0, 1, 2, 3, 4, 6 and 7*).
- Until you approve it, the stages it waives **don't count as done** once it is on the default branch: the stage strip, the progress bar, the setup panel, the sign-off card, autonomy by stage and the budget's stage show what gate-check found under the waiver (*Waived by an agent, waiting for the Project Manager's approval*). A waiver from the entry mode or build type (*not owed (mode: …)*) is held only while a mode line changed mid-project waits for you.
- **Approve** (✅, or the card's Approve option) makes the stages count as done. Any other answer, Reject or a reply in your own words, leaves them not done; the agent is told to take the waiver line out of `PROJECT.md` (for an adoption, also the ✋ ASSUMED Decisions row `--adopt` wrote with it; for a mode line, to put it back) and finish the stages. Picking the ⭐ **Reject** option and then pressing ✅ Approve rejects: when the words name an answer, they win over the button. Both are in the audit log (`stage-gate.waiver-approved`, `stage-gate.waiver-rejected`), and the agent is told what the decision means after its turn. A waiver put back after you rejected it asks again.
- If the waiver line goes from `PROJECT.md` on main and every branch while its card is open, the card says so.
- Every role's Playbook says never to adopt or waive past a gate, or change the `Build type:` / `Entry mode:` line to make stages not owed; whoever covers Management always escalates any of them at once.

The office's record of the waivers it has seen is `<data>/stage-gate/<project>.json` ([Data locations](../administration/data-locations.md)).

## Build waits for the architecture and the build plan

Build doesn't start until **Stage 3 (Architecture & Design)** and **Stage 4 (Build Plan)** are clear: passed on a CONFIRMED decision, signed off by you in the office, waived by the entry mode or at the project's start, or waived by an agent with your approval (above). A sign-off row in the register clears a stage gate-check hasn't looked at again yet (PENDING or MANUAL), never a **FAIL**: that is something gate-check examined and found wrong. A PASS that rests only on a Decisions row **ASSUMED by auto-mode** (`Interview mode: auto`; `--adopt` writes one too) isn't clear either, unless you approved the adoption that wrote it or signed the stage off. Until then the office **holds Build**:

- Every Claude worker on the project has a guard (`bin/build-guard.js`, a PreToolUse hook on its Bash and PowerShell tools and its subagent tool) that, while Build is held, denies **model writes** (`mxcli exec`, `fix`, a write in `mxcli -c`, the toolkit's `bin/exec.sh` …) and the Lead Developer's **Build dispatches** (the toolkit's `mdl-agent`, and the `developer` subagent sent to build or draft MDL). The agent is told what is missing and what still works.
- **Planning and architecture work is never held**: drafting `architecture/` files, `build-plan.md`, module briefs and ADRs, `mxcli check`, every read, tests and docs go on. A `developer` dispatch to draft the architecture or the build plan goes through.
- No stage verdicts at all (gate-check can't run, below) hold Build too: the office can't see the stages clear.
- The first held call raises **one card** for the agent held: *Build held: Stage 3 and Stage 4 not clear yet*, saying what each stage is and what was tried. **Allow Build for 4 hours** / **for 24 hours** (or reply *Allow Build for 8 hours*, up to 72) lets Build through until then; the office holds it again afterwards while the stages still aren't clear. **Keep holding** tells the agent to finish the stages first, and no new card comes for four hours. Picking the ⭐ **Keep holding** option and then pressing ✅ Approve keeps holding: the words win over the button. Both answers are in the audit log (`build-hold.allowed`, `build-hold.kept`, `build-hold.allow-ended`), and every held call is too (`build-hold.denied`).
- Once both stages are clear, the hold ends by itself: the open card closes and the agents held are told Build may go.
- The Lead Developer's Playbook says what is held and that the card is the only way to allow Build early; whoever covers Management steers the team to finish the stages, never to adopt or waive them.

While Build is held the project's `.agent-office/build-hold.json` says why (the guards read it); the hold's record, your allowance and its card are in `<data>/build-hold/<project>.json`.

## Stage unknown

When the office can't tell a toolkit project's stage for **20 minutes** (gate-check gives no verdicts, its latest try failed with only an older commit's verdicts to show, or the budget still books spend to no stage), Needs you gets one card for whoever covers Management: *Stage unknown: gate-check can't run (&lt;its first error line&gt;)*. It says since when, what is true meanwhile (no stage on the strip, or the last verdicts' stage when there are older ones; spend booked to **Setup / stage unknown** when it is; and whether Build is held: older verdicts that pass Stages 3 and 4 keep Build going) and to run the [machine check](#machine-check) on the project's board, with what the last one found. **Checked the machine: run gate-check again** runs gate-check and the machine check again (and asks again 20 minutes later if it still can't run); **Leave it for now** asks again in four hours. The card closes by itself once the stage is known again.

## Machine check

First-run setup checks the office: Node, Git, gh, Claude Code, Studio Pro, mxcli, jq, the toolkit. Each project also gets a **🩺 Machine check** for what its agents need on the office's computer, and every row is run, not only looked for:

| Row | What it does | Red when |
| --- | --- | --- |
| **Java** | Runs `java -version` from `JAVA_HOME` in the project's `.claude/toolkit.env` (else the office's `JAVA_HOME`, else `java` on PATH) | There's no java there, or it doesn't run |
| **Python 3** (toolkit projects) | Runs `PYTHON` (the project's `toolkit.env`, or the office's environment) and then `python3`, `python` and `py` in turn, as the toolkit's scripts do; the Microsoft Store's `WindowsApps` stubs never count. A `PYTHON` that doesn't work while one on PATH does is a warning naming it | No working Python 3 (only a stub, or a Python 2) |
| **Playwright browser** | Looks in the Playwright cache (`PLAYWRIGHT_BROWSERS_PATH`, else `%LOCALAPPDATA%\ms-playwright`) for the `chromium_headless_shell` build the office's playwright-core expects, and gives the `npx playwright-core@<version> install chromium-headless-shell` command | No Playwright Chromium at all (another build is a warning) |
| **PostgreSQL login (Live app)** | A real `select 1` with psql as the Live app's own login (`AGENT_OFFICE_LIVE_DB_*`, else `live-app.json`, else `postgres`). The password goes to psql in its environment only and is never shown | PostgreSQL answers but refuses the login (nothing answering, or no psql, is a warning: the Live app is optional) |
| **jq**, **mxcli** | First-run setup's own checks, with its **🔧 Fix** | Missing |
| **Git Bash** and **Toolkit doctor** (toolkit projects) | Runs the project's toolkit `bin/doctor.sh --quick <project>` in Git Bash and shows each of its FAIL and WARN lines with the notes under them, and its verdict. A bare `bash` (Linux, or a Mac without Homebrew's) is looked up on PATH, as the setup runs it. Without bash, one row says doctor couldn't run | Git Bash is missing, or doctor has a FAIL line |

It runs **before the setup hires the project team**: a red row stops the **Hire the project team** step with what to fix, and nobody is hired until the check is green (fix it, then **Retry** the setup). It also runs on **🔄 Re-check** (admins: the section's own **🔄 Re-check machine**, or **🔄 Re-check gates**), and when the *Stage unknown* card's answer asks for gate-check again.

- A red check raises **one card** (never a second while it is open): *Machine check: 2 things to fix before the team is hired*, listing each red row and what fixes it. **I fixed it: check the machine again** runs it again (still red: a new card); **Leave it for now** puts the card off for four hours, never the hold on hiring. A green check closes the card.
- In the section a row first-run setup can fix (Git Bash, jq, mxcli) has its **🔧 Fix**, the same plan, confirm and progress window as on the first-run page. Java, Python 3, the Playwright browser and the PostgreSQL login say what to do or the command to type.
- A row that isn't green says first what the office already has for it, when an agent recorded one that is still on this computer: *The office remembers python 3.12.7 at C:\…\python.exe (installed for &lt;project&gt; on 2026-12-18): reuse it instead of downloading it again*, then how (point `JAVA_HOME` or `PYTHON` at it in `toolkit.env`, or the command). See [Tools the office remembers](../using-the-office/tool-memory.md).
- Each check is in the audit log (`project-preflight.checked`, with the rows' status; `project-preflight.cleared`, `project-preflight.later`). The last check is kept in `<data>/project-preflight/<project>.json`.
- doctor.sh writes its receipt in the project's `.claude/.doctor-receipt` (and adds it to `.gitignore` when it isn't there yet), as it does when the toolkit's `exec.sh` runs it.
- A test office never probes the machine: its check is scripted (green, or with `AGENT_OFFICE_FAKE_SETUP=1` the same fresh laptop as first-run's fakes: a Store python stub and a refused PostgreSQL login).

The section is on the setup panel. Once the setup is done (Stage 4 confirmed), and on a Mendix project that isn't a toolkit one, a small **🧰 Project setup** panel keeps just the machine check (while a row is red or warns, a check runs, or the office can't tell the stage) and, on a toolkit project, [the remembered tools](../using-the-office/tool-memory.md) (once something is), so the hire refusal and the cards always point at something on the page.

## Where it is

The office uses the folder picked in **Settings → Connections → Folders**, else `AGENT_OFFICE_TOOLKIT_DIR`, else the first of these in your home folder that exists: `mendix-toolkit` (where first-run setup clones it), `agent-spike\mendix-toolkit`, `agent-spike\mxcli-project-toolkit`. Projects run from pins of it in the `-pins` folder next to it.

**Where the clone comes from.** First-run setup offers to clone the toolkit for you. Its Git URL field starts on the **public upstream repository**; you can type a fork's URL instead. Git makes the URL you cloned the clone's `origin`.

**Remotes.** The office never adds, changes or pushes to the clone's remotes. It reads two, if they're there:

- `origin`: fetched for the Toolkit line and for new projects' pins (a new project starts on `origin`'s default branch, or on the clone's HEAD when that has commits `origin` hasn't). With no `origin`, nothing is fetched: new projects start on the clone's HEAD, and the Toolkit line counts newer commits up to that HEAD.
- `upstream`: only compared, so the Toolkit window can say how far `origin` is behind (and ahead of) it. See [Syncing a fork with upstream](../administration/toolkit-versions.md#syncing-a-fork-with-upstream).

A clone made by first-run setup has only `origin`; a fork you set up by hand may have both.

> [!NOTE]
> Some toolkit versions had a Windows problem where commits hung in the toolkit's pre-commit hook (a path loop). If commits hang, check that your toolkit commit has the fix. See [Agents and GitHub problems](../troubleshooting/agents-and-github.md#commits-hang-in-a-toolkit-project).

## See also

- [Toolkit versions](../administration/toolkit-versions.md): pins, Update toolkit, and syncing a fork.
- [Reusable skills and knowledge](../architecture/reusable-skills-and-knowledge.md): how toolkit skills, company brains and lessons relate.
- [Components](../architecture/components.md).
