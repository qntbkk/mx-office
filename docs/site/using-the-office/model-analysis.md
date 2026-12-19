---
title: Analysis
description: Which model does well on which kind of task, recent runs with cost, time and quality, and Jeff · Router's judgements.
weight: 7
aliases: [/docs/using-the-office/analysis]
---

The **📊 Analysis** tab answers *which model should I use for this?* with numbers from your own runs.

![Analysis](../images/model-analysis.png)

## Controls

- **This project** or **All projects**.
- Group by **Model** or **Model + effort**.
- **↻ Re-analyse** (admin) records every worker again.

## 🏆 Leaderboard

One row per model: score, number of runs, PRs merged, quality, how often `mx check` came out clean, average cost, average working time, average wall time and human nudges. Each row breaks the score into its parts.

**How scores are computed**: Quality 35%, Success 30%, Efficiency 20%, Autonomy 15%.

## 🧩 Model × task type

A matrix of models against kinds of task. It shows, for example, which model does well on architecture and which on routine pages.

## 🕑 Recent runs

The last 25 runs with model, task, cost, time and outcome. Runs that can't be ranked are folded away.

## Jeff · Router

A section on Jeff, the office's quick judge:

- his pill: his judgement model and effort (**Sonnet · high**), or, with no Claude CLI for the second look, **Jev live**, **on Haiku** or **unavailable**;
- a line with which model gives the first look (Jev or Claude Haiku) and the second, what he cost the project today and over 14 days, and how many second looks ran today; an admin also gets a **Model** picker (Haiku, Sonnet, Opus) that saves at once;
- one card per judgement, **🙋 Waiting on you** and **🏷️ Issue triage**: its mode (Off, Shadow, On), how often he agrees with the office's own rule, how many he judged and acted on, the Jev and Haiku split, his average latency, and 14 days of bars;
- **Recent disagreements**: when, which judgement, the subject, what Jeff said (and *held: …* when he held it back: no real ask, raised already, not sure enough), what the rule said, and who answered (Jev or Haiku, plus the second look's model).

Switch a judgement to **On** once he agrees with you. See [Jeff · Router](../automation/jeff-router.md).

## What we have learned so far

In our runs, **Sonnet 5.5** gave the best value, **Opus 5.5** the highest quality, and **Haiku 4.5** struggled with Mendix work. Check your own numbers here. See [Models and costs](../teams-and-agents/models-and-costs.md).
