/** The weapons the player can take into a race (see Weapons.ts for what they do). */

export type WeaponId = "fire" | "wind" | "food" | "ice";

export const WEAPONS: { id: WeaponId; name: string; icon: string; description: string }[] = [
  { id: "fire", name: "Fire", icon: "🔥", description: "A fireball traps the car ahead in a ring of flames: it stops for 3 s." },
  { id: "wind", name: "Wind", icon: "🌪️", description: "A whirlwind stops the car ahead and spins it round for 3 s." },
  { id: "food", name: "Food", icon: "🍔", description: "A giant burger: the car ahead grows 3× bigger and goes 3× slower for 10 s." },
  { id: "ice", name: "Ice", icon: "🧊", description: "The car ahead is frozen in an ice cube: it stops for 3 s." },
];

export const isWeaponId = (v: unknown): v is WeaponId => WEAPONS.some((w) => w.id === v);
