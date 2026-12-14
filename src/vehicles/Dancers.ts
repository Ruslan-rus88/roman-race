import type { TransformNode } from "@babylonjs/core";

/** Beats per second of the dance (128 BPM, the tempo of AudioManager.danceMusic) */
export const DANCE_BPS = 128 / 60;

/** A blocky dancing figure: every limb is a node turned by animateDancer. */
export interface Dancer {
  root: TransformNode;
  hips: TransformNode;
  head: TransformNode;
  armL: TransformNode;
  armR: TransformNode;
  legL: TransformNode;
  legR: TransformNode;
}

/**
 * Dance moves on the beat, changing every 4 beats: arms waving up high, the
 * dab (one arm up and out, the face in the other elbow, side swapping every
 * 2 beats), and a disco point with the hips swaying.
 */
export function animateDancer(d: Dancer, beat: number, dt: number): void {
  const k = 1 - Math.exp(-dt * 16);
  const move = Math.floor(beat / 4) % 3;
  let aL = -0.25;
  let aR = 0.25;
  let headX = 0;
  let headY = 0;
  let sway = 0;
  if (move === 0) {
    aL = -(2.5 + 0.4 * Math.sin(2 * Math.PI * beat));
    aR = 2.5 + 0.4 * Math.sin(2 * Math.PI * beat + Math.PI);
  } else if (move === 1) {
    const right = Math.floor(beat / 2) % 2 === 0;
    aR = right ? 2.3 : -1.95;
    aL = right ? 1.95 : -2.3;
    headX = 0.5;
    headY = right ? -0.5 : 0.5;
  } else {
    const up = Math.floor(beat) % 2 === 0;
    aR = up ? 2.8 : 0.5;
    aL = up ? -0.5 : -2.8;
    sway = Math.sin(Math.PI * beat) * 0.45;
  }
  d.armL.rotation.z += (aL - d.armL.rotation.z) * k;
  d.armR.rotation.z += (aR - d.armR.rotation.z) * k;
  d.head.rotation.x += (headX - d.head.rotation.x) * k;
  d.head.rotation.y += (headY - d.head.rotation.y) * k;
  d.hips.rotation.y += (sway - d.hips.rotation.y) * k;
  const bounce = Math.sin(Math.PI * beat);
  d.hips.position.y = 0.5 + Math.abs(bounce) * 0.08;
  d.legL.rotation.x = -Math.max(0, bounce) * 0.7;
  d.legR.rotation.x = -Math.max(0, -bounce) * 0.7;
}
