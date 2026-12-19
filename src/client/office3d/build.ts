// The 3D view's floor, built from its plan (plan.ts): every box one instance of a single unit cube, so the
// whole office is a handful of draw calls (one instanced mesh per kind of box: solid or glass, and which
// wall it goes with when that's cut down). The project's name is a texture on the floor, and what you can
// point at is an invisible box each (userData {kind, id}) for picking. Built again, and the old one let
// go of (renderer.ts disposeTree), only when the floor, its plan, its palette or its name changes.

import { BoxGeometry, CanvasTexture, Color, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, PlaneGeometry, Quaternion, SRGBColorSpace, Vector3 } from 'three';
import type { ScenePlan, Title } from './plan';
import { cutAway, type Block, type Cut } from './blocks';

export interface OfficeScene {
  root: Group;
  /** The invisible boxes to point at, each with userData {kind, id}, and its wall's cut when it hangs on one. */
  targets: Group;
  /** Cuts down the walls the camera at (x, z) is past, and stands the others up again: true when any changed. */
  cut(cam: { x: number; z: number }): boolean;
}

/** One instanced mesh of `blocks`, each its own colour, scaled and turned from the unit cube. */
function instanced(cube: BoxGeometry, blocks: Block[], glass: boolean): InstancedMesh {
  const material = glass ? new MeshLambertMaterial({ transparent: true, opacity: 0.3, depthWrite: false }) : new MeshLambertMaterial();
  const mesh = new InstancedMesh(cube, material, blocks.length);
  const m = new Matrix4(), q = new Quaternion(), up = new Vector3(0, 1, 0), at = new Vector3(), size = new Vector3(), c = new Color();
  blocks.forEach((b, i) => {
    q.setFromAxisAngle(up, b.rotY ?? 0);
    mesh.setMatrixAt(i, m.compose(at.set(b.x, b.y + b.h / 2, b.z), q, size.set(b.w, b.h, b.d)));
    mesh.setColorAt(i, c.set(b.color));
  });
  mesh.computeBoundingSphere();
  if (glass) mesh.renderOrder = 1;
  return mesh;
}

/** The project's name, drawn into a texture laid on the floor. */
function title(t: Title): Mesh | undefined {
  if (!t.text) return;
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = Math.round((1024 * t.d) / t.w);
  const g = canvas.getContext('2d');
  if (!g) return;
  let size = canvas.height * 0.72;
  const font = () => `800 ${size}px system-ui, "Segoe UI", sans-serif`;
  g.font = font();
  // Shrunk until it fits across, with a margin.
  while (size > 12 && g.measureText(t.text).width > canvas.width * 0.94) {
    size -= 4;
    g.font = font();
  }
  g.fillStyle = t.color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(t.text, canvas.width / 2, canvas.height / 2);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  const mesh = new Mesh(new PlaneGeometry(t.w, t.d), new MeshBasicMaterial({ map, transparent: true, depthWrite: false }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(t.x, 0.02, t.z);
  mesh.name = 'title';
  return mesh;
}

export function buildScene(plan: ScenePlan): OfficeScene {
  const root = new Group();
  root.name = 'office';
  const cube = new BoxGeometry(1, 1, 1);
  // A group per wall that can be cut down (with what hangs on it), and the rest straight under the root.
  const sides = new Map<string, { cut: Cut; group: Group }>();
  const groupFor = (cut?: Cut): Group => {
    if (!cut) return root;
    let s = sides.get(cut.key);
    if (!s) {
      s = { cut, group: new Group() };
      s.group.name = `wall-${cut.key}`;
      sides.set(cut.key, s);
      root.add(s.group);
    }
    return s.group;
  };
  const kinds = new Map<string, { cut?: Cut; glass: boolean; blocks: Block[] }>();
  for (const b of plan.blocks) {
    const key = `${b.cut?.key ?? ''}|${b.glass ? 'glass' : 'solid'}`;
    let k = kinds.get(key);
    if (!k) kinds.set(key, (k = { cut: b.cut, glass: !!b.glass, blocks: [] }));
    k.blocks.push(b);
  }
  for (const k of kinds.values()) groupFor(k.cut).add(instanced(cube, k.blocks, k.glass));
  const name = title(plan.title);
  if (name) root.add(name);

  // What to point at: never drawn, only hit by the pointer's ray (pick.ts).
  const targets = new Group();
  targets.name = 'targets';
  const hidden = new MeshBasicMaterial({ visible: false });
  for (const t of plan.targets) {
    const m = new Mesh(cube, hidden);
    m.position.set(t.x, t.y + t.h / 2, t.z);
    m.scale.set(t.w, t.h, t.d);
    m.rotation.y = t.rotY ?? 0;
    m.userData = { kind: t.kind, id: t.id, cut: t.cut?.key };
    targets.add(m);
  }
  root.add(targets);

  return {
    root,
    targets,
    cut(cam) {
      let changed = false;
      for (const s of sides.values()) {
        const show = !cutAway(s.cut, cam);
        if (s.group.visible !== show) {
          s.group.visible = show;
          changed = true;
        }
      }
      return changed;
    },
  };
}

/** Whether a target hangs on a wall that's cut down just now, so the pointer goes through it. */
export function targetHidden(scene: OfficeScene, target: { userData: { cut?: string } }): boolean {
  const key = target.userData.cut;
  return !!key && scene.root.getObjectByName(`wall-${key}`)?.visible === false;
}
