/** The weapons the player can take into a race (see Weapons.ts for what they do). */

export type WeaponId = "fire" | "wind" | "food" | "ice" | "electro" | "dabcha" | "snow" | "human" | "backwards" | "tornado" | "rocket" | "icecream" | "sleep";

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
  { id: "icecream", name: "Turn Ice Cream", icon: "🍦", description: "The Ice Cream car's own weapon turns the car ahead into a giant ice cream cone that crawls along, melting. The further back you are, the longer it lasts: 10 s when you are 1st, 20 s when 2nd, 30 s when 3rd (up to 50 s), and 60 s when you are last.", car: "icecream" },
  { id: "sleep", name: "Sleep", icon: "😴", description: "AirTiger's own weapon puts the car ahead to bed: it sleeps for 10 s, then the bed burns for 3 s.", car: "airtiger" },
];

/** Sleep: how long the hit car sleeps and then burns, and how long the weapon then takes to charge (s) */
export const SLEEP = { sleep: 10, burn: 3, recharge: 80 };
/** Seconds for a weapon to charge, before its first shot and (but for Sleep) after each one */
export const WEAPON_RECHARGE = 10;
/** Seconds to charge again after a shot. Online every hit is short, and so is every charge. */
export const rechargeAfter = (id: WeaponId, online = false): number => (id === "sleep" && !online ? SLEEP.recharge : WEAPON_RECHARGE);

/**
 * Turn Ice Cream: how long the hit car stays an ice cream (s), from the
 * thrower's place in a field of `field` cars: 10 s a place (at most 50 s),
 * and 60 s from the last, the most of all.
 */
export function iceCreamTime(position: number, field: number): number {
  if (field > 1 && position >= field) return 60;
  return Math.min(50, 10 * Math.max(1, position));
}

/** The weapons that can be taken with a car: the common ones and the car's own. */
export const weaponsFor = (carId: string): WeaponDef[] => WEAPONS.filter((w) => !w.car || w.car === carId);

/** The weapon a car races with: the chosen one, or Fire if that one belongs to another car. */
export const weaponFor = (id: WeaponId, carId: string): WeaponId => (weaponsFor(carId).some((w) => w.id === id) ? id : "fire");

export const isWeaponId = (v: unknown): v is WeaponId => WEAPONS.some((w) => w.id === v);

/** Weapons that hit every other car at once (no projectile, no aiming). */
export const hitsAll = (id: WeaponId): boolean => id === "dabcha";
