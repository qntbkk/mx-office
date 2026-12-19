// The people in the 3D view (src/client/office3d/): how each is doing in one of four colours (status.ts),
// where they are from their desk (diff.ts placeOf), what changed between two looks at the floor's workers
// (diff.ts diffPeople), the list's line for each (list.ts), and the figures brought up to date without
// building them again (people.ts): a new status swaps a material, a move walks them over.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Mesh, type Group } from 'three';
import { STATUS_COLOR, STATUS_WORDS, statusOf } from '../src/client/office3d/status.js';
import { diffPeople, placeOf, seenOf, unchanged, type Seen } from '../src/client/office3d/diff.js';
import { personLine } from '../src/client/office3d/list.js';
import { officePeople } from '../src/client/office3d/people.js';
import { BEANBAGS, DESK_BY_ID, KIOSK, MEETING_SEATS, STATIONS, builtDesks, deskSeat } from '../src/shared/layout.js';
import type { WorkerInfo } from '../src/shared/protocol.js';

const root = path.join(import.meta.dirname, '..');
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

function worker(id: string, more: Partial<WorkerInfo> = {}): WorkerInfo {
  return { id, kind: 'agent', deskId: 'desk-1', name: `Ada ${id}`, color: '#3b82f6', status: 'working', acked: false, createdBy: 'test', createdAt: 1, cols: 80, rows: 24, viewers: [], viewerIds: [], ...more };
}

test('each person is working, waiting on you, idle or blocked, in the colours the legend shows', () => {
  const cases: [Partial<WorkerInfo>, string][] = [
    [{ status: 'working' }, 'working'],
    [{ status: 'starting' }, 'working'],
    [{ status: 'needs_input' }, 'waiting'],
    [{ status: 'done', acked: false }, 'waiting'],
    [{ status: 'done', acked: true }, 'idle'],
    [{ status: 'idle' }, 'idle'],
    [{ status: 'exited' }, 'idle'],
    [{ status: 'offline' }, 'idle'],
    // Its folder gone, whatever it's doing; tests failing again and again while it works.
    [{ status: 'needs_input', lost: { branch: 'here' } }, 'blocked'],
    [{ status: 'working', action: 'failing' }, 'blocked'],
    // A failing run from before it stopped isn't blocked: it's how it is now that counts.
    [{ status: 'done', acked: true, action: 'failing' }, 'idle'],
  ];
  for (const [w, want] of cases) assert.equal(statusOf(worker('w', w)), want, JSON.stringify(w));
  // The 2D Office view's working and waiting colours (pixel/overlay.ts STATUS_DOT), and the legend under the toolbar with every one.
  const overlay = readFileSync(path.join(root, 'src/client/pixel/overlay.ts'), 'utf8');
  assert.match(overlay, new RegExp(`working: '${STATUS_COLOR.working}'`));
  assert.match(overlay, new RegExp(`needs_input: '${STATUS_COLOR.waiting}'`));
  const html = readFileSync(path.join(root, 'src/client/office3d.html'), 'utf8');
  const legend = html.slice(html.indexOf('class="o3d-legend"'), html.indexOf('</p>', html.indexOf('class="o3d-legend"')));
  for (const s of Object.keys(STATUS_COLOR) as (keyof typeof STATUS_COLOR)[]) assert.match(legend, new RegExp(`background:${STATUS_COLOR[s]}"></i>${STATUS_WORDS[s]}<`), s);
  assert.equal(new Set(Object.values(STATUS_COLOR)).size, 4, 'four colours, all different');
});

test('everyone is where the 2D Office view has them: at their desk facing it, on a bean bag, behind a kiosk', () => {
  // Facing: three.js's front (+z) turned rotY points from where they are toward what they face.
  const facing = (p: { rotY: number }) => ({ x: Math.sin(p.rotY), z: Math.cos(p.rotY) });
  for (const d of [...builtDesks(2), ...MEETING_SEATS]) {
    const p = placeOf(d.id)!;
    const seat = deskSeat(d);
    assert.ok(near(p.x, seat.x) && near(p.z, seat.z) && p.sit === 'chair', d.id);
    const f = facing(p), toDesk = { x: d.x - p.x, z: d.z - p.z };
    assert.ok(f.x * toDesk.x + f.z * toDesk.z > 0.8, `${d.id} faces its desk`);
  }
  for (const b of BEANBAGS) assert.deepEqual({ ...placeOf(b.id), rotY: 0 }, { x: b.x, z: b.z, rotY: 0, sit: 'beanbag' }, b.id);
  for (const s of STATIONS) {
    const p = placeOf(s.id)!;
    // Standing on the wall side of the kiosk, facing into the room, as pixel/people.ts draws them.
    assert.ok(near(p.x, s.x) && near(p.z, s.z - KIOSK.stand) && p.sit === false, s.id);
    assert.ok(facing(p).z > 0.99, `${s.id} faces the room`);
  }
  assert.equal(placeOf('nowhere'), undefined);
  assert.equal(placeOf('desk-1')?.sit, 'chair');
  assert.ok(DESK_BY_ID.size > 30);
});

test('between two looks at the floor: who came, who left, who moved, whose status or colour changed, who was renamed', () => {
  const a = worker('a'), b = worker('b', { deskId: 'desk-2' }), c = worker('c', { deskId: 'desk-3' });
  const before = new Map<string, Seen>([a, b, c].map((w) => [w.id, seenOf(w)]));
  assert.ok(unchanged(diffPeople(before, [a, b, c])), 'the same workers: nothing to do');
  // A worker.update that only changes what it's doing (its activity line) is nothing for the scene.
  assert.ok(unchanged(diffPeople(before, [{ ...a, activity: 'Reading files' }, b, c])));
  const d = worker('d', { deskId: 'beanbag-1' });
  const diff = diffPeople(before, [{ ...a, deskId: 'desk-9' }, { ...b, status: 'needs_input' }, d]);
  assert.deepEqual(diff.add.map((w) => w.id), ['d']);
  assert.deepEqual(diff.remove, ['c']);
  assert.deepEqual(diff.move.map((w) => w.id), ['a']);
  assert.deepEqual(diff.recolor.map((w) => w.id), ['b']);
  assert.deepEqual(diff.rename, []);
  // Looked at (done → acked) is a status change too; a new shirt colour and a new name.
  const done = new Map([[a.id, seenOf({ ...a, status: 'done' })]]);
  assert.deepEqual(diffPeople(done, [{ ...a, status: 'done', acked: true }]).recolor.map((w) => w.id), ['a']);
  const other = diffPeople(before, [{ ...a, color: '#ff0000', name: 'Grace' }, b, c]);
  assert.deepEqual([other.recolor.map((w) => w.id), other.rename.map((w) => w.id), other.move], [['a'], ['a'], []]);
});

test("the list says who, how they are and where, for a screen reader", () => {
  assert.equal(personLine(worker('a', { name: 'Ada', status: 'needs_input', deskId: 'desk-5' })), 'Ada · waiting on you · Desk 5');
  assert.equal(personLine(worker('b', { name: 'Bo', status: 'idle', deskId: 'nowhere' })), 'Bo · idle');
});

test('the figures are brought up to date, never built again: a status swaps a material, a move walks them over', () => {
  const people = officePeople();
  const figure = (id: string) => people.root.getObjectByName(`worker-${id}`) as Group | undefined;
  const marks = (g: Group) => g.children.filter((c): c is Mesh => c instanceof Mesh && c.geometry.type === 'RingGeometry');
  const a = worker('a', { deskId: 'desk-1' }), b = worker('b', { deskId: 'station-issues', status: 'idle' });
  assert.equal(people.sync([a, b], 0, 0), true);
  const ga = figure('a')!, gb = figure('b')!;
  assert.ok(ga && gb, 'one figure each');
  assert.equal(ga.userData.kind, 'worker');
  const seat = deskSeat(DESK_BY_ID.get('desk-1')!);
  assert.ok(near(ga.position.x, seat.x) && near(ga.position.z, seat.z));
  assert.equal(people.sync([a, b], 0, 10), false, 'nothing changed, nothing to draw');

  // Needs input: the same figure, the ring in the waiting colour.
  const ringBefore = marks(ga)[0].material;
  assert.equal(people.sync([{ ...a, status: 'needs_input' }, b], 0, 20), true);
  assert.equal(figure('a'), ga, 'the same figure');
  assert.notEqual(marks(ga)[0].material, ringBefore);
  assert.equal((marks(ga)[0].material as unknown as { color: { getHexString(): string } }).color.getHexString(), STATUS_COLOR.waiting.slice(1));

  // To another desk: walked over, a frame at a time, until it's there.
  people.sync([{ ...a, status: 'needs_input', deskId: 'desk-9' }, b], 0, 100);
  assert.equal(figure('a'), ga);
  assert.equal(people.step(450), true, 'still walking');
  const to = deskSeat(DESK_BY_ID.get('desk-9')!);
  const mid = { x: ga.position.x, z: ga.position.z };
  assert.ok(!(near(mid.x, seat.x) && near(mid.z, seat.z)) && !(near(mid.x, to.x) && near(mid.z, to.z)), 'on the way');
  assert.equal(people.step(900), false, 'there');
  assert.ok(near(ga.position.x, to.x) && near(ga.position.z, to.z));
  assert.ok(near(people.at('a')!.x, to.x));
  assert.ok(people.heads().get('a')!.y > 1, 'the name over the head');

  // Gone: taken out. Someone on a bean bag: it's out.
  const bag = people.root.children.find((c) => c.userData.id === 'beanbag-1')!;
  assert.equal(bag.visible, false);
  people.sync([worker('c', { deskId: 'beanbag-1' })], 0, 1000);
  assert.equal(figure('a'), undefined);
  assert.equal(figure('b'), undefined);
  assert.ok(figure('c'));
  assert.equal(bag.visible, true);
  assert.equal(people.heads().has('a'), false);
});
