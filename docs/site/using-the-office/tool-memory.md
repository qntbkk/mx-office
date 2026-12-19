---
title: Tools the office remembers
description: What agents install for a project (a Python, a JDK, a Playwright browser, npm and pip packages, installers) is kept office-wide, so the next project reuses it instead of downloading it again.
weight: 2.36
---

A migration's agents often install things on the office's computer before they can work: a real Python 3 in place of the Microsoft Store's stub, a JDK for the toolkit, the Playwright browser build their tests need, a pip package for a report script. Without a memory, the next project's agents find and download each of them again.

The office keeps a list of what its agents installed, **office-wide** (not per project), and the agents ask it before downloading anything.

## How agents use it

Every agent's Playbook says, under *Tools the office already has*:

1. **Before downloading or installing anything**, ask: `office-tools find <name>` (MCP `tools_find`). When the office has it on this computer, or its installer in the office's cache, the answer says where and the command to reuse it, and the agent uses that.
2. **Right after installing one**, record it: `office-tools record --name … --version … --kind … --path … --command "…"` (MCP `tools_record`), with `--file` for an installer or archive it downloaded.

A name finds its other names (`python3` and `py` find a recorded `python`; `jdk` finds `temurin-jdk`; `chromium` finds `chromium-headless-shell`), and a version is a prefix (`3.12` finds `3.12.7`). An entry whose folder is gone from the computer is still listed, marked *gone*, with the command that installs it again. The commands are on the [office-workers CLI](../reference/office-workers-cli.md#tools) page.

Whether an agent may install something at all is still the project's rule: the Playbook's hands-on asks and the autonomy level decide that. The memory only makes sure the same thing isn't fetched twice.

## What is kept

| Field | What |
|---|---|
| Name, version, kind | `system` (a program), `npm`, `pip`, `playwright` (a browser build), `java`, `mendix-module`, `mendix-widget` |
| Where | The folder or program it is installed as, and the command that installs or uses it |
| Installer | An installer or archive the agent downloaded (`.msi`, `.exe`, `.zip`, `.tar.gz`, `.whl`, `.jar`…), copied once into the office's cache with its sha256 |
| Checksum | The sha256 of the installed file, when the path is one file |
| Who and when | The project it was first installed for, the agent, the date, every project that recorded it or was given it, and how often it was reused |

- The list is `<data>/library/tools/tools.json` and the cache `<data>/library/tools/cache/` ([Data locations](../administration/data-locations.md)). The cache keeps at most 2 GB, measured on disk; past that, the least recently used installers go first (their entries stay, without the file). An installer that can't be deleted right now (open, or being scanned) stays counted and is tried again next time; a file no entry points at any more (an older copy a new record replaced, one a Forget couldn't delete) is swept.
- Only installer-like files are cached, and never a file from the office's own data folder.
- Nothing secret is kept: user names and passwords in URLs, token parameters and `…PASSWORD=`, `…TOKEN=` in a command are taken out first.
- Each record is in the [audit log](audit-log.md) (`tool-memory.recorded`, by the agent, on its project).

## Marketplace modules and widgets

They aren't tools agents install: an agent asks for one with `office-marketplace add`, and the office's own package library keeps the package ([Add from Marketplace](marketplace.md)). A `mendix-module` or `mendix-widget` record is only a pointer, never copied, and `office-tools find` for a package the library keeps answers with the `office-marketplace add` line for it.

## On the setup panel

The project's setup panel has a **🧰 Remembered tools** section below the [machine check](../integrations/toolkit.md#machine-check) (after the setup, the panel's small version keeps it once something is remembered): each tool, its version and kind, where it is (or that it's gone), which project and agent installed it and when, and the installer cache's size. The list is the same on every project.

Admins have **Forget** on each row: after a confirm, it takes the entry off the list and deletes its cached installer (`tool-memory.forgotten` in the audit log). What is installed on the computer stays where it is.

The machine check reads the list too: a row that isn't green names first what the office already has for it (*The office remembers python 3.12.7 at … : reuse it instead of downloading it again*, then where to point `JAVA_HOME` or `PYTHON`, or the command).
