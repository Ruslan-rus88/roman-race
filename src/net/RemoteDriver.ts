import { Quaternion, Vector3 } from "@babylonjs/core";
import type { CarSnapshot } from "../../server/protocol";

/**
 * How far in the past other players' cars are shown (s). At 20 states a
 * second there is then almost always a state on each side of the time
 * shown, even with some network jitter, so the motion stays smooth.
 */
export const INTERP_DELAY = 0.12;
/** Longest gap (s) bridged by carrying on at the last known velocity */
const MAX_EXTRAPOLATION = 0.3;
/** A jump this long (m) between two states is a reset or teleport: not smoothed */
const JUMP = 10;
/** States kept (s) */
const KEEP = 1;

const tmpA = new Vector3();
const tmpB = new Vector3();

/** The states received for one other player's car, and the pose to show at a given race time. */
export class RemoteDriver {
  private readonly buf: CarSnapshot[] = [];
  /** The car body was teleported last step (the physics must stop teleporting it) */
  teleporting = false;

  constructor(readonly netId: string) {}

  get latest(): CarSnapshot | null {
    return this.buf[this.buf.length - 1] ?? null;
  }

  push(s: CarSnapshot): void {
    const last = this.latest;
    if (last && s.t <= last.t) return; // late or repeated
    this.buf.push(s);
    while (this.buf.length > 2 && this.buf[1].t < s.t - KEEP) this.buf.shift();
  }

  /**
   * Writes the pose at race time `t` into `pos` and `rot`, and returns the
   * state nearest that time (for steering, engine and lights); null before
   * the first state has arrived.
   */
  sample(t: number, pos: Vector3, rot: Quaternion): CarSnapshot | null {
    const s = this.pose(t, pos, rot);
    // The states carry rounded rotations: Havok ignores a target transform
    // whose quaternion is even slightly off unit length (the body then keeps
    // its last velocity and flies off), so it always gets a normalized one.
    if (s) rot.normalize();
    return s;
  }

  private pose(t: number, pos: Vector3, rot: Quaternion): CarSnapshot | null {
    const b = this.buf;
    if (!b.length) return null;
    const first = b[0];
    if (t <= first.t) {
      pos.set(first.p[0], first.p[1], first.p[2]);
      rot.set(first.q[0], first.q[1], first.q[2], first.q[3]);
      return first;
    }
    const last = b[b.length - 1];
    if (t >= last.t) {
      // Nothing newer yet: carry on at the last velocity for a moment.
      const dt = Math.min(t - last.t, MAX_EXTRAPOLATION);
      pos.set(last.p[0] + last.v[0] * dt, last.p[1] + last.v[1] * dt, last.p[2] + last.v[2] * dt);
      rot.set(last.q[0], last.q[1], last.q[2], last.q[3]);
      return last;
    }
    let i = b.length - 2;
    while (i > 0 && b[i].t > t) i--;
    const a = b[i];
    const c = b[i + 1];
    const span = c.t - a.t;
    const k = (t - a.t) / span;
    const pa = tmpA.set(a.p[0], a.p[1], a.p[2]);
    const pc = tmpB.set(c.p[0], c.p[1], c.p[2]);
    if (Vector3.DistanceSquared(pa, pc) > JUMP * JUMP) {
      // A reset: no sliding across the gap.
      const s = k < 0.5 ? a : c;
      pos.set(s.p[0], s.p[1], s.p[2]);
      rot.set(s.q[0], s.q[1], s.q[2], s.q[3]);
      return s;
    }
    // Cubic Hermite through both positions with both velocities: follows
    // the curve of a corner instead of cutting it with straight segments.
    const k2 = k * k;
    const k3 = k2 * k;
    const h00 = 2 * k3 - 3 * k2 + 1;
    const h10 = k3 - 2 * k2 + k;
    const h01 = -2 * k3 + 3 * k2;
    const h11 = k3 - k2;
    pos.set(
      h00 * a.p[0] + h10 * span * a.v[0] + h01 * c.p[0] + h11 * span * c.v[0],
      h00 * a.p[1] + h10 * span * a.v[1] + h01 * c.p[1] + h11 * span * c.v[1],
      h00 * a.p[2] + h10 * span * a.v[2] + h01 * c.p[2] + h11 * span * c.v[2],
    );
    const qa = new Quaternion(a.q[0], a.q[1], a.q[2], a.q[3]);
    const qc = new Quaternion(c.q[0], c.q[1], c.q[2], c.q[3]);
    Quaternion.SlerpToRef(qa, qc, k, rot);
    return k < 0.5 ? a : c;
  }
}
