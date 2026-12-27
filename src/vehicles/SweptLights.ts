import { Color3, Mesh, MeshBuilder, PBRMaterial, Quaternion, Scene, Texture, Vector3 } from "@babylonjs/core";
import { BodyFrame, buildSurfacePatch } from "./CarBody";
import { SWEPT_LIGHT } from "./CarLights";

type Patch = { t0: number; t1: number; s0: number; s1: number };

/** How high the parts stand off the body (m): lamp texture 0.005, then these, then the glass. */
const RING_LIFT = 0.008;
const GUIDE_LIFT = 0.011;
const GLASS_LIFT = 0.021;

/**
 * Gold Car's swept headlights in 3D, over the lamp texture: LED light guides
 * (glowing tubes) along the lower and upper edges, two projector lenses in
 * chrome rings, and a clear glass cover a couple of centimetres above them
 * that reflects the sky, so the lamp looks like glass with real lights
 * inside, not a sticker on the paint.
 */
export function buildSweptHeadlights(
  scene: Scene,
  f: BodyFrame,
  id: string,
  patch: Patch,
  /** The lamp's albedo texture: its alpha is the lamp outline, which cuts the glass to shape */
  outline: Texture,
  part: (m: Mesh, mat: PBRMaterial) => Mesh,
  m: { led: PBRMaterial; chrome: PBRMaterial; make: (name: string, color: Color3, metallic: number, roughness: number) => PBRMaterial },
): void {
  // The lamp texture is laid out by arc length (see buildSurfacePatch with
  // arcUV): turn lamp fractions back into the body's (t, s) the same way.
  const sm = (patch.s0 + patch.s1) / 2;
  const tm = (patch.t0 + patch.t1) / 2;
  const N = 60;
  const arc = (pt: (k: number) => Vector3) => {
    const a = [0];
    for (let i = 1; i <= N; i++) a.push(a[i - 1] + Vector3.Distance(pt(i / N), pt((i - 1) / N)));
    return a.map((v) => v / a[N]);
  };
  const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
  const along = arc((k) => f.surface(lerp(patch.t0, patch.t1, k), sm));
  const across = arc((k) => f.surface(tm, lerp(patch.s0, patch.s1, k)));
  const invert = (a: number[], v: number) => {
    let i = 1;
    while (i < N && a[i] < v) i++;
    return (i - 1 + (v - a[i - 1]) / Math.max(1e-6, a[i] - a[i - 1])) / N;
  };
  const lampH = Vector3.Distance(f.surface(tm, patch.s0), f.surface(tm, patch.s1));
  /** A point of the lamp (fractions) on the right side, lifted along the outward normal, and that normal. */
  const at = (fx: number, fy: number, lift: number) => {
    const t = lerp(patch.t0, patch.t1, invert(along, fx));
    const s = lerp(patch.s0, patch.s1, invert(across, fy));
    const p = f.surface(t, s);
    const dt = f.surface(Math.min(1, t + 0.002), s).subtract(f.surface(Math.max(0, t - 0.002), s));
    const ds = f.surface(t, s + 0.05).subtract(f.surface(t, s - 0.05));
    let n = Vector3.Cross(ds, dt).normalize();
    if (n.x < -0.2 || (Math.abs(n.x) <= 0.2 && n.y < 0)) n = n.scale(-1);
    return { p: p.add(n.scale(lift)), n };
  };
  const mirror = (v: Vector3, side: number) => new Vector3(v.x * side, v.y, v.z);
  /** Turns a mesh built round +y so that +y is the normal n. */
  const face = (mesh: Mesh, n: Vector3) => {
    const axis = Vector3.Cross(Vector3.Up(), n);
    const ang = Math.acos(Math.max(-1, Math.min(1, n.y)));
    mesh.rotationQuaternion = axis.lengthSquared() > 1e-8 ? Quaternion.RotationAxis(axis.normalize(), ang) : Quaternion.Identity();
  };
  const bezier = (pts: [number, number][]) => {
    const out: [number, number][] = [pts[0]];
    for (let i = 1; i + 2 < pts.length; i += 3) {
      const [a, b, c, d] = [pts[i - 1], pts[i], pts[i + 1], pts[i + 2]];
      for (let k = 1; k <= 14; k++) {
        const u = k / 14;
        const w = [(1 - u) ** 3, 3 * u * (1 - u) ** 2, 3 * u * u * (1 - u), u ** 3];
        out.push([w[0] * a[0] + w[1] * b[0] + w[2] * c[0] + w[3] * d[0], w[0] * a[1] + w[1] * b[1] + w[2] * c[1] + w[3] * d[1]]);
      }
    }
    return out;
  };

  // Clear glass: nearly invisible, but it reflects the sky and catches highlights.
  const glass = m.make(`headGlass_${id}`, new Color3(0.02, 0.025, 0.03), 0, 0.02);
  glass.alpha = 0.38;
  glass.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
  glass.opacityTexture = outline;
  glass.useRadianceOverAlpha = true;
  glass.useSpecularOverAlpha = true;
  glass.environmentIntensity = 2;
  // Projector lenses: domes of clear, faintly blue glass that catch the sky,
  // lit from inside by a bright LED point; a chrome reflector bowl round them.
  const lensGlass = m.make(`headLens_${id}`, new Color3(0.08, 0.12, 0.2), 0, 0.03);
  lensGlass.emissiveColor = new Color3(0.45, 0.62, 1);
  lensGlass.emissiveIntensity = 0.9;
  lensGlass.environmentIntensity = 2.2;
  const bulb = m.make(`headBulb_${id}`, new Color3(1, 1, 1), 0, 0.2);
  bulb.emissiveColor = new Color3(0.92, 0.96, 1);
  bulb.emissiveIntensity = 3.4;

  for (const side of [1, -1] as const) {
    SWEPT_LIGHT.guides.forEach((g, gi) => {
      const path = bezier(g).map(([x, y]) => mirror(at(x, y, GUIDE_LIFT).p, side));
      part(MeshBuilder.CreateTube(`headGuide_${id}`, { path, radius: gi === 0 ? 0.0075 : 0.0042, tessellation: 8, cap: Mesh.CAP_ALL }, scene), m.led);
    });
    for (const [fx, fy, k] of SWEPT_LIGHT.lenses) {
      const r = Math.min(0.05, lampH * 0.17) * k;
      const { p, n } = at(fx, fy, RING_LIFT);
      const nn = mirror(n, side);
      const ring = MeshBuilder.CreateTorus(`headRing_${id}`, { diameter: r * 1.95, thickness: 0.014, tessellation: 24 }, scene);
      ring.position = mirror(p, side);
      face(ring, nn);
      part(ring, m.chrome);
      const cup = MeshBuilder.CreateCylinder(`headCup_${id}`, { diameterTop: r * 1.9, diameterBottom: r * 0.9, height: 0.012, tessellation: 24 }, scene);
      cup.position = mirror(p, side).add(nn.scale(-0.003));
      face(cup, nn);
      part(cup, m.chrome);
      const lens = MeshBuilder.CreateSphere(`headLens_${id}`, { diameter: r * 1.25, segments: 16 }, scene);
      lens.scaling.y = 0.5;
      lens.position = mirror(p, side).add(nn.scale(0.002));
      face(lens, nn);
      part(lens, lensGlass);
      const dot = MeshBuilder.CreateSphere(`headBulb_${id}`, { diameter: r * 0.42, segments: 8 }, scene);
      dot.scaling.y = 0.5;
      dot.position = mirror(p, side).add(nn.scale(0.008));
      face(dot, nn);
      part(dot, bulb);
    }
    part(buildSurfacePatch(scene, f, `headGlass_${id}`, patch.t0, patch.t1, patch.s0, patch.s1, side, GLASS_LIFT, 14, 10, true), glass);
  }
}
