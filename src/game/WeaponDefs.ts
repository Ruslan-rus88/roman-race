/** The weapons the player can take into a race (see Weapons.ts for what they do). */

export type WeaponId = "fire" | "wind" | "food" | "ice" | "electro" | "dabcha" | "snow" | "human" | "backwards" | "tornado" | "rocket";

export interface WeaponDef {
  id: WeaponId;
  name: string;
  icon: string;
  description: string;
  /** Only with this car (its own weapon); every car otherwise */
  car?: string;
}

export const WEAPONS: WeaponDef[] = [
  { id: "fire", name: "Fire", icon: "🔥", description: "A fireball traps the car ahead in a ring of flames: it stops for 3 s." },
  { id: "wind", name: "Wind", icon: "🌪️", description: "A whirlwind stops the car ahead and spins it round for 3 s." },
  { id: "food", name: "Food", icon: "🍔", description: "A giant burger: the car ahead grows 3× bigger and goes 3× slower for 10 s." },
  { id: "ice", name: "Ice", icon: "🧊", description: "The car ahead is frozen in an ice cube: it stops for 3 s.", car: "grsport" },
  { id: "electro", name: "Electro", icon: "⚡", description: "A lightning bolt shocks the car ahead: it can't move for 20 s, sparking and smoking." },
  { id: "dabcha", name: "Dabcha", icon: "🕺", description: "Dance party! Every other car stops and hops in place for 10 s while its driver dances on the roof." },
  { id: "human", name: "Hu-Changer", icon: "🏃", description: "A magic spark turns the car ahead into a human for 20 s: it has to run on foot, then it turns back into a car." },
  { id: "backwards", name: "Backwards", icon: "⏪", description: "A rewind spark hits the car ahead: it rolls back along the road at 8 km/h for 90 s." },
  { id: "tornado", name: "Tornado", icon: "🌀", description: "A tornado catches the car ahead, lifts it high into the air and drops it in a river beside the road: it floats slowly back to the road for 12 s." },
  { id: "snow", name: "Snow Cannon", icon: "❄️", description: "The gRSport's own cannon fires a giant snowflake at the car ahead: it is buried under a heap of snow and stuck for 20 s.", car: "grsport" },
  { id: "rocket", name: "Rocket", icon: "🚀", description: "The Tank’s own cannon fires a rocket at the car ahead: a big explosion throws it in the air, and it is wrecked, burning and smoking, for 15 s.", car: "tank" },
];

/** The weapons that can be taken with a car: the common ones and the car's own. */
export const weaponsFor = (carId: string): WeaponDef[] => WEAPONS.filter((w) => !w.car || w.car === carId);

/** The weapon a car races with: the chosen one, or Fire if that one belongs to another car. */
export const weaponFor = (id: WeaponId, carId: string): WeaponId => (weaponsFor(carId).some((w) => w.id === id) ? id : "fire");

export const isWeaponId = (v: unknown): v is WeaponId => WEAPONS.some((w) => w.id === v);

/** Weapons that hit every other car at once (no projectile, no aiming). */
export const hitsAll = (id: WeaponId): boolean => id === "dabcha";
