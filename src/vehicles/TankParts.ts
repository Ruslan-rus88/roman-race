import { Color3, DynamicTexture, Mesh, MeshBuilder, Texture, TransformNode, Vector3, VertexData } from "@babylonjs/core";
import { box, tube, type WorkContext } from "./WorkParts";

/** Length of one tread link along the belt (m) */
const LINK = 0.2;
/** Thickness of the tread belt (m) */
const BELT = 0.08;

export interface TankResult {
  /** The tread belts' texture: scrolled as the tank drives (offset = distance / LINK) */
  belt: Texture;
  linkLength: number;
  /** Road wheels, sprocket and idler: each turns at distance / radius */
  rollers: { node: TransformNode; radius: number }[];
  /** Car-local end of the cannon (where the rocket comes out) */
  muzzle: Vector3;
  /** Booster flames out of the two exhausts */
  flames: { pos: Vector3; dir: Vector3; size: number; len: number }[];
}

/**
 * The Tank: a steel tread on each side (drawn over the physical wheels,
 * which are hidden) running round road wheels that turn as it drives, a
 * fender and side skirt over each tread, and on top a turret with a long
 * cannon, a commander's cupola and an antenna.
 */
export function buildTankParts(c: WorkContext): TankResult {
  const { scene, def, f, id } = c;
  const g = f.groundY;
  const zF = def.wheelbase * (1 - def.frontWeight);
  const zR = -def.wheelbase * def.frontWeight;
  const cx = def.track / 2;
  const tw = def.wheelWidth + 0.12;
  // Tread loop: a long oval, its ends round the sprocket (rear) and idler (front).
  const endR = 0.46;
  const endY = g + endR + 0.02;
  const zBack = Math.min(zR - 0.7, f.zAt(0) + endR + 0.05);
  const zFront = Math.max(zF + 0.7, f.zAt(1) - endR - 0.05);
  const steel = c.mat(`tankSteel_${id}`, "#34372f", 0.55, 0.5);

  // ---- Tread belts (both in one mesh, the links scroll as the tank drives)
  const tex = new DynamicTexture(`tankTread_${id}`, { width: 32, height: 64 }, scene, true);
  {
    const ctx = tex.getContext() as CanvasRenderingContext2D;
    ctx.fillStyle = "#2a2a28";
    ctx.fillRect(0, 0, 32, 64);
    // One link across the texture's u: a raised grouser bar and its shadow.
    ctx.fillStyle = "#6b6b66";
    ctx.fillRect(4, 0, 12, 64);
    ctx.fillStyle = "#8f8f88";
    ctx.fillRect(4, 0, 3, 64);
    ctx.fillStyle = "#151514";
    ctx.fillRect(16, 0, 3, 64);
    // A centre guide slot.
    ctx.fillStyle = "#1c1c1b";
    ctx.fillRect(0, 28, 32, 8);
    tex.update();
  }
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  c.own(tex);
  const beltMat = c.mat(`tankBelt_${id}`, "#ffffff", 0.5, 0.6);
  beltMat.albedoTexture = tex;
  beltMat.backFaceCulling = false;
  beltMat.twoSidedLighting = true;

  // The loop's centre line (y, z) with its outward normal and the distance along it.
  const loop: { y: number; z: number; ny: number; nz: number; s: number }[] = [];
  {
    const arcN = 10;
    const pts: [number, number, number, number][] = [];
    // Bottom run rear → front, front end up and over, top run back, rear end down.
    for (let k = 0; k <= 1; k++) pts.push([endY - endR, zBack + (zFront - zBack) * k, -1, 0]);
    for (let k = 1; k < arcN; k++) {
      const a = -Math.PI / 2 + (Math.PI * k) / arcN;
      pts.push([endY + Math.sin(a) * endR, zFront + Math.cos(a) * endR, Math.sin(a), Math.cos(a)]);
    }
    for (let k = 0; k <= 1; k++) pts.push([endY + endR, zFront - (zFront - zBack) * k, 1, 0]);
    for (let k = 1; k < arcN; k++) {
      const a = Math.PI / 2 + (Math.PI * k) / arcN;
      pts.push([endY + Math.sin(a) * endR, zBack + Math.cos(a) * endR, Math.sin(a), Math.cos(a)]);
    }
    pts.push(pts[0]);
    let s = 0;
    pts.forEach(([y, z, ny, nz], i) => {
      if (i) s += Math.hypot(y - pts[i - 1][0], z - pts[i - 1][1]);
      loop.push({ y, z, ny, nz, s });
    });
  }
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  /** A strip swept round the loop from (x0, offset d0) to (x1, d1) across the belt */
  const strip = (x0: number, d0: number, x1: number, d1: number, v0: number, v1: number) => {
    const base = pos.length / 3;
    for (const p of loop) {
      pos.push(x0, p.y + p.ny * d0, p.z + p.nz * d0, x1, p.y + p.ny * d1, p.z + p.nz * d1);
      uv.push(p.s / LINK, v0, p.s / LINK, v1);
    }
    for (let i = 0; i < loop.length - 1; i++) {
      const b = base + i * 2;
      idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
  };
  for (const side of [1, -1]) {
    const xi = side * (cx - tw / 2);
    const xo = side * (cx + tw / 2);
    strip(xi, 0, xo, 0, 0, 1); // the outside, with the links
    strip(xo, -BELT, xi, -BELT, 0.45, 0.55); // the inside
    strip(xo, 0, xo, -BELT, 0.45, 0.55); // the edges
    strip(xi, -BELT, xi, 0, 0.45, 0.55);
  }
  const vd = new VertexData();
  vd.positions = pos;
  vd.uvs = uv;
  vd.indices = idx;
  const normals: number[] = [];
  VertexData.ComputeNormals(pos, idx, normals);
  vd.normals = normals;
  const belt = new Mesh(`tankBelt_${id}`, scene);
  vd.applyToMesh(belt);
  c.add(belt, beltMat);

  // ---- Road wheels, sprocket and idler: one wheel mesh (and a hub), instanced.
  const wheelR = endR - BELT - 0.01;
  const roadR = 0.34;
  const disc = MeshBuilder.CreateCylinder(`tankWheel_${id}`, { diameter: 2, height: tw - 0.1, tessellation: 20 }, scene);
  disc.rotation.z = Math.PI / 2;
  disc.bakeCurrentTransformIntoVertices();
  const hubParts: Mesh[] = [];
  for (const s of [1, -1]) {
    const hub = MeshBuilder.CreateCylinder("hub", { diameter: 1.2, height: 0.04, tessellation: 16 }, scene);
    hub.rotation.z = Math.PI / 2;
    hub.position.x = (s * (tw - 0.06)) / 2;
    const cap = MeshBuilder.CreateCylinder("hubCap", { diameter: 0.45, height: 0.1, tessellation: 12 }, scene);
    cap.rotation.z = Math.PI / 2;
    cap.position.x = (s * (tw - 0.02)) / 2;
    // Bolts round the hub, so the wheel is seen to turn.
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const bolt = MeshBuilder.CreateBox("hubBolt", { width: 0.08, height: 0.11, depth: 0.11 }, scene);
      bolt.position.set((s * (tw - 0.02)) / 2, Math.cos(a) * 0.4, Math.sin(a) * 0.4);
      hubParts.push(bolt);
    }
    hubParts.push(hub, cap);
  }
  const hubSrc = Mesh.MergeMeshes(hubParts, true, true)!;
  hubSrc.name = `tankHub_${id}`;
  const rollers: TankResult["rollers"] = [];
  let first = true;
  const roller = (x: number, y: number, z: number, radius: number) => {
    const node = new TransformNode(`tankRoller_${id}`, scene);
    node.parent = c.root;
    node.position.set(x, y, z);
    node.scaling.set(1, radius, radius);
    for (const [src, mat] of [
      [disc, steel],
      [hubSrc, c.skin],
    ] as const) {
      if (first) c.add(src, mat, node);
      else {
        const m = src.createInstance(`${src.name}_i`);
        m.parent = node;
        m.isPickable = false;
      }
    }
    first = false;
    rollers.push({ node, radius });
  };
  const nRoad = 6;
  const roadY = endY - endR + BELT + roadR;
  for (const side of [1, -1]) {
    const x = side * cx;
    roller(x, endY, zBack, wheelR);
    roller(x, endY, zFront, wheelR);
    for (let k = 0; k < nRoad; k++) {
      const z = zBack + 0.55 + ((zFront - zBack - 1.1) * k) / (nRoad - 1);
      roller(x, roadY, z, roadR);
    }
    // Small return rollers under the top run.
    for (const z of [-0.9, 0.9]) roller(x, endY + endR - BELT - 0.09, z, 0.09);
  }

  // ---- Fenders and side skirts over the treads
  const fenderY = endY + endR + 0.05;
  const fz0 = zBack - endR - 0.08;
  const fz1 = zFront + endR + 0.1;
  for (const side of [1, -1]) {
    box(c, "tankFender", new Vector3(side * cx, fenderY, (fz0 + fz1) / 2), tw + 0.1, 0.05, fz1 - fz0, c.skin);
    // Skirt over the top of the tread, open below so the road wheels show.
    box(c, "tankSkirt", new Vector3(side * (cx + tw / 2 + 0.05), fenderY - 0.13, (fz0 + fz1) / 2 - 0.05), 0.04, 0.28, fz1 - fz0 - 0.5, c.skin);
    // A mudflap angled down at the front.
    const flap = box(c, "tankFlap", new Vector3(side * cx, fenderY - 0.14, fz1 - 0.06), tw + 0.1, 0.04, 0.34, c.skin);
    flap.rotation.x = 0.9;
    // Toolbox on the fender.
    box(c, "tankToolbox", new Vector3(side * (cx - 0.05), fenderY + 0.12, zR + 0.2), 0.42, 0.2, 0.9, c.accent);
    // Tow hooks on the nose.
    tube(c, "tankHook", new Vector3(side * 0.55, g + 0.78, f.zAt(1) - 0.02), new Vector3(side * 0.55, g + 0.78, f.zAt(1) + 0.16), 0.12, c.dark, 8);
  }

  // ---- Engine deck: two exhausts out of the back, with booster flames
  const flames: TankResult["flames"] = [];
  const tz = f.zAt(0.07);
  const deckY = g + f.top(0.07);
  for (const side of [1, -1]) {
    const x = side * 0.62;
    box(c, "tankMuffler", new Vector3(x, deckY + 0.1, tz + 0.15), 0.46, 0.2, 0.62, c.dark);
    const a = new Vector3(x, deckY + 0.12, tz - 0.12);
    const b = new Vector3(x, deckY + 0.16, f.zAt(0) - 0.12);
    tube(c, "tankExhaust", a, b, 0.16, c.chrome, 12);
    flames.push({ pos: b.add(new Vector3(0, 0, -0.02)), dir: new Vector3(0, 0.12, -1).normalize(), size: 0.32, len: 2.4 });
  }
  // Engine grilles between them.
  for (let k = 0; k < 5; k++) box(c, "tankGrille", new Vector3(0, deckY + 0.015, f.zAt(0.12) + k * 0.16), 0.7, 0.03, 0.07, c.grille);

  // ---- Turret: an eight-sided armoured block, a mantlet and a long cannon
  const tc = (def.body.cabin.start + def.body.cabin.end) / 2;
  const turZ = f.zAt(tc);
  const turBase = g + f.top(tc) - 0.05;
  const turH = 0.62;
  const turret = MeshBuilder.CreateCylinder(`tankTurret_${id}`, { diameterTop: 1.85, diameterBottom: 2.25, height: turH, tessellation: 8 }, scene);
  turret.rotation.y = Math.PI / 8;
  turret.scaling.z = 1.3;
  turret.position.set(0, turBase + turH / 2, turZ);
  c.part(turret, c.skin);
  // The ring it turns on.
  const ring = MeshBuilder.CreateCylinder(`tankRing_${id}`, { diameter: 2.0, height: 0.1, tessellation: 24 }, scene);
  ring.position.set(0, turBase, turZ);
  c.part(ring, c.dark);
  const turTop = turBase + turH;
  const front = turZ + 1.3 * 1.05 * Math.cos(Math.PI / 8) - 0.05;
  box(c, "tankMantlet", new Vector3(0, turBase + turH * 0.48, front + 0.1), 0.8, 0.44, 0.36, c.skin);
  const gunY = turBase + turH * 0.48;
  const gunLen = 3.1;
  const g0 = new Vector3(0, gunY, front + 0.2);
  const dir = new Vector3(0, 0.035, 1).normalize();
  const at = (d: number) => g0.add(dir.scale(d));
  tube(c, "tankGun", g0, at(gunLen), 0.2, c.skin, 16);
  tube(c, "tankGunSleeve", g0, at(0.9), 0.3, c.skin, 16);
  // Fume extractor halfway along and the muzzle brake at the end.
  tube(c, "tankEvacuator", at(1.5), at(1.95), 0.3, c.skin, 16);
  tube(c, "tankBrake", at(gunLen - 0.05), at(gunLen + 0.35), 0.32, c.dark, 12);
  const bore = MeshBuilder.CreateDisc(`tankBore_${id}`, { radius: 0.09, tessellation: 14 }, scene);
  bore.position.copyFrom(at(gunLen + 0.352));
  bore.rotation.x = Math.PI - Math.atan2(dir.y, dir.z);
  c.part(bore, c.dark);
  const muzzle = at(gunLen + 0.55);
  // Smoke dischargers on the turret front corners.
  for (const side of [1, -1])
    for (let k = 0; k < 3; k++) {
      const p = new Vector3(side * (0.78 + k * 0.08), turTop - 0.18 + k * 0.03, front - 0.25 - k * 0.14);
      tube(c, "tankSmoke", p, p.add(new Vector3(side * 0.08, 0.08, 0.22)), 0.09, c.dark, 8);
    }
  // Commander's cupola with a hatch and a machine gun; the loader's hatch.
  const cup = new Vector3(-0.42, turTop, turZ - 0.35);
  tube(c, "tankCupola", cup, cup.add(new Vector3(0, 0.24, 0)), 0.62, c.skin, 14);
  tube(c, "tankHatch", cup.add(new Vector3(0, 0.24, 0)), cup.add(new Vector3(0, 0.29, 0)), 0.54, c.accent, 14);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    box(c, "tankPeriscope", cup.add(new Vector3(Math.sin(a) * 0.3, 0.14, Math.cos(a) * 0.3)), 0.08, 0.06, 0.08, c.dark).rotation.y = a;
  }
  const mg = cup.add(new Vector3(0.05, 0.42, 0));
  tube(c, "tankMgMount", cup.add(new Vector3(0.05, 0.29, 0)), mg, 0.06, c.dark, 6);
  box(c, "tankMg", mg.add(new Vector3(0, 0.03, 0.12)), 0.08, 0.1, 0.38, c.dark);
  tube(c, "tankMgBarrel", mg.add(new Vector3(0, 0.04, 0.3)), mg.add(new Vector3(0, 0.05, 0.85)), 0.04, c.dark, 6);
  const hatch2 = new Vector3(0.45, turTop, turZ - 0.2);
  tube(c, "tankHatch2", hatch2, hatch2.add(new Vector3(0, 0.06, 0)), 0.5, c.accent, 12);
  // Gunner's sight box and the antenna at the back.
  box(c, "tankSight", new Vector3(0.52, turTop + 0.11, turZ + 0.55), 0.3, 0.22, 0.34, c.skin);
  box(c, "tankSightGlass", new Vector3(0.52, turTop + 0.13, turZ + 0.725), 0.22, 0.1, 0.02, c.dark);
  const ant = new Vector3(0.62, turTop, turZ - 0.85);
  tube(c, "tankAntennaBase", ant, ant.add(new Vector3(0, 0.12, 0)), 0.1, c.dark, 8);
  tube(c, "tankAntenna", ant, ant.add(new Vector3(0, 1.7, -0.08)), 0.025, c.dark, 4);
  // Stowage basket round the back of the turret.
  const backZ = turZ - 1.3 * 1.05 * Math.cos(Math.PI / 8);
  box(c, "tankBasket", new Vector3(0, turBase + 0.34, backZ - 0.2), 1.5, 0.36, 0.42, c.accent);
  // A small red light at the antenna tip.
  const tip = c.mat(`tankTip_${id}`, new Color3(1, 0.1, 0.05), 0, 0.3);
  tip.emissiveColor = new Color3(1, 0.15, 0.05);
  const tipM = MeshBuilder.CreateSphere(`tankTip_${id}`, { diameter: 0.07, segments: 6 }, scene);
  tipM.position.copyFrom(ant.add(new Vector3(0, 1.72, -0.08)));
  c.part(tipM, tip);

  return { belt: tex, linkLength: LINK, rollers, muzzle, flames };
}
