import { PARTS, PART_SLOTS, SIZES, SIZE_IDS } from "../src/vehicles/CarParts";
import { newBuild, type CarBuild } from "../src/vehicles/CarBuild";

/** Cars built from random parts and sizes: the same ones every time. */
export function randomBuilds(count: number, seed = 1): CarBuild[] {
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), s | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  return Array.from({ length: count }, (_, i) => {
    const b = newBuild(`Build ${i}`);
    for (const slot of PART_SLOTS) b.parts[slot] = PARTS[slot][Math.floor(rnd() * PARTS[slot].length)].id;
    for (const id of SIZE_IDS) b.sizes[id] = Math.round(SIZES[id].min + rnd() * (SIZES[id].max - SIZES[id].min)) + 0; // + 0: no "-0"
    return b;
  });
}
