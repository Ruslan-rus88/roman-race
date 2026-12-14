import { Color3, DynamicTexture, Mesh, MeshBuilder, PBRMaterial, Texture, TransformNode, Vector3, VertexBuffer } from "@babylonjs/core";
import { DANCE_BPS, animateDancer, type Dancer } from "./Dancers";
import { addMerged, box, roofSlab, tube, type WorkContext } from "./WorkParts";

/**
 * The ERBRO's roof party: a purple deck with a flashing dance floor, a
 * railing strung with chasing bulbs, a DJ at the front with turntables and
 * speakers, a gantry with the "ERBRO PARTY" sign and a disco ball, balloons
 * at the back and a crowd dancing to the beat.
 */
export function buildPartyParts(c: WorkContext): void {
  const { scene } = c;
  const deck = roofSlab(c, 0.04, c.accent);
  const yd = deck.y + 0.035;
  const rx = deck.x - 0.05;
  const z0 = deck.z0 + 0.05;
  const z1 = deck.z1 - 0.05;
  const glow = (name: string, color: Color3) => {
    const m = c.mat(`${name}_${c.id}`, color.scale(0.35), 0, 0.3);
    m.emissiveColor = color.clone();
    return m;
  };

  // ---- Dance floor: a grid of tiles in three colours that flash in turn on the beat.
  const floorCols = [new Color3(1, 0.15, 0.65), new Color3(0.1, 0.85, 1), new Color3(1, 0.85, 0.1)];
  const floorMats = floorCols.map((col, i) => glow(`partyFloor${i}`, col));
  const tiles: Mesh[][] = floorCols.map(() => []);
  const nx = 4;
  const nz = 7;
  const fz0 = z0 + 0.04;
  const fz1 = z1 - 0.04;
  const tw = (rx * 2 - 0.08) / nx;
  const td = (fz1 - fz0) / nz;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const m = MeshBuilder.CreateBox(`partyTile_${c.id}`, { width: tw - 0.03, height: 0.02, depth: td - 0.03 }, scene);
      m.position.set(-rx + 0.04 + (i + 0.5) * tw, yd + 0.01, fz0 + (j + 0.5) * td);
      tiles[(i + j * 2) % 3].push(m);
    }
  }
  tiles.forEach((list, i) => addMerged(c, `partyFloor${i}`, list, floorMats[i], c.root));

  // ---- Railing round the deck, with party bulbs along the top rail.
  const railH = 0.42;
  const corners = [new Vector3(-rx, 0, z0), new Vector3(rx, 0, z0), new Vector3(rx, 0, z1), new Vector3(-rx, 0, z1)];
  const bulbCols = [new Color3(1, 0.1, 0.1), new Color3(0.1, 1, 0.3), new Color3(0.2, 0.4, 1), new Color3(1, 0.8, 0.1)];
  const bulbMats = bulbCols.map((col, i) => glow(`partyBulb${i}`, col));
  const bulbs: Mesh[][] = bulbCols.map(() => []);
  let nb = 0;
  for (let k = 0; k < 4; k++) {
    const a = corners[k];
    const b = corners[(k + 1) % 4];
    const len = Vector3.Distance(a, b);
    const posts = Math.ceil(len / 0.6);
    for (let p = 0; p < posts; p++) {
      const q = Vector3.Lerp(a, b, p / posts);
      tube(c, "railPost", new Vector3(q.x, yd, q.z), new Vector3(q.x, yd + railH, q.z), 0.035, c.chrome, 8);
    }
    for (const h of [railH, railH * 0.5]) tube(c, "rail", new Vector3(a.x, yd + h, a.z), new Vector3(b.x, yd + h, b.z), h === railH ? 0.04 : 0.025, c.chrome, 8);
    const n = Math.floor(len / 0.27);
    for (let p = 0; p < n; p++) {
      const q = Vector3.Lerp(a, b, (p + 0.5) / n);
      const m = MeshBuilder.CreateSphere(`partyBulb_${c.id}`, { diameter: 0.065, segments: 4 }, scene);
      m.position.set(q.x, yd + railH + 0.045, q.z);
      bulbs[nb++ % 4].push(m);
    }
  }
  bulbs.forEach((list, i) => addMerged(c, `partyBulb${i}`, list, bulbMats[i], c.root));

  // ---- DJ booth at the front: a desk facing the crowd, two turntables, a mixer.
  const zt = z1 - 0.66;
  const deskH = 0.82;
  const desk = glow("partyDesk", new Color3(0.75, 0.2, 1));
  box(c, "djDesk", new Vector3(0, yd + deskH / 2, zt), 1.05, deskH, 0.36, c.dark);
  box(c, "djTop", new Vector3(0, yd + deskH + 0.02, zt), 1.12, 0.04, 0.42, c.dark);
  box(c, "djStrip", new Vector3(0, yd + deskH * 0.62, zt - 0.185), 0.95, 0.06, 0.01, desk);
  box(c, "djMixer", new Vector3(0, yd + deskH + 0.06, zt), 0.26, 0.05, 0.26, c.chrome);
  const vinylMat = c.mat(`vinyl_${c.id}`, new Color3(0.02, 0.02, 0.025), 0.2, 0.25);
  const labelMat = glow("vinylLabel", new Color3(1, 0.3, 0.1));
  const decks: TransformNode[] = [];
  for (const side of [1, -1]) {
    box(c, "djPlatter", new Vector3(side * 0.34, yd + deskH + 0.05, zt), 0.36, 0.03, 0.36, c.chrome);
    const spin = new TransformNode(`djDeck_${c.id}`, scene);
    spin.parent = c.root;
    spin.position.set(side * 0.34, yd + deskH + 0.075, zt);
    const disc = MeshBuilder.CreateCylinder(`vinyl_${c.id}`, { diameter: 0.3, height: 0.012, tessellation: 24 }, scene);
    c.add(disc, vinylMat, spin);
    const label = MeshBuilder.CreateBox(`vinylLabel_${c.id}`, { width: 0.1, height: 0.016, depth: 0.03 }, scene);
    label.position.x = 0.06;
    c.add(label, labelMat, spin);
    decks.push(spin);
  }

  // ---- Speakers in the front corners, woofers pumping on the beat.
  const woofers: Mesh[] = [];
  for (const side of [1, -1]) {
    const x = side * (rx - 0.22);
    const zs = z1 - 0.24;
    box(c, "speaker", new Vector3(x, yd + 0.38, zs), 0.38, 0.76, 0.32, c.dark);
    const tw2 = MeshBuilder.CreateCylinder(`tweeter_${c.id}`, { diameter: 0.11, height: 0.02, tessellation: 14 }, scene);
    tw2.rotation.x = Math.PI / 2;
    tw2.position.set(x, yd + 0.6, zs - 0.165);
    c.part(tw2, c.chrome);
    const woof = MeshBuilder.CreateCylinder(`woofer_${c.id}`, { diameterTop: 0.12, diameterBottom: 0.27, height: 0.04, tessellation: 18 }, scene);
    woof.rotation.x = -Math.PI / 2;
    woof.position.set(x, yd + 0.27, zs - 0.17);
    c.add(woof, vinylMat);
    woofers.push(woof);
  }

  // ---- Gantry over the floor: the sign on top, the disco ball hanging under it.
  const zg = z1 - 1.05;
  const gy = yd + 1.9;
  for (const side of [1, -1]) tube(c, "gantryPost", new Vector3(side * rx, yd, zg), new Vector3(side * rx, gy, zg), 0.06, c.chrome, 10);
  tube(c, "gantryBar", new Vector3(-rx - 0.03, gy, zg), new Vector3(rx + 0.03, gy, zg), 0.07, c.chrome, 10);
  const signW = Math.min(1.7, rx * 2 - 0.1);
  const signH = signW * 0.25;
  box(c, "signFrame", new Vector3(0, gy + 0.04 + signH / 2, zg), signW + 0.06, signH + 0.06, 0.05, c.dark);
  const sign = c.mat(`partySign_${c.id}`, Color3.White(), 0, 0.4);
  sign.albedoTexture = partySignTexture(c, "ERBRO PARTY");
  sign.emissiveTexture = sign.albedoTexture;
  sign.emissiveColor = new Color3(0.8, 0.8, 0.8);
  for (const face of [-1, 1]) {
    const board = MeshBuilder.CreatePlane(`partySign_${c.id}`, { width: signW, height: signH }, scene);
    board.position.set(0, gy + 0.04 + signH / 2, zg + face * 0.027);
    if (face > 0) board.rotation.y = Math.PI; // faces forwards
    c.part(board, sign);
  }
  tube(c, "ballWire", new Vector3(0, gy, zg), new Vector3(0, gy - 0.3, zg), 0.012, c.dark, 4);
  const ballMat = c.mat(`discoBall_${c.id}`, new Color3(0.85, 0.86, 0.9), 1, 0.06);
  ballMat.emissiveColor = new Color3(1, 1, 1);
  const ball = MeshBuilder.CreateSphere(`discoBall_${c.id}`, { diameter: 0.3, segments: 5 }, scene).convertToFlatShadedMesh();
  ball.position.set(0, gy - 0.45, zg);
  c.add(ball, ballMat);

  // ---- Balloons tied to the back corners of the railing.
  const balloonMats = [new Color3(0.95, 0.1, 0.15), new Color3(1, 0.8, 0.1), new Color3(0.6, 0.2, 1)].map((col, i) =>
    c.mat(`balloon${i}_${c.id}`, col, 0, 0.18),
  );
  const white = c.mat(`string_${c.id}`, new Color3(0.9, 0.9, 0.9), 0, 0.6);
  for (const side of [1, -1]) {
    const tie = new Vector3(side * rx, yd + railH, z0);
    for (let k = 0; k < 3; k++) {
      const top = tie.add(new Vector3(side * (0.08 + 0.12 * k), 0.85 + 0.12 * ((k + 1) % 3), -0.08 - 0.1 * ((k * 2) % 3)));
      tube(c, "balloonString", tie, top, 0.008, white, 3);
      const m = MeshBuilder.CreateSphere(`balloon_${c.id}`, { diameter: 0.28, segments: 8 }, scene);
      m.scaling.y = 1.22;
      m.position.set(top.x, top.y + 0.16, top.z);
      c.part(m, balloonMats[(k + (side > 0 ? 0 : 1)) % 3]);
    }
  }

  // ---- The people: the DJ behind the desk and a crowd on the floor, facing the cars behind.
  const peopleMat = c.mat(`partyPeople_${c.id}`, Color3.White(), 0, 0.75);
  const people: Dancer[] = [
    person(c, peopleMat, new Vector3(0, yd, z1 - 0.3), Math.PI, LOOKS[0], true),
    person(c, peopleMat, new Vector3(-0.42, yd, z0 + 0.5), Math.PI + 0.35, LOOKS[1]),
    person(c, peopleMat, new Vector3(0.45, yd, z0 + 0.75), Math.PI - 0.45, LOOKS[2]),
    person(c, peopleMat, new Vector3(-0.05, yd, zg - 0.55), Math.PI + 0.1, LOOKS[3]),
  ];

  let last = -1;
  c.animate((t) => {
    const dt = last < 0 ? 0 : Math.min(0.1, t - last);
    last = t;
    const beat = t * DANCE_BPS;
    people.forEach((d, i) => animateDancer(d, beat + i * 4, dt));
    floorMats.forEach((m, i) => {
      const p = (((beat - i) % 3) + 3) % 3;
      m.emissiveIntensity = 0.2 + 2.2 * Math.max(0, 1 - p);
    });
    const chase = Math.floor(beat * 2);
    bulbMats.forEach((m, i) => (m.emissiveIntensity = (chase + i) % 4 === 0 ? 3 : 0.35));
    const kick = Math.max(0, 1 - (beat % 1) * 4);
    for (const w of woofers) w.scaling.x = w.scaling.z = 1 + 0.25 * kick;
    desk.emissiveIntensity = 0.6 + 1.6 * kick;
    for (const d of decks) d.rotation.y = t * 3.5;
    ball.rotation.y = t * 1.3;
    ballMat.emissiveIntensity = 0.08 + 0.5 * Math.max(0, Math.sin(t * 17)) ** 12;
  });
}

interface Look {
  shirt: string;
  pants: string;
  skin: string;
  hair: string;
}

const LOOKS: Look[] = [
  { shirt: "#212121", pants: "#263238", skin: "#c68863", hair: "#1b1b1b" },
  { shirt: "#ff3d9a", pants: "#1a237e", skin: "#f1c6a5", hair: "#f2c94c" },
  { shirt: "#ffd21f", pants: "#37474f", skin: "#8d5a3b", hair: "#2b1a10" },
  { shirt: "#29e0ff", pants: "#4a148c", skin: "#e8b48f", hair: "#b23a1d" },
];

/**
 * A party guest: blocky like the Dabcha driver, but with hair instead of a
 * helmet. Each limb is one vertex-coloured mesh, so a person is six draw
 * calls. The DJ wears headphones.
 */
function person(c: WorkContext, mat: PBRMaterial, pos: Vector3, rotY: number, look: Look, dj = false): Dancer {
  const { scene } = c;
  const col = (hex: string) => Color3.FromHexString(hex).toLinearSpace();
  const node = (name: string, parent: TransformNode, x: number, y: number) => {
    const n = new TransformNode(`${name}_${c.id}`, scene);
    n.parent = parent;
    n.position.set(x, y, 0);
    return n;
  };
  /** Merges the pieces (built in the limb's space) into one mesh hung on the limb. */
  const limb = (parent: TransformNode, pieces: [Mesh, Color3][]) => {
    for (const [m, color] of pieces) {
      const n = m.getTotalVertices();
      const rgba = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) rgba.set([color.r, color.g, color.b, 1], i * 4);
      m.setVerticesData(VertexBuffer.ColorKind, rgba);
    }
    addMerged(c, "partyPerson", pieces.map(([m]) => m), mat, parent);
  };
  const cube = (w: number, h: number, d: number, x: number, y: number, z = 0) => {
    const m = MeshBuilder.CreateBox("pp", { width: w, height: h, depth: d }, scene);
    m.position.set(x, y, z);
    return m;
  };
  const ball = (dia: number, x: number, y: number, z = 0, segments = 6) => {
    const m = MeshBuilder.CreateSphere("pp", { diameter: dia, segments }, scene);
    m.position.set(x, y, z);
    return m;
  };
  const shirt = col(look.shirt);
  const pants = col(look.pants);
  const skin = col(look.skin);
  const hair = col(look.hair);
  const shoe = col("#f5f5f5");
  const dark = col("#111111");

  const root = new TransformNode(`partyPerson_${c.id}`, scene);
  root.parent = c.root;
  root.position.copyFrom(pos);
  root.rotation.y = rotY;
  const hips = node("hips", root, 0, 0.5);
  const legL = node("legL", hips, -0.1, 0);
  const legR = node("legR", hips, 0.1, 0);
  for (const leg of [legL, legR]) {
    limb(leg, [
      [cube(0.13, 0.46, 0.14, 0, -0.24), pants],
      [cube(0.14, 0.07, 0.22, 0, -0.47, 0.04), shoe],
    ]);
  }
  limb(hips, [[cube(0.36, 0.44, 0.2, 0, 0.22), shirt]]);
  const armL = node("armL", hips, -0.24, 0.4);
  const armR = node("armR", hips, 0.24, 0.4);
  for (const arm of [armL, armR]) {
    limb(arm, [
      [cube(0.1, 0.3, 0.1, 0, -0.14), shirt],
      [cube(0.085, 0.13, 0.085, 0, -0.34), skin],
      [ball(0.11, 0, -0.43), skin],
    ]);
  }
  const head = node("head", hips, 0, 0.47);
  const headParts: [Mesh, Color3][] = [
    [cube(0.1, 0.08, 0.1, 0, 0.02), skin],
    [ball(0.27, 0, 0.18, 0, 10), skin],
    [cube(0.035, 0.04, 0.02, -0.055, 0.2, 0.125), dark],
    [cube(0.035, 0.04, 0.02, 0.055, 0.2, 0.125), dark],
    [cube(0.08, 0.02, 0.02, 0, 0.12, 0.125), dark],
  ];
  const cap = ball(0.29, 0, 0.24, -0.025, 10);
  cap.scaling.set(1, 0.72, 1);
  headParts.push([cap, hair]);
  if (dj) {
    headParts.push([cube(0.05, 0.12, 0.1, -0.15, 0.18), dark], [cube(0.05, 0.12, 0.1, 0.15, 0.18), dark], [cube(0.32, 0.03, 0.05, 0, 0.34), dark]);
  }
  limb(head, headParts);
  return { root, hips, head, armL, armR, legL, legR };
}

/** "ERBRO PARTY" in neon letters on a purple board. */
function partySignTexture(c: WorkContext, text: string): DynamicTexture {
  const w = 512;
  const h = 128;
  const tex = new DynamicTexture(`partySign_${c.id}`, { width: w, height: h }, c.scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, "#3a137a");
  g.addColorStop(1, "#6a1b9a");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "#29e0ff";
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, w - 16, h - 16);
  ctx.font = "italic bold 62px Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "#ff3d9a";
  ctx.shadowBlur = 18;
  ctx.fillStyle = "#ffe14d";
  ctx.fillText(text, w / 2, h / 2 + 4);
  tex.update(true);
  tex.wrapU = tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  c.own(tex);
  return tex;
}
