import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { layoutFactory, type Door, type FactoryLayout, type LineFootprint, type PlacedLine, type Rect } from "@/lib/ops/factory-layout";
import { buildLine, solidBox, type LineScene, type Machine3D, type Unit } from "./line-scene";

/**
 * The whole factory in 3D: every line built as the Lines view builds it (line-scene.ts) and stood in one production
 * hall laid out by src/lib/ops/factory-layout.ts. The hall is drawn here: floor and its markings, the four walls
 * with their columns, windows and doors, the signs, and what hangs overhead. The page (factory-3d.tsx) draws from here.
 *
 * Static parts are merged into one mesh per material, and every material is made once.
 */

export type FactoryLineIn = { code: string; name: string; running: boolean; machines: Machine3D[] };

/** overview: the hall from outside and above. plan: straight down, to scale. walk: on the floor at eye height. */
export type FactoryMode = "overview" | "plan" | "walk";

/** A machine standing in the hall. x, z: the middle of its footprint in the hall. */
export type FactoryUnit = { line: number; code: string; unit: Unit; x: number; z: number; rect: Rect };

export type FactoryLine = { code: string; name: string; running: boolean; scene: LineScene; placed: PlacedLine; units: FactoryUnit[] };

export type FactoryScene = {
  root: THREE.Group;
  layout: FactoryLayout;
  /** The lines that stand in the hall, in the layout's order (lines[i] is layout.lines[i]). */
  lines: FactoryLine[];
  units: FactoryUnit[];
  /** Codes of the lines that could not be built. */
  skipped: string[];
  /** What a click is tested against, and whose machine each object is. */
  targets: THREE.Object3D[];
  owner: Map<THREE.Object3D, FactoryUnit>;
  sun: THREE.DirectionalLight;
  /** Hide what stands between the eye and the hall, and what a floor plan does not show. */
  show: (eye: THREE.Vector3, mode: FactoryMode) => void;
  /** The yellow floor mark under the selected machine. */
  mark: (u: FactoryUnit | null) => void;
  dispose: () => void;
};

const FONT = '"IBM Plex Sans", system-ui, sans-serif';
type Paint = (g: CanvasRenderingContext2D, W: number, H: number) => void;
type P3 = [number, number, number];

/** Sizes of what hangs and stands in the hall (m). */
const TRAY_Y = 4.2;
const LAMP_Y = 5;
const SIGN = { w: 3.2, h: 0.7, y: 3.35 } as const;

/**
 * A line's machines share their materials (one kit a line), and each machine is already one mesh per material for
 * what stands still. Here the still parts of all the line's machines become one mesh per material for the whole
 * line: a third fewer things to draw, which is what a hall of three lines costs on a small laptop. What moves, the
 * lamps, the screens and see-through covers stay with their machine. The parts merged are hidden, not removed, so
 * the line still disposes of everything it made.
 */
function mergeStill(scene: LineScene): void {
  const root = scene.root;
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const lamps = new Set<THREE.Object3D>(scene.units.flatMap((u) => u.lamps));
  const buckets = new Map<string, THREE.Mesh[]>();
  for (const frame of [...scene.units.filter((u) => u.real).map((u) => u.group), ...scene.links]) {
    // Only what the machine kit sealed: there, everything update() moves, shows or hides is marked as moving.
    if (!frame.children.some((c) => c.name.startsWith("sealed:"))) continue;
    for (const c of frame.children) {
      const m = c as THREE.Mesh;
      if (!m.isMesh || !m.visible || m.children.length || m.userData.moving || m.userData.fx || m.userData.keep || lamps.has(m)) continue;
      if (Array.isArray(m.material) || m.material.transparent || (m as unknown as THREE.InstancedMesh).isInstancedMesh) continue;
      const key = `${m.material.uuid}|${m.castShadow ? 1 : 0}${m.receiveShadow ? 1 : 0}|${m.renderOrder}`;
      const list = buckets.get(key);
      if (list) list.push(m);
      else buckets.set(key, [m]);
    }
  }
  const to = new THREE.Matrix4();
  buckets.forEach((list) => {
    if (list.length < 2) return;
    const parts = list.map((m) => {
      const g = m.geometry.clone();
      for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "normal" && name !== "uv") g.deleteAttribute(name);
      if (!g.attributes.uv) g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
      g.clearGroups();
      to.multiplyMatrices(inv, m.matrixWorld);
      g.applyMatrix4(to);
      if (to.determinant() < 0) {
        // A mirrored part: turn its triangles back to face out.
        const ix = g.index!;
        for (let i = 0; i < ix.count; i += 3) {
          const first = ix.getX(i);
          ix.setX(i, ix.getX(i + 2));
          ix.setX(i + 2, first);
        }
      }
      return g;
    });
    const merged = mergeGeometries(parts, false);
    parts.forEach((g) => g.dispose());
    if (!merged) return;
    const first = list[0];
    const out = new THREE.Mesh(merged, first.material);
    out.castShadow = first.castShadow;
    out.receiveShadow = first.receiveShadow;
    out.renderOrder = first.renderOrder;
    out.name = "still";
    root.add(out);
    for (const m of list) m.visible = false;
  });
}

export function buildFactory(input: FactoryLineIn[], build: typeof buildLine = buildLine): FactoryScene {
  const root = new THREE.Group();
  const made: { dispose: () => void }[] = [];
  const keep = <T extends { dispose: () => void }>(x: T): T => {
    made.push(x);
    return x;
  };

  // ── The lines ──────────────────────────────────────────────────────────────────────────────────────────────────
  const skipped: string[] = [];
  const built: { line: FactoryLineIn; scene: LineScene; footprint: LineFootprint }[] = [];
  for (const line of input) {
    if (!line.machines.length) continue;
    try {
      const scene = build(line.machines, line.running);
      // The line was built centred on the origin; its own coordinates start at its first machine.
      const x0 = scene.root.position.x;
      const rect = (b: THREE.Box3): Rect => ({ x0: b.min.x - x0, x1: b.max.x - x0, z0: b.min.z, z1: b.max.z });
      const footprint: LineFootprint = {
        code: line.code,
        machines: scene.units.map((u) => ({ id: u.id, x0: u.x - u.w / 2, x1: u.x + u.w / 2, z0: u.z0, z1: u.z1 })),
        links: scene.links.map((l) => solidBox(l)).filter((b) => !b.isEmpty()).map(rect),
        extent: scene.box.isEmpty() ? undefined : rect(scene.box),
      };
      // Measured first: merging hides the parts the measuring looks at.
      mergeStill(scene);
      built.push({ line, scene, footprint });
    } catch (e) {
      // One line that cannot be drawn must not blank the hall.
      console.error(`Line ${line.code} could not be drawn; the hall stands without it.`, e);
      skipped.push(line.code);
    }
  }
  const layout = layoutFactory(built.map((b) => b.footprint));
  const { hall, height: H } = layout;
  const L = hall.x1 - hall.x0, D = hall.z1 - hall.z0, cx = (hall.x0 + hall.x1) / 2, cz = (hall.z0 + hall.z1) / 2;

  const units: FactoryUnit[] = [];
  const targets: THREE.Object3D[] = [];
  const owner = new Map<THREE.Object3D, FactoryUnit>();
  const lines: FactoryLine[] = layout.lines.map((placed, i) => {
    const { line, scene } = built[placed.source];
    scene.root.position.set(placed.dx, 0, placed.dz);
    root.add(scene.root);
    const mine = scene.units.map((unit, j): FactoryUnit => {
      const rect = placed.machines[j];
      return { line: i, code: line.code, unit, x: (rect.x0 + rect.x1) / 2, z: (rect.z0 + rect.z1) / 2, rect };
    });
    const byId = new Map(mine.map((u) => [u.unit.id, u]));
    scene.owner.forEach((id, o) => {
      const u = byId.get(id);
      if (u) owner.set(o, u);
    });
    targets.push(...scene.targets);
    units.push(...mine);
    return { code: line.code, name: line.name, running: line.running, scene, placed, units: mine };
  });

  // ── Materials, made once ───────────────────────────────────────────────────────────────────────────────────────
  const mat = (color: number, roughness = 0.8, metalness = 0, more: THREE.MeshStandardMaterialParameters = {}) => keep(new THREE.MeshStandardMaterial({ color, roughness, metalness, ...more }));
  const M = {
    floor: mat(0xcdd0ca, 0.5),
    joint: mat(0xa9ada7, 0.7),
    yellow: mat(0xebb81c, 0.6),
    green: mat(0x2f7d57, 0.65),
    black: mat(0x1d1d1b, 0.6),
    wall: mat(0xf4f4f0, 0.85),
    seam: mat(0xcfd2cf, 0.8),
    skirting: mat(0x7f8583, 0.7),
    cap: mat(0x4a4f52, 0.7),
    steel: mat(0x6c757c, 0.55, 0.45),
    column: mat(0x8f9aa1, 0.6, 0.3),
    frame: mat(0x3b4043, 0.6, 0.2),
    glass: mat(0xcfe3ee, 0.15, 0, { emissive: 0xb9d6e6, emissiveIntensity: 0.55 }),
    shutter: mat(0xaab0b4, 0.5, 0.4),
    slat: mat(0x8b9296, 0.5, 0.4),
    door: mat(0x5d7d90, 0.6),
    cabinet: mat(0xdadddc, 0.5, 0.2),
    red: mat(0xc62f26, 0.55),
    tray: mat(0xa9afb3, 0.5, 0.5),
    cable: mat(0x2b2e31, 0.7),
    lampBody: mat(0x8d9399, 0.6, 0.3),
    // Lamps and the exit lights glow; they light nothing (the room has its own three lights).
    lampOn: mat(0xffffff, 0.3, 0, { emissive: 0xfff6e5, emissiveIntensity: 1.6 }),
    // The roof's underside is lit from below only; it glows a little so it reads as the white panel it is.
    roof: mat(0xe9ebe8, 0.9, 0, { emissive: 0xffffff, emissiveIntensity: 0.22 }),
    signBack: mat(0x23282b, 0.6),
  };

  // ── Lettering and the hatched floor: small drawings, one texture each ──────────────────────────────────────────
  const textures = new Map<string, THREE.Material>();
  const drawn = (key: string, w: number, h: number, paint: Paint, fallback: number, opts: { clear?: boolean; repeat?: boolean } = {}): THREE.Material => {
    const had = textures.get(key);
    if (had) return had;
    let material: THREE.Material;
    const canvas = typeof document === "undefined" ? null : document.createElement("canvas");
    if (canvas) {
      canvas.width = w;
      canvas.height = h;
    }
    const g = canvas?.getContext("2d");
    if (canvas && g) {
      paint(g, w, h);
      const map = keep(new THREE.CanvasTexture(canvas));
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 8;
      if (opts.repeat) map.wrapS = map.wrapT = THREE.RepeatWrapping;
      material = keep(new THREE.MeshBasicMaterial({ map, transparent: !!opts.clear, depthWrite: !opts.clear }));
    } else {
      // No canvas (a test run): the sign is a plain board of its ground colour.
      material = keep(new THREE.MeshBasicMaterial({ color: fallback }));
    }
    textures.set(key, material);
    return material;
  };
  const planeGeometry = new Map<string, THREE.PlaneGeometry>();
  const plane = (w: number, h: number) => {
    const key = `${w}|${h}`;
    let g = planeGeometry.get(key);
    if (!g) planeGeometry.set(key, (g = keep(new THREE.PlaneGeometry(w, h))));
    return g;
  };
  /** A drawing w × h m standing upright at (x, y, z), read from the side its +z points to after turning by ry. */
  const sign = (parent: THREE.Object3D, material: THREE.Material, w: number, h: number, x: number, y: number, z: number, ry = 0) => {
    const m = new THREE.Mesh(plane(w, h), material);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    parent.add(m);
    return m;
  };
  const words = (g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, weight = 700, maxW = Infinity) => {
    g.font = `${weight} ${size}px ${FONT}`;
    const w = g.measureText(text).width;
    if (w > maxW) g.font = `${weight} ${Math.floor((size * maxW) / w)}px ${FONT}`;
    g.fillText(text, x, y);
  };
  const SIGNS = {
    esd: () =>
      drawn("esd", 512, 256, (g, W, Hh) => {
        g.fillStyle = "#f2c21a";
        g.fillRect(0, 0, W, Hh);
        g.strokeStyle = g.fillStyle = "#1c1b18";
        g.lineWidth = 12;
        g.strokeRect(6, 6, W - 12, Hh - 12);
        // The ESD mark: a hand reaching into a triangle, struck through.
        g.lineWidth = 10;
        g.lineJoin = "round";
        g.beginPath();
        g.moveTo(110, 44);
        g.lineTo(196, 196);
        g.lineTo(24, 196);
        g.closePath();
        g.stroke();
        g.beginPath();
        g.moveTo(78, 172);
        g.quadraticCurveTo(110, 84, 142, 172);
        g.stroke();
        g.beginPath();
        g.moveTo(62, 110);
        g.lineTo(158, 186);
        g.stroke();
        g.textBaseline = "middle";
        words(g, "ESD", 228, 96, 72);
        words(g, "PROTECTED AREA", 228, 168, 30, 600, 260);
      }, 0xf2c21a),
    ppe: () =>
      drawn("ppe", 384, 512, (g, W, Hh) => {
        g.fillStyle = "#ffffff";
        g.fillRect(0, 0, W, Hh);
        g.strokeStyle = "#1c1b18";
        g.lineWidth = 6;
        g.strokeRect(3, 3, W - 6, Hh - 6);
        // Two blue "must wear" discs: the coat and the shoe.
        g.fillStyle = "#1f5fae";
        for (const y of [128, 330]) {
          g.beginPath();
          g.arc(96, y, 68, 0, Math.PI * 2);
          g.fill();
        }
        g.fillStyle = "#ffffff";
        g.beginPath();
        g.moveTo(66, 92);
        g.lineTo(86, 84);
        g.lineTo(96, 96);
        g.lineTo(106, 84);
        g.lineTo(126, 92);
        g.lineTo(140, 122);
        g.lineTo(124, 130);
        g.lineTo(120, 172);
        g.lineTo(72, 172);
        g.lineTo(68, 130);
        g.lineTo(52, 122);
        g.closePath();
        g.fill();
        g.beginPath();
        g.moveTo(58, 318);
        g.lineTo(88, 318);
        g.lineTo(96, 334);
        g.lineTo(134, 342);
        g.quadraticCurveTo(144, 348, 140, 360);
        g.lineTo(58, 360);
        g.closePath();
        g.fill();
        g.fillStyle = "#1c1b18";
        g.textBaseline = "middle";
        words(g, "ESD COAT", 184, 128, 34, 700, 184);
        words(g, "ESD SHOES", 184, 330, 34, 700, 184);
        words(g, "BEYOND THIS POINT", 24, 456, 28, 600, W - 48);
      }, 0xffffff),
    exit: () =>
      drawn("exit", 512, 192, (g, W, Hh) => {
        g.fillStyle = "#0f8a4b";
        g.fillRect(0, 0, W, Hh);
        g.fillStyle = "#ffffff";
        g.textBaseline = "middle";
        words(g, "EXIT", 40, Hh / 2 + 4, 120);
        // An arrow to the door below.
        g.beginPath();
        g.moveTo(400, 36);
        g.lineTo(456, 36);
        g.lineTo(456, 108);
        g.lineTo(486, 108);
        g.lineTo(428, 164);
        g.lineTo(370, 108);
        g.lineTo(400, 108);
        g.closePath();
        g.fill();
      }, 0x0f8a4b),
    fire: () =>
      drawn("fire", 512, 144, (g, W, Hh) => {
        g.fillStyle = "#c62f26";
        g.fillRect(0, 0, W, Hh);
        g.fillStyle = "#ffffff";
        g.textBaseline = "middle";
        g.textAlign = "center";
        words(g, "FIRE POINT", W / 2, Hh / 2 + 4, 76, 700, W - 40);
      }, 0xc62f26),
    volts: () =>
      drawn("volts", 256, 256, (g, W, Hh) => {
        g.fillStyle = "#f2c21a";
        g.fillRect(0, 0, W, Hh);
        g.strokeStyle = g.fillStyle = "#1c1b18";
        g.lineWidth = 12;
        g.lineJoin = "round";
        g.beginPath();
        g.moveTo(W / 2, 26);
        g.lineTo(W - 34, 178);
        g.lineTo(34, 178);
        g.closePath();
        g.stroke();
        g.beginPath();
        g.moveTo(138, 62);
        g.lineTo(106, 122);
        g.lineTo(130, 122);
        g.lineTo(114, 164);
        g.lineTo(156, 104);
        g.lineTo(132, 104);
        g.closePath();
        g.fill();
        g.textBaseline = "middle";
        g.textAlign = "center";
        words(g, "DANGER  415 V", W / 2, 222, 30, 700, W - 24);
      }, 0xf2c21a),
    goods: () =>
      drawn("goods", 768, 128, (g, W, Hh) => {
        g.fillStyle = "#1f5fae";
        g.fillRect(0, 0, W, Hh);
        g.fillStyle = "#ffffff";
        g.textBaseline = "middle";
        g.textAlign = "center";
        words(g, "GOODS DOOR  ·  KEEP CLEAR", W / 2, Hh / 2 + 3, 56, 700, W - 40);
      }, 0x1f5fae),
    hatch: () =>
      drawn("hatch", 64, 64, (g, W, Hh) => {
        g.clearRect(0, 0, W, Hh);
        g.strokeStyle = "#ebb81c";
        g.lineWidth = 12;
        for (let i = -1; i <= 2; i++) {
          g.beginPath();
          g.moveTo(i * W - 8, Hh + 8);
          g.lineTo((i + 1) * W + 8, -8);
          g.stroke();
        }
      }, 0xebb81c, { clear: true, repeat: true }),
    line: (code: string, name: string) =>
      drawn(`line|${code}|${name}`, 1024, 224, (g, W, Hh) => {
        g.fillStyle = "#23282b";
        g.fillRect(0, 0, W, Hh);
        g.fillStyle = "#f2c21a";
        g.fillRect(0, 0, 250, Hh);
        g.textBaseline = "middle";
        g.textAlign = "center";
        g.fillStyle = "#1c1b18";
        words(g, code, 125, Hh / 2 + 6, 136, 700, 220);
        g.textAlign = "left";
        g.fillStyle = "#ffffff";
        words(g, name, 286, Hh / 2 + 4, 84, 600, W - 320);
      }, 0x23282b),
    code: (code: string) =>
      drawn(`code|${code}`, 256, 160, (g, W, Hh) => {
        g.clearRect(0, 0, W, Hh);
        g.fillStyle = "#ebb81c";
        g.textBaseline = "middle";
        g.textAlign = "center";
        words(g, code, W / 2, Hh / 2 + 8, 150, 700, W - 16);
      }, 0xebb81c, { clear: true }),
  };

  // ── Static parts, merged by material ───────────────────────────────────────────────────────────────────────────
  const batcher = () => {
    const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const put = (m: THREE.Material, g: THREE.BufferGeometry) => {
      const list = parts.get(m);
      if (list) list.push(g);
      else parts.set(m, [g]);
    };
    const a = new THREE.Vector3(), b = new THREE.Vector3(), turn = new THREE.Matrix4(), up = new THREE.Vector3(0, 1, 0);
    return {
      box: (m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number) => put(m, new THREE.BoxGeometry(w, h, d).translate(x, y, z)),
      /** Flat on the floor. tile: the drawing repeats every that many metres. */
      flat: (m: THREE.Material, r: Rect, y: number, tile = 0) => {
        const w = r.x1 - r.x0, d = r.z1 - r.z0;
        if (w <= 0 || d <= 0) return;
        const g = new THREE.PlaneGeometry(w, d);
        if (tile) {
          const uv = g.getAttribute("uv");
          for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / tile, (uv.getY(i) * d) / tile);
        }
        put(m, g.rotateX(-Math.PI / 2).translate((r.x0 + r.x1) / 2, y, (r.z0 + r.z1) / 2));
      },
      cyl: (m: THREE.Material, r: number, h: number, x: number, y: number, z: number) => put(m, new THREE.CylinderGeometry(r, r, h, 14).translate(x, y, z)),
      /** A square bar t thick from p to q. */
      beam: (m: THREE.Material, t: number, p: P3, q: P3) => {
        a.set(...p);
        b.set(...q);
        turn.lookAt(a, b, up);
        put(m, new THREE.BoxGeometry(t, t, a.distanceTo(b)).applyMatrix4(turn).translate((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2));
      },
      /** Three corners, seen from the side they run anticlockwise on. */
      tri: (m: THREE.Material, p: P3, q: P3, r: P3) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute([...p, ...q, ...r], 3));
        g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0.5, 1], 2));
        g.setIndex([0, 1, 2]);
        g.computeVertexNormals();
        put(m, g);
      },
      flush: (parent: THREE.Object3D, receive = false) => {
        parts.forEach((list, m) => {
          const g = mergeGeometries(list, false);
          list.forEach((x) => x.dispose());
          if (!g) return;
          const mesh = new THREE.Mesh(keep(g), m);
          mesh.receiveShadow = receive;
          parent.add(mesh);
        });
        parts.clear();
      },
    };
  };
  type Batch = ReturnType<typeof batcher>;

  // ── The floor and what is painted on it ────────────────────────────────────────────────────────────────────────
  const floor = new THREE.Group();
  root.add(floor);
  {
    const b = batcher();
    const Y = { joint: 0.003, green: 0.006, paint: 0.009 };
    b.flat(M.floor, hall, 0);
    for (const x of layout.bays.slice(1, -1)) b.flat(M.joint, { x0: x - 0.012, x1: x + 0.012, z0: hall.z0, z1: hall.z1 }, Y.joint);
    for (const z of layout.posts.slice(1, -1)) b.flat(M.joint, { x0: hall.x0, x1: hall.x1, z0: z - 0.012, z1: z + 0.012 }, Y.joint);
    /** The outline of a rectangle, t wide, inside it. */
    const outline = (r: Rect, t: number) => {
      b.flat(M.yellow, { ...r, z1: r.z0 + t }, Y.paint);
      b.flat(M.yellow, { ...r, z0: r.z1 - t }, Y.paint);
      b.flat(M.yellow, { ...r, x1: r.x0 + t, z0: r.z0 + t, z1: r.z1 - t }, Y.paint);
      b.flat(M.yellow, { ...r, x0: r.x1 - t, z0: r.z0 + t, z1: r.z1 - t }, Y.paint);
    };
    const hatch = SIGNS.hatch();
    for (const l of layout.lines) {
      outline(l.lane, 0.08);
      // The operator's walkway: green, a yellow edge each side.
      b.flat(M.green, l.walkway, Y.green);
      b.flat(M.yellow, { ...l.walkway, z1: l.walkway.z0 + 0.06 }, Y.paint);
      b.flat(M.yellow, { ...l.walkway, z0: l.walkway.z1 - 0.06 }, Y.paint);
      const code = new THREE.Mesh(plane(1.1, 0.7), SIGNS.code(l.code));
      code.rotation.x = -Math.PI / 2;
      code.position.set(l.mark.x, Y.paint, l.mark.z);
      floor.add(code);
    }
    for (const aisle of [layout.mainAisle, layout.endAisle]) {
      b.flat(M.green, aisle, Y.green);
      b.flat(M.yellow, { ...aisle, x1: aisle.x0 + 0.08 }, Y.paint);
      b.flat(M.yellow, { ...aisle, x0: aisle.x1 - 0.08 }, Y.paint);
    }
    for (const d of Object.values(layout.doors)) {
      b.flat(hatch, d.keepClear, Y.paint, 0.5);
      outline(d.keepClear, 0.08);
    }
    b.flush(floor, true);
  }

  // ── The roof line: a low gable over the long walls ─────────────────────────────────────────────────────────────
  const EAVES = H + 0.4;
  const RISE = D * 0.07;
  /** Height of the top chord at z. */
  const roofY = (z: number) => H + 0.25 + RISE * (1 - Math.abs(z - cz) / (D / 2));

  // ── The walls, each in its own frame: +x along it, +z into the hall, the floor at y = 0 ────────────────────────
  type WallName = Door["wall"];
  const walls = {} as Record<WallName, THREE.Group>;
  const frames: Record<WallName, { len: number; at: P3; ry: number; local: (along: number) => number }> = {
    back: { len: L, at: [cx, 0, hall.z0], ry: 0, local: (x) => x - cx },
    front: { len: L, at: [cx, 0, hall.z1], ry: Math.PI, local: (x) => cx - x },
    left: { len: D, at: [hall.x0, 0, cz], ry: Math.PI / 2, local: (z) => cz - z },
    right: { len: D, at: [hall.x1, 0, cz], ry: -Math.PI / 2, local: (z) => z - cz },
  };
  /** A steel I-column with its yellow and black guard, standing against the wall at x. */
  const column = (b: Batch, x: number) => {
    b.box(M.column, 0.28, EAVES, 0.02, x, EAVES / 2, 0.05);
    b.box(M.column, 0.02, EAVES, 0.26, x, EAVES / 2, 0.19);
    b.box(M.column, 0.28, EAVES, 0.02, x, EAVES / 2, 0.33);
    b.box(M.steel, 0.42, 0.03, 0.44, x, 0.015, 0.2);
    for (let i = 0; i < 4; i++) b.box(i % 2 ? M.black : M.yellow, 0.36, 0.3, 0.4, x, 0.15 + i * 0.3, 0.2);
  };
  /** A window: frame, glass, two mullions and a transom. */
  const windowAt = (b: Batch, x: number, w: number) => {
    const h = 1.2, y = 4.1;
    b.box(M.frame, w + 0.12, h + 0.12, 0.04, x, y, 0.02);
    b.box(M.glass, w, h, 0.02, x, y, 0.045);
    for (const k of [-1, 1]) b.box(M.frame, 0.04, h, 0.03, x + (k * w) / 6, y, 0.06);
    b.box(M.frame, w, 0.04, 0.03, x, y + 0.15, 0.06);
    b.box(M.seam, w + 0.2, 0.03, 0.1, x, y - h / 2 - 0.075, 0.05);
  };
  /** A personnel door with its lit exit sign over it. */
  const doorAt = (g: THREE.Group, b: Batch, d: Door, x: number) => {
    b.box(M.frame, d.w + 0.14, d.h + 0.07, 0.05, x, (d.h + 0.07) / 2, 0.025);
    b.box(M.door, d.w, d.h, 0.04, x, d.h / 2, 0.045);
    b.box(M.glass, 0.22, 0.6, 0.02, x + d.w * 0.22, 1.5, 0.062);
    b.box(M.steel, d.w * 0.72, 0.05, 0.05, x, 1.05, 0.09);
    b.box(M.frame, 0.74, 0.3, 0.05, x, d.h + 0.32, 0.025);
    sign(g, SIGNS.exit(), 0.7, 0.26, x, d.h + 0.32, 0.052);
  };
  /** cols: where its columns stand; edges: where its bays begin and end (a window goes in each). */
  const building = (name: WallName, extras: (g: THREE.Group, b: Batch, local: (along: number) => number) => void, cols: number[], edges: number[], doors: Door[]) => {
    const f = frames[name];
    const g = new THREE.Group();
    g.name = `wall-${name}`;
    g.position.set(...f.at);
    g.rotation.y = f.ry;
    const b = batcher();
    // White sandwich panels a metre wide, a skirting, a dark cap that draws the hall's outline on the plan.
    b.box(M.wall, f.len + 0.3, EAVES, 0.15, 0, EAVES / 2, -0.075);
    b.box(M.cap, f.len + 0.3, 0.03, 0.15, 0, EAVES + 0.015, -0.075);
    b.box(M.skirting, f.len, 0.12, 0.016, 0, 0.06, 0.008);
    for (let x = -f.len / 2 + 1; x < f.len / 2 - 0.2; x += 1) b.box(M.seam, 0.014, EAVES - 0.12, 0.008, x, EAVES / 2 + 0.06, 0.004);
    // Corner columns stand just inside the corner.
    cols.map(f.local).forEach((x) => column(b, Math.max(-f.len / 2 + 0.16, Math.min(f.len / 2 - 0.16, x))));
    const at = edges.map(f.local).sort((p, q) => p - q);
    // A window in every bay, but not over a door too tall to leave room for one.
    const tall = doors.filter((d) => d.h > 3).map((d) => f.local(d.at));
    for (let i = 1; i < at.length; i++) {
      const mid = (at[i - 1] + at[i]) / 2, bay = at[i] - at[i - 1];
      if (bay < 2.6 || tall.some((x) => x > at[i - 1] && x < at[i])) continue;
      windowAt(b, mid, Math.min(3.2, bay - 1.6));
    }
    extras(g, b, f.local);
    b.flush(g);
    root.add(g);
    walls[name] = g;
  };
  const { rollup, personnel, exit } = layout.doors;
  // The corner columns belong to the long walls; the end walls have the posts between.
  const posts = layout.posts.slice(1, -1);

  building("back", (g, b, local) => {
    // The roll-up door: guides, a slatted curtain, the roll's housing, a striped bottom bar, bollards either side.
    const x = local(rollup.at), { w, h } = rollup;
    b.box(M.shutter, w, h, 0.03, x, h / 2, 0.03);
    for (let y = 0.2; y < h - 0.05; y += 0.14) b.box(M.slat, w, 0.02, 0.012, x, y, 0.05);
    for (const k of [-1, 1]) b.box(M.frame, 0.14, h + 0.1, 0.12, x + k * (w / 2 + 0.07), (h + 0.1) / 2, 0.06);
    b.box(M.frame, w + 0.5, 0.44, 0.4, x, h + 0.3, 0.2);
    for (let i = 0; i < 8; i++) b.box(i % 2 ? M.black : M.yellow, w / 8, 0.1, 0.05, x - w / 2 + (i + 0.5) * (w / 8), 0.05, 0.05);
    b.box(M.cabinet, 0.18, 0.28, 0.1, x + w / 2 + 0.42, 1.35, 0.05);
    b.box(M.red, 0.05, 0.05, 0.02, x + w / 2 + 0.42, 1.29, 0.11);
    sign(g, SIGNS.goods(), 2.4, 0.4, x, h + 0.86, 0.012);
    for (const r of layout.bollards) {
      const bx = local((r.x0 + r.x1) / 2), bz = (r.z0 + r.z1) / 2 - hall.z0;
      b.cyl(M.yellow, 0.085, 1, bx, 0.5, bz);
      b.cyl(M.black, 0.089, 0.12, bx, 0.72, bz);
      b.cyl(M.black, 0.089, 0.12, bx, 0.42, bz);
    }
    // The electrical board, with its riser up to the cable tray.
    const e = local(layout.board);
    b.box(M.cabinet, 0.85, 1.3, 0.26, e, 1.45, 0.13);
    b.box(M.seam, 0.012, 1.2, 0.006, e, 1.45, 0.263);
    b.box(M.frame, 0.03, 0.14, 0.03, e - 0.06, 1.45, 0.275);
    b.box(M.tray, 0.3, TRAY_Y - 2.1, 0.07, e, (TRAY_Y + 2.1) / 2, 0.035);
    sign(g, SIGNS.volts(), 0.26, 0.26, e + 0.24, 1.8, 0.262);
    // The fire point: a red board, two extinguishers, a call point.
    const fp = local(layout.firePoint);
    b.box(M.red, 0.9, 1.5, 0.03, fp, 1.25, 0.015);
    for (const k of [-1, 1]) {
      b.cyl(M.red, 0.075, 0.5, fp + k * 0.2, 0.95, 0.12);
      b.cyl(M.black, 0.03, 0.1, fp + k * 0.2, 1.25, 0.12);
      b.box(M.frame, 0.12, 0.03, 0.1, fp + k * 0.2, 0.69, 0.08);
    }
    b.box(M.red, 0.12, 0.12, 0.05, fp + 0.7, 1.4, 0.025);
    sign(g, SIGNS.fire(), 0.9, 0.25, fp, 2.2, 0.012);
    sign(g, SIGNS.esd(), 1.4, 0.7, fp + 2.1, 1.9, 0.012);
    sign(g, SIGNS.ppe(), 0.6, 0.8, fp + 3.4, 1.85, 0.012);
  }, layout.bays, layout.bays, [rollup]);

  building("front", (g, b, local) => {
    const x = local(personnel.at);
    doorAt(g, b, personnel, x);
    sign(g, SIGNS.esd(), 1.2, 0.6, x - 1.5, 1.7, 0.012);
    sign(g, SIGNS.ppe(), 0.6, 0.8, x + 1.25, 1.7, 0.012);
  }, layout.bays, layout.bays, [personnel]);

  building("left", (g, b, local) => {
    // Beside the main aisle: what to wear, before the lines.
    const x = local((layout.posts[layout.posts.length - 2] + hall.z1) / 2);
    sign(g, SIGNS.esd(), 1.6, 0.8, x, 1.9, 0.012);
    sign(g, SIGNS.ppe(), 0.6, 0.8, x - 1.5, 1.9, 0.012);
    // The gable above the eaves.
    b.tri(M.wall, [-D / 2, EAVES, -0.001], [D / 2, EAVES, -0.001], [0, roofY(cz) + 0.16, -0.001]);
  }, posts, layout.posts, []);

  building("right", (g, b, local) => {
    doorAt(g, b, exit, local(exit.at));
    b.tri(M.wall, [-D / 2, EAVES, -0.001], [D / 2, EAVES, -0.001], [0, roofY(cz) + 0.16, -0.001]);
  }, posts, layout.posts, [exit]);

  // ── Overhead: trusses and purlins, the roof's underside, lamps, cable trays ────────────────────────────────────
  const trusses = new THREE.Group();
  trusses.name = "trusses";
  const overhead = new THREE.Group();
  overhead.name = "roof";
  const hanging = new THREE.Group();
  hanging.name = "hanging";
  root.add(trusses, overhead, hanging);
  {
    const b = batcher();
    // A truss over every pair of columns: a level bottom chord, two rafters, posts and braces between them.
    const panels = Math.max(4, 2 * Math.round(D / 4.4));
    const zs = Array.from({ length: panels + 1 }, (_, i) => hall.z0 + (D * i) / panels);
    const low = H - 0.1;
    for (const bay of layout.bays) {
      const x = Math.max(hall.x0 + 0.16, Math.min(hall.x1 - 0.16, bay));
      b.beam(M.steel, 0.12, [x, low, hall.z0], [x, low, hall.z1]);
      for (let i = 0; i < panels; i++) {
        b.beam(M.steel, 0.12, [x, roofY(zs[i]), zs[i]], [x, roofY(zs[i + 1]), zs[i + 1]]);
        // Braces lean towards the ridge.
        const [p, q] = i < panels / 2 ? [i, i + 1] : [i + 1, i];
        b.beam(M.steel, 0.07, [x, low, zs[p]], [x, roofY(zs[q]), zs[q]]);
      }
      for (let i = 1; i < panels; i++) b.beam(M.steel, 0.07, [x, low, zs[i]], [x, roofY(zs[i]), zs[i]]);
    }
    b.flush(trusses);
    // Purlins on the trusses, and one more over every row of things that hang.
    const rows = new Set<number>();
    const hang = (z: number) => {
      rows.add(Math.round(z * 100) / 100);
      return roofY(z) + 0.04;
    };
    const rod = (x: number, y: number, z: number) => b.box(M.steel, 0.014, hang(z) - y, 0.014, x, (hang(z) + y) / 2, z);

    // Rows of lamps: over every line, over every walkway, down the main aisle.
    const lamp = (x: number, z: number, along: "x" | "z") => {
      const [w, d] = along === "x" ? [1.3, 0.24] : [0.24, 1.3];
      b.box(M.lampBody, w, 0.07, d, x, LAMP_Y, z);
      b.box(M.lampOn, w - 0.06, 0.02, d - 0.05, x, LAMP_Y - 0.04, z);
      for (const k of [-1, 1]) rod(x + (along === "x" ? k * 0.5 : 0), LAMP_Y, z + (along === "z" ? k * 0.5 : 0));
    };
    const nLamp = Math.max(2, Math.round((L - 9) / 4));
    for (const l of layout.lines)
      for (const z of [l.dz, (l.walkway.z0 + l.walkway.z1) / 2])
        for (let i = 0; i < nLamp; i++) lamp(hall.x0 + 7.2 + ((L - 9.4) * i) / (nLamp - 1), z, "x");
    const aisleX = (layout.mainAisle.x0 + layout.mainAisle.x1) / 2;
    const nAisle = Math.max(2, Math.round(D / 4.5));
    // Hung between the purlin rows of the trusses' panel points.
    const over = new Set(Array.from({ length: nAisle }, (_, i) => Math.min(panels - 1, Math.max(1, Math.round(((i + 0.5) * panels) / nAisle)))));
    over.forEach((k) => lamp(aisleX, zs[k], "x"));

    // Cable trays: a trunk from the electrical board, a tray over the back of every line, a drop to every machine.
    const tray = (p: [number, number], q: [number, number]) => {
      const alongX = p[1] === q[1];
      const len = alongX ? q[0] - p[0] : q[1] - p[1];
      const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
      const size = (w: number): [number, number] => (alongX ? [len, w] : [w, len]);
      b.box(M.tray, size(0.3)[0], 0.02, size(0.3)[1], mx, TRAY_Y, mz);
      b.box(M.cable, size(0.2)[0], 0.035, size(0.2)[1], mx, TRAY_Y + 0.028, mz);
      for (const k of [-1, 1]) b.box(M.tray, size(0.015)[0], 0.08, size(0.015)[1], mx + (alongX ? 0 : k * 0.15), TRAY_Y + 0.04, mz + (alongX ? k * 0.15 : 0));
    };
    const { trunk } = layout;
    if (layout.lines.length) {
      tray([trunk.x, trunk.z0 + 0.02], [trunk.x, trunk.z1 + 0.15]);
      // The trunk hangs from the trusses' own purlins.
      for (const z of zs.slice(1, -1)) if (z > trunk.z0 + 0.5 && z < trunk.z1) rod(trunk.x, TRAY_Y, z);
    }
    for (const l of layout.lines) {
      const x1 = Math.max(l.box.x1 - 0.2, trunk.x + 1);
      tray([trunk.x - 0.15, l.trayZ], [x1, l.trayZ]);
      for (let x = trunk.x + 1.2; x < x1; x += 2.4) rod(x, TRAY_Y + 0.08, l.trayZ);
      // A service pole from the tray to the floor behind each machine, a socket box on it.
      for (const d of l.drops) {
        b.box(M.tray, 0.06, TRAY_Y, 0.06, d.x, TRAY_Y / 2, d.z);
        b.box(M.cabinet, 0.1, 0.16, 0.09, d.x, 1.1, d.z);
      }
    }

    // The line signs: a board with the line's code and name on both faces, hung over its start.
    for (const line of lines) {
      const { x, z } = line.placed.sign;
      const face = SIGNS.line(line.code, line.name);
      b.box(M.signBack, SIGN.w, SIGN.h, 0.06, x, SIGN.y, z);
      sign(hanging, face, SIGN.w - 0.06, SIGN.h - 0.06, x, SIGN.y, z + 0.032);
      sign(hanging, face, SIGN.w - 0.06, SIGN.h - 0.06, x, SIGN.y, z - 0.032, Math.PI);
      for (const k of [-1, 1]) rod(x + k * (SIGN.w / 2 - 0.3), SIGN.y + SIGN.h / 2, z);
    }
    b.flush(hanging);

    for (const z of zs) b.beam(M.steel, 0.09, [hall.x0, roofY(z) + 0.1, z], [hall.x1, roofY(z) + 0.1, z]);
    rows.forEach((z) => {
      if (!zs.some((p) => Math.abs(p - z) < 0.2)) b.beam(M.steel, 0.07, [hall.x0, roofY(z) + 0.08, z], [hall.x1, roofY(z) + 0.08, z]);
    });
    // The roof's underside: seen from below only, so from above the hall is open.
    const skin = (z0: number, z1: number) => {
      const g = new THREE.BufferGeometry();
      const y0 = roofY(z0) + 0.16, y1 = roofY(z1) + 0.16;
      g.setAttribute("position", new THREE.Float32BufferAttribute([hall.x0, y0, z0, hall.x1, y0, z0, hall.x1, y1, z1, hall.x0, y1, z1], 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      g.computeVertexNormals();
      overhead.add(new THREE.Mesh(keep(g), M.roof));
    };
    skin(hall.z0, cz);
    skin(cz, hall.z1);
    b.flush(overhead);
  }

  // ── The mark under the selected machine ────────────────────────────────────────────────────────────────────────
  const marker = new THREE.Mesh(plane(1, 1), keep(new THREE.MeshBasicMaterial({ color: 0xf7c61b })));
  marker.rotation.x = -Math.PI / 2;
  marker.visible = false;
  marker.name = "mark";
  root.add(marker);

  // ── Light: the same three as the Lines view, so a machine's paint reads the same in both. One casts shadows. ───
  root.add(new THREE.HemisphereLight(0xffffff, 0xb5b2aa, 2.4));
  const sun = new THREE.DirectionalLight(0xffffff, 1.9);
  sun.position.set(cx + L * 0.15, 16, cz + 9);
  sun.target.position.set(cx, 0, cz);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const reach = Math.hypot(L, D) / 2 + 1;
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 60 });
  sun.shadow.bias = -0.0005;
  root.add(sun, sun.target);
  const fill = new THREE.DirectionalLight(0xffffff, 0.5);
  fill.position.set(cx - 8, 6, cz - 10);
  fill.target.position.set(cx, 0, cz);
  root.add(fill, fill.target);
  root.updateMatrixWorld(true);

  return {
    root,
    layout,
    lines,
    units,
    skipped,
    targets,
    owner,
    sun,
    show: (eye, mode) => {
      // A wall is drawn only when the eye is on the hall's side of it.
      walls.back.visible = eye.z > hall.z0;
      walls.front.visible = eye.z < hall.z1;
      walls.left.visible = eye.x > hall.x0;
      walls.right.visible = eye.x < hall.x1;
      // The roof (its purlins run along the lines, right over them) only from below; a plan shows the floor.
      trusses.visible = hanging.visible = mode !== "plan";
      overhead.visible = mode !== "plan" && eye.y < EAVES;
    },
    mark: (u) => {
      marker.visible = !!u;
      if (!u) return;
      // Real machines stand shoulder to shoulder: their mark shows in front and behind, not between them.
      const r = u.rect;
      marker.scale.set(r.x1 - r.x0 + (u.unit.real ? 0.06 : 0.3), r.z1 - r.z0 + (u.unit.real ? 0.4 : 0.6), 1);
      marker.position.set(u.x, 0.014, u.z);
    },
    dispose: () => {
      for (const l of lines) l.scene.dispose();
      made.forEach((x) => x.dispose());
    },
  };
}
