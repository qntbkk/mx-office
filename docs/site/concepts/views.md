---
title: The views
description: Every project as its 1D view (the Command Center, board and tabs), its 2D Office view (the project from above in pixel art) and its 3D view (the same floor in three dimensions) - what each is for and how to go between them.
weight: 3
aliases:
  - using-the-office/3d-view
---

Every project has two main views, and a 3D view of its office. All of them show the same project, live.

| View | Address | What it's for |
|---|---|---|
| 🗂️ **1D view** | `/lite?floor=<id>` | Where every project opens: the Command Center first, then the board, the agents, the team and the other tabs. Daily work. Works on a phone. |
| 🗺️ **2D Office view** | `/pixel?floor=<id>` | The project from above in pixel art: team zones, Jeff's glass room, benched Leads on their breaks, every agent at its desk. |
| 🧊 **3D view** | `/office3d?floor=<id>` | The same floor in three dimensions, which you can turn, move and zoom. Needs WebGL 2; see [The 3D view](#the-3d-view). |

## Going between them

- **Go to Office** in the 1D view's top bar opens the 2D Office view of the same project. It's the only way in: Home, the project switcher, the launcher, notifications and links all open the 1D view.
- **Return to Project** in the 2D Office view's top bar goes back to the 1D view of the same project, on its Command Center.
- **View in 3D** in the 2D Office view's toolbar **⋯** opens the 3D view of the same project. **Back to 2D** in the 3D view's top bar goes back to the 2D Office view, and **Return to Project** to the 1D view.
- **Developer | Project Management**, at the top right of every project page in the 1D view, switches the same project between its [Developer view](../using-the-office/developer-view.md) (the running app with its explorer and panel) and Project Management (every other page, with the navigation), without a reload.

## The 3D view

The 3D view (`/office3d?floor=<id>`) shows the project's floor in three dimensions, built from the same floor plan as the 2D Office view: the walls with their windows and doors, each team's patch of floor in its colour, the desks with their monitors and chairs (the back office's too, once the floor is built out), the board agents' kiosks, the meeting room behind its glass, Jeff's glass Router room with him at his desk (click it for his card), the Issues, Task queue and Pull Requests boards, the TV and the services board, the whiteboard, the bookshelf, the lounge, the kitchen, the gong, the elevator and the plants. The floor is in the project's colours (its palette in the elevator), with the project's name written on it. The walls between you and the room drop to a low edge as you turn, so you can always see in. Every agent on the project is a small figure at its desk (or on a bean bag, behind a board agent's kiosk, or round the meeting table), in its own colour, with its name over its head and a ring at its feet in its status colour: teal **working**, amber **waiting on you** (a question or a permission, or finished and not looked at yet), pale grey **idle** (ready, asleep, or done and seen) and red **blocked** (its folder was deleted, or its tests keep failing). The legend is under the status line. As agents change, only they change: a new status recolours them, and a move to another desk walks them over. Its top bar is the 2D Office view's: **OFFICE 3D · &lt;project&gt;**, **Back to 2D**, **Return to Project** and the bar's icons. Its toolbar has the project's status line, **− Fit +** and **⋯** (next agent waiting, fit, Back to 2D, and the keys).

- **Mouse**: drag to turn the office, right-drag (or Shift-drag) to move it, the wheel to zoom. On a touch screen, drag with one finger to turn and pinch to zoom.
- **Pointing and clicking** does what it does on the 2D Office view, with the same hover cards: click an agent (or its name) for its terminal, right-click (or long-press) it for its menu, click a free desk or bean bag to give someone new work there, and click a board, the whiteboard, the meeting table, the TV, the bookshelf, the elevator or a kiosk for its window.
- **Keys**: arrows move, **Q** / **E** turn, **+** / **=** / **−** zoom, **0** fits the whole floor, **N** opens the next agent that needs you and slides the view over to them, **Esc** closes the menu.
- **Keyboard and screen reader**: **Tab** from the top bar reaches a list of who's here (each with their status and desk, the ones blocked or waiting on you first) and what's in the room. The person focused lights up in the view; **Enter** opens their terminal and **Shift+F10** (or the menu key) their menu; a thing's button does what clicking it does. The list is out of sight until it has focus.
- **What it needs**: a browser with WebGL turned on (every current Chrome, Edge, Firefox and Safari has it, unless it's turned off or the graphics driver is blocked). The view only draws when something changes, so an idle office costs the graphics card nothing.
- **When it can't draw in 3D** it says why and opens the 2D Office view of the same project after a moment (or at once, with **Open the 2D Office view**). That happens when WebGL 2 isn't available (WebGL 1 alone isn't enough), when your system asks for less motion (*reduce motion* in Windows, macOS or the browser), when it draws under 20 frames a second for about 3 seconds, or when the graphics card stops drawing it. `?fallback=off` in the address skips the speed and motion checks (see [URL parameters](../reference/url-parameters.md#3d-view-office3d)).

## The old 3D and Retro views

The office used to have a cartoon 3D office you walked around in, at `/`, and Retro, the same world in chunky pixels. Both are removed, with their models and everything only they used; the 3D view above is new and much smaller. Old addresses still work: a bare `/` or `/index.html` opens Home, and links like `/?view=3d`, `/?3d=1&view=retro` or `/?gfx=low` open the 1D view (of the project the link named, `?floor=<id>`, or the one you were last on; Home when there's none). An old link to the old 3D view's docs page lands here.

## Color themes

The **🎨** button picks a theme: **Portal (Light)** and **Portal (Dark)** (the default), **Clean (Light)** and **Clean (Dark)**, **Fun**, **Fun (Dark)** and **Terminal** (black and phosphor green). It applies to every view, Home and these docs, and stays in step across your open tabs. See [Top bar & menu](../using-the-office/top-bar-and-menu.md#color-themes).
