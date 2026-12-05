import { Color3, DynamicTexture, Mesh, MeshBuilder, PBRMaterial, Scene, Texture, VertexBuffer, VertexData } from "@babylonjs/core";

/**
 * Struck Roman coins and a cut gem for the pick-ups.
 *
 * Each coin face is drawn as a height map (raised rim, bead ring, laurel
 * wreath, "ROMA", a big ¢ and the value in Roman numerals). From it come a
 * colour map (raised parts bright, recesses darker: cheap ambient occlusion)
 * and a normal map, so the relief catches the light as the coin spins.
 */

const SIZE = 512;

interface Metal {
  /** Highlight, base and shadow tones of the metal */
  hi: [number, number, number];
  mid: [number, number, number];
  lo: [number, number, number];
  numeral: string;
}

const METALS: Metal[] = [
  { hi: [255, 196, 140], mid: [204, 116, 64], lo: [90, 40, 18], numeral: "X" },
  { hi: [255, 255, 255], mid: [196, 204, 216], lo: [86, 92, 104], numeral: "XXV" },
  { hi: [255, 232, 130], mid: [238, 176, 40], lo: [118, 66, 4], numeral: "L" },
];

/** Where the coin's edge (reeding) lives in the texture: a corner strip outside the face circle. */
const EDGE_UV = { u0: 0.0, v0: 0.955, u1: 0.25, v1: 0.995 };

function drawHeight(ctx: CanvasRenderingContext2D, numeral: string): void {
  const c = SIZE / 2;
  const R = SIZE / 2;
  const grey = (v: number) => {
    const g = Math.round(Math.max(0, Math.min(1, v)) * 255);
    return `rgb(${g},${g},${g})`;
  };
  ctx.fillStyle = grey(0);
  ctx.fillRect(0, 0, SIZE, SIZE);
  // Field, slightly domed.
  const field = ctx.createRadialGradient(c, c, 0, c, c, R);
  field.addColorStop(0, grey(0.42));
  field.addColorStop(0.86, grey(0.34));
  field.addColorStop(1, grey(0.34));
  ctx.fillStyle = field;
  ctx.beginPath();
  ctx.arc(c, c, R * 0.995, 0, Math.PI * 2);
  ctx.fill();
  // Raised rim.
  ctx.strokeStyle = grey(1);
  ctx.lineWidth = R * 0.09;
  ctx.beginPath();
  ctx.arc(c, c, R * 0.94, 0, Math.PI * 2);
  ctx.stroke();
  // Bead ring.
  ctx.fillStyle = grey(0.8);
  for (let i = 0; i < 56; i++) {
    const a = (i / 56) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(c + Math.cos(a) * R * 0.83, c + Math.sin(a) * R * 0.83, R * 0.018, 0, Math.PI * 2);
    ctx.fill();
  }
  // Laurel wreath: two branches along the lower ring, leaves in pairs.
  ctx.fillStyle = grey(0.74);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      const a = Math.PI / 2 + side * (0.28 + i * 0.16);
      const r = R * 0.72;
      const x = c + Math.cos(a) * r;
      const y = c + Math.sin(a) * r;
      for (const o of [-1, 1]) {
        ctx.save();
        ctx.translate(x + Math.cos(a) * o * R * 0.035, y + Math.sin(a) * o * R * 0.035);
        ctx.rotate(a + Math.PI / 2 + side * o * 0.5);
        ctx.beginPath();
        ctx.ellipse(0, 0, R * 0.055, R * 0.02, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }
  // "ROMA" along the top.
  ctx.fillStyle = grey(0.82);
  ctx.font = `bold ${Math.round(R * 0.17)}px Georgia, 'Times New Roman', serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const word = "ROMA";
  const spread = 0.22;
  for (let i = 0; i < word.length; i++) {
    const a = -Math.PI / 2 + (i - (word.length - 1) / 2) * spread;
    ctx.save();
    ctx.translate(c + Math.cos(a) * R * 0.66, c + Math.sin(a) * R * 0.66);
    ctx.rotate(a + Math.PI / 2);
    ctx.fillText(word[i], 0, 0);
    ctx.restore();
  }
  // The coin symbol, big and bold, with a soft shoulder so it reads as relief.
  ctx.font = `bold ${Math.round(R * 0.78)}px Georgia, 'Times New Roman', serif`;
  ctx.shadowColor = grey(0.62);
  ctx.shadowBlur = R * 0.04;
  ctx.fillStyle = grey(0.95);
  ctx.fillText("¢", c, c - R * 0.03);
  ctx.shadowBlur = 0;
  // Value in Roman numerals under it.
  ctx.font = `bold ${Math.round(R * 0.16)}px Georgia, 'Times New Roman', serif`;
  ctx.fillStyle = grey(0.85);
  ctx.fillText(numeral, c, c + R * 0.44);
  // Reeded edge strip (used by the coin's side).
  const ex = EDGE_UV.u0 * SIZE;
  const ew = (EDGE_UV.u1 - EDGE_UV.u0) * SIZE;
  const ey = (1 - EDGE_UV.v1) * SIZE;
  const eh = (EDGE_UV.v1 - EDGE_UV.v0) * SIZE;
  for (let i = 0; i < ew; i += 4) {
    ctx.fillStyle = grey(i % 8 === 0 ? 0.78 : 0.5);
    ctx.fillRect(ex + i, ey, 4, eh);
  }
}

/** Colour and normal maps for one metal. */
function coinTextures(scene: Scene, kind: number): { albedo: DynamicTexture; normal: DynamicTexture } {
  const metal = METALS[kind];
  const albedo = new DynamicTexture(`coinAlbedo${kind}`, { width: SIZE, height: SIZE }, scene, true);
  const normal = new DynamicTexture(`coinNormal${kind}`, { width: SIZE, height: SIZE }, scene, true);
  for (const t of [albedo, normal]) {
    t.wrapU = t.wrapV = Texture.CLAMP_ADDRESSMODE;
    t.anisotropicFilteringLevel = 8;
  }
  const actx = albedo.getContext() as unknown as CanvasRenderingContext2D;
  const nctx = normal.getContext() as unknown as CanvasRenderingContext2D;
  const aImg = actx.createImageData(SIZE, SIZE);
  const nImg = nctx.createImageData(SIZE, SIZE);
  if (!aImg || !nImg) return { albedo, normal }; // no real canvas (headless tests)
  // The height map is drawn on the albedo canvas first, read back, then replaced.
  drawHeight(actx, metal.numeral);
  const h = actx.getImageData(0, 0, SIZE, SIZE).data;
  const H = (x: number, y: number) => h[(Math.min(SIZE - 1, Math.max(0, y)) * SIZE + Math.min(SIZE - 1, Math.max(0, x))) * 4] / 255;
  const strength = 6;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      const v = H(x, y);
      // Colour: shadow → base → highlight with the height.
      const t = v < 0.5 ? v / 0.5 : (v - 0.5) / 0.5;
      const [a, b] = v < 0.5 ? [metal.lo, metal.mid] : [metal.mid, metal.hi];
      for (let k = 0; k < 3; k++) aImg.data[i + k] = a[k] + (b[k] - a[k]) * t;
      aImg.data[i + 3] = 255;
      // Normal from the height slope (tangent space, +z out of the face).
      const dx = (H(x + 1, y) - H(x - 1, y)) * strength;
      const dy = (H(x, y + 1) - H(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      nImg.data[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      nImg.data[i + 1] = ((dy / len) * 0.5 + 0.5) * 255;
      nImg.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      nImg.data[i + 3] = 255;
    }
  }
  actx.putImageData(aImg, 0, 0);
  nctx.putImageData(nImg, 0, 0);
  albedo.update(true);
  normal.update(true);
  return { albedo, normal };
}

/** Squeezes a mesh's UVs into a texture rectangle (the reeded edge strip). */
function squeezeUV(mesh: Mesh, r: typeof EDGE_UV): void {
  const uv = mesh.getVerticesData(VertexBuffer.UVKind);
  if (!uv) return;
  for (let i = 0; i < uv.length; i += 2) {
    uv[i] = r.u0 + (uv[i] % 1) * (r.u1 - r.u0);
    uv[i + 1] = r.v0 + (uv[i + 1] % 1) * (r.v1 - r.v0);
  }
  mesh.setVerticesData(VertexBuffer.UVKind, uv);
}

/** A struck coin standing up (face along z), with its material. */
export function buildCoin(scene: Scene, kind: number, diameter: number): { mesh: Mesh; mat: PBRMaterial; textures: Texture[] } {
  const { albedo, normal } = coinTextures(scene, kind);
  const thick = diameter * 0.12;
  // Faces: circular UVs on both caps (the back one mirrored back so the ¢ reads right), edge strip on the side.
  const face = MeshBuilder.CreateCylinder("coinFace", { diameter, height: thick, tessellation: 48 }, scene);
  const uv = face.getVerticesData(VertexBuffer.UVKind)!;
  const pos = face.getVerticesData(VertexBuffer.PositionKind)!;
  const nrm = face.getVerticesData(VertexBuffer.NormalKind)!;
  for (let i = 0, v = 0; v < pos.length / 3; v++, i += 2) {
    const ny = nrm[v * 3 + 1];
    if (Math.abs(ny) > 0.9) {
      // Cap: planar map of x/z onto the face circle; the bottom cap mirrored so both sides read the same.
      const x = pos[v * 3] / diameter + 0.5;
      const z = pos[v * 3 + 2] / diameter + 0.5;
      uv[i] = ny > 0 ? 1 - x : x;
      uv[i + 1] = 1 - z;
    } else {
      uv[i] = EDGE_UV.u0 + (uv[i] % 1) * (EDGE_UV.u1 - EDGE_UV.u0);
      uv[i + 1] = EDGE_UV.v0 + (uv[i + 1] % 1) * (EDGE_UV.v1 - EDGE_UV.v0);
    }
  }
  face.setVerticesData(VertexBuffer.UVKind, uv);
  // A rounded lip around the edge for a chunky silhouette.
  const lip = MeshBuilder.CreateTorus("coinLip", { diameter: diameter * 0.985, thickness: thick * 1.05, tessellation: 48 }, scene);
  squeezeUV(lip, EDGE_UV);
  const mesh = Mesh.MergeMeshes([face, lip], true, true)!;
  // Stand the coin up: its face looks along z, it spins about y.
  mesh.rotation.x = Math.PI / 2;
  mesh.bakeCurrentTransformIntoVertices();

  const mat = new PBRMaterial(`coin${kind}`, scene);
  mat.albedoColor = Color3.White();
  mat.albedoTexture = albedo;
  mat.bumpTexture = normal;
  mat.bumpTexture.level = 1.2;
  mat.metallic = 1;
  mat.roughness = kind === 1 ? 0.18 : 0.24;
  // Bright: the struck pattern glows a little on its own, so coins read from afar and at night.
  mat.emissiveTexture = albedo;
  mat.emissiveColor = new Color3(0.5, 0.5, 0.5);
  mat.environmentIntensity = 1.4;
  return { mesh, mat, textures: [albedo, normal] };
}

/**
 * A brilliant-cut gem: a flat table, a crown of facets and a deep pointed
 * pavilion, flat shaded so every facet flashes as it turns.
 */
export function buildGem(scene: Scene, size: number, color: Color3): { mesh: Mesh; mat: PBRMaterial } {
  const sides = 10;
  const R = size / 2;
  const rings: [number, number][] = [
    [R * 0.55, R * 0.62], // table edge
    [R, R * 0.18], // girdle top
    [R, -R * 0.02], // girdle bottom
  ];
  const tip = -R * 1.25;
  const tableY = R * 0.62;
  const positions: number[] = [];
  const indices: number[] = [];
  const colors: number[] = [];
  // Each facet gets its own tint, so neighbouring facets read light/dark like a cut stone.
  let facet = 0;
  const tri = (a: number[], b: number[], c: number[], light = 1) => {
    const o = positions.length / 3;
    positions.push(...a, ...b, ...c);
    indices.push(o, o + 1, o + 2);
    const v = light * (0.62 + 0.38 * ((facet++ * 7) % 5) / 4);
    for (let j = 0; j < 3; j++) colors.push(v, v, v, 1);
  };
  const pt = (r: number, y: number, k: number, twist = 0) => {
    const a = ((k + twist) / sides) * Math.PI * 2;
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  };
  for (let k = 0; k < sides; k++) {
    // Table.
    tri([0, tableY, 0], pt(rings[0][0], tableY, k + 1), pt(rings[0][0], tableY, k), 1.3);
    // Crown: table edge → girdle (staggered for star facets).
    const t0 = pt(rings[0][0], rings[0][1], k);
    const t1 = pt(rings[0][0], rings[0][1], k + 1);
    const g0 = pt(rings[1][0], rings[1][1], k);
    const gm = pt(rings[1][0], rings[1][1], k, 0.5);
    const g1 = pt(rings[1][0], rings[1][1], k + 1);
    tri(t0, t1, gm);
    tri(t0, gm, g0);
    tri(t1, g1, gm);
    // Girdle band.
    const b0 = pt(rings[2][0], rings[2][1], k);
    const b1 = pt(rings[2][0], rings[2][1], k + 1);
    tri(g0, g1, b1);
    tri(g0, b1, b0);
    // Pavilion down to the tip, two facets a side, darker (the light goes in there).
    const pm = pt(R * 0.55, R * -0.55, k, 0.5);
    tri(b0, b1, pm, 0.75);
    tri(b0, pm, [0, tip, 0], 0.6);
    tri(pm, b1, [0, tip, 0], 0.6);
  }
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.colors = colors;
  const mesh = new Mesh("gem", scene);
  vd.applyToMesh(mesh);
  // Facets were wound clockwise seen from outside in places: draw both sides.
  const mat = new PBRMaterial("gemMat", scene);
  mat.albedoColor = color.toLinearSpace();
  mat.metallic = 0.55;
  mat.roughness = 0.06;
  mat.emissiveColor = color.scale(0.3);
  mat.environmentIntensity = 2.4;
  mat.backFaceCulling = false;
  mat.clearCoat.isEnabled = true;
  mat.clearCoat.intensity = 1;
  mat.clearCoat.roughness = 0;
  return { mesh, mat };
}
