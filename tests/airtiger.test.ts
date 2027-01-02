import { describe, expect, it } from "vitest";
import { CAR_WEAPONS, NET_WEAPONS } from "../server/index";
import { sleepEnd } from "../src/game/SleepBed";
import { SLEEP, WEAPONS, WEAPON_RECHARGE, rechargeAfter, weaponFor, weaponsFor } from "../src/game/WeaponDefs";
import { rating, starText } from "../src/ui/CarCard";
import { CARS, getCar } from "../src/vehicles/CarDefinitions";
import { referenceLap, straightRun } from "../src/vehicles/Performance";
import { bumperSteps } from "../src/vehicles/TigerParts";
import { FULL_UPGRADES, applyUpgrades, starRating } from "../src/vehicles/Upgrades";

describe("AirTiger", () => {
  const tiger = getCar("airtiger");
  it("has 20 stars, upgraded or not, and is open at level 1 for testing", () => {
    expect(tiger.name).toBe("AirTiger");
    expect(starRating(tiger)).toBe(20);
    expect(starRating(applyUpgrades(tiger, FULL_UPGRADES))).toBe(20);
    expect(starRating(applyUpgrades(getCar("giove"), FULL_UPGRADES))).toBe(10);
    expect(tiger.unlockLevel).toBe(1);
    expect(tiger.playerOnly).toBe(true);
    expect(rating(20).match(/★/g)!.length).toBe(40); // 2 rows of 10, each drawn grey and gold
    expect(starText(20)).toBe("★ × 20");
    expect(starText(2.5)).toBe("★★");
  });
  it("is the fastest car of all, as its card says, and the quickest round a lap", () => {
    const run = straightRun(tiger);
    expect(Math.abs(run.topSpeedKmh - tiger.stats.topSpeedKmh)).toBeLessThan(15);
    expect(Math.abs(run.zeroTo100 - tiger.stats.zeroTo100)).toBeLessThan(0.25);
    for (const c of CARS) {
      if (c === tiger) continue;
      expect(c.stats.topSpeedKmh).toBeLessThan(tiger.stats.topSpeedKmh);
      expect(referenceLap(c)).toBeGreaterThan(referenceLap(tiger));
    }
  });
  it("is longer than every other sports car", () => {
    for (const c of CARS) if (c.stars && c.stars > 5 && c !== tiger) expect(c.body.length).toBeLessThan(tiger.body.length - 1);
  });
  it("raises its bumper in three steps", () => {
    expect([50, 150, 250, 350].map((v) => bumperSteps(v).reduce((a, b) => a + b))).toEqual([0, 1, 2, 3]);
  });
});

describe("Sleep", () => {
  it("is AirTiger's own weapon, in the game and on the server", () => {
    expect(weaponsFor("airtiger").some((w) => w.id === "sleep")).toBe(true);
    expect(weaponFor("sleep", "gladius")).toBe("fire");
    expect([...NET_WEAPONS].sort()).toEqual(WEAPONS.map((w) => w.id).sort());
    for (const w of WEAPONS) expect(CAR_WEAPONS[w.id]).toBe(w.car);
  });
  it("sleeps 10 s, burns 3 s, then takes 80 s to charge (online: short hits, the usual charge)", () => {
    expect(sleepEnd(SLEEP.sleep + SLEEP.burn)).toBe(10);
    expect(SLEEP.sleep + SLEEP.burn).toBe(13);
    expect(rechargeAfter("sleep")).toBe(80);
    expect(rechargeAfter("sleep", true)).toBe(WEAPON_RECHARGE);
    expect(rechargeAfter("fire")).toBe(WEAPON_RECHARGE);
  });
});
