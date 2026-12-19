// What the office's things open, for both of the office's views (the 2D Office view, pixel.ts, and the
// 3D view, office3d.ts): the boards' actions (queue an issue, give it to an agent, ask about it, go to
// someone's desk, the meeting), the meeting room's window with its links to terminals and PRs, and what
// each thing about the room opens or says (pixel/hotspots.ts).

import type { Net } from '../net';
import { store } from '../state';
import { openMeeting } from '../ui/meeting';
import { openPull } from '../ui/pull';
import { openBoard } from '../ui/boards';
import { openQueue } from '../ui/queue';
import { openServices } from '../ui/services';
import { openWhiteboard } from '../ui/whiteboard';
import { clip } from '../ui/dom';
import { trackTitle } from '../../shared/jukebox';
import type { BoardActions } from '../ui/github/prompts';
import type { HotspotActions } from '../pixel/hotspots';
import { openDocs } from './flatmenu';
import type { WorkerActions } from './workers';

export interface OfficeActions {
  /** What a board's buttons do (ui/boards, ui/pull). */
  boardActions(): BoardActions;
  /** The meeting room's window. */
  showMeeting(): void;
  /** What the boards, the whiteboard, the meeting table, the kiosks and the rest open or say; the teams' signposts from `zones` (none in the 3D view). */
  hotspotActions(zones?: HotspotActions['zones']): HotspotActions;
}

export function officeActions(net: Net, workers: WorkerActions): OfficeActions {
  function boardActions(): BoardActions {
    return {
      queue: (prompt, title, issue, provider, model, effort) => net.send({ t: 'queue.add', prompt, title, issue, provider, model, effort }),
      assign: (prompt, title, issue) => workers.send(`🤖 ${title}`, { initial: prompt }, issue),
      ask: (context, title) => workers.send(`✍️ ${title}`, { context }),
      goToDesk: (deskId) => {
        const w = store.workerAtDesk(deskId);
        if (w) workers.open(w.id);
      },
      meeting: () => showMeeting(),
    };
  }
  function showMeeting() {
    openMeeting(net, {
      openTerminal: workers.open,
      openPr: (id) => {
        const w = store.workers.get(id);
        const it = w?.pr && store.pulls.items.find((p) => p.number === w.pr!.number);
        if (it) openPull(it, net, boardActions());
        else if (w?.pr) window.open(w.pr.url, '_blank', 'noopener');
      },
    });
  }
  function hotspotActions(zones: HotspotActions['zones'] = () => []): HotspotActions {
    return {
      board: (kind) => openBoard(kind, net, boardActions()),
      queue: () => openQueue(net, { openTerminal: workers.open }),
      whiteboard: () => openWhiteboard(net),
      meeting: showMeeting,
      floors: () => location.assign('/home'),
      services: () => openServices(),
      docs: openDocs,
      station: (kind, deskId) => workers.askStation(kind, deskId),
      hired: (deskId) => !!store.workerAtDesk(deskId),
      counts: () => ({
        issues: store.issues.items.filter((i) => i.state === 'OPEN').length,
        pulls: store.pulls.items.filter((p) => p.state === 'OPEN').length,
        queue: store.queue.tasks.filter((t) => t.status !== 'done').length,
        services: store.services.items.length,
      }),
      zones,
      say: {
        jukebox: () => (store.jukebox.on ? `♪ ${trackTitle(store.jukebox)}` : 'Off'),
        machine: () => `CPU ${Math.round(store.machine.cpu)}% of ${store.machine.cores} cores · memory ${Math.round((store.machine.memUsed / Math.max(1, store.machine.memTotal)) * 100)}%${store.machine.pressure ? ` · ${store.machine.pressure}` : ''}`,
        whiteboard: () => (store.drawing.length ? `✏️ ${store.drawing.length} drawing on it now` : 'Draw on it together, live'),
        meeting: () => {
          const m = store.meeting.current;
          return m?.status === 'running' ? `In a meeting: ${clip(m.title, 60)}` : 'Agents work through a question or a task together';
        },
      },
    };
  }
  return { boardActions, showMeeting, hotspotActions };
}
