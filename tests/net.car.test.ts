/** Built cars online: what other players get to see of them, and which car their driver races. */
import { describe, expect, it } from "vitest";
import { cleanBuild as relayed } from "../server/index";
import { weaponFor } from "../src/game/WeaponDefs";
import { myNetCarId, netBuild, netCar, netCarId, netCarName } from "../src/net/NetCar";
import type { PlayerInfo } from "../server/protocol";
import { SaveManager } from "../src/save/SaveManager";
import { assembleCar } from "../src/vehicles/AssembleCar";
import { newBuild } from "../src/vehicles/CarBuild";
import { getCar } from "../src/vehicles/CarDefinitions";
import { randomBuilds } from "./builds";

const info = (build?: unknown): PlayerInfo => ({ id: "ab12", name: "Ann", carId: "grsport", paint: "#c0392b", build: build as PlayerInfo["build"] });
const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), length: 0, key: () => null };
};

describe("built cars online", () => {
  it("are the same car on the other player's screen", () => {
    for (const b of randomBuilds(40)) {
      const seen = netCar(info(relayed(JSON.parse(JSON.stringify(netBuild("my_1", b))))));
      expect(seen).toEqual({ ...assembleCar(b, "my_1"), id: "net_ab12" });
    }
  });

  it("do not get mixed up with a car this player built under the same id", () => {
    const save = new SaveManager(memory());
    const id = save.saveBuild(newBuild("Mine"))!;
    const theirs = info(netBuild(id, { ...newBuild("Theirs") }));
    expect(netCarName(theirs)).toBe("Theirs");
    expect(netCar(theirs)).toMatchObject({ id: "net_ab12", name: "Theirs" });
    expect(getCar(id).name).toBe("Mine");
  });

  it("can be assembled whatever another game sends", () => {
    for (const raw of [{}, { id: "x", parts: { body: "from_the_future" }, sizes: { length: 1e6 }, look: { paint: "nope" } }, { parts: null, name: 7 }]) {
      const def = netCar(info(raw));
      expect(def.body.length).toBeGreaterThan(2);
      expect(def.body.length).toBeLessThan(8);
      expect(netCarName(info(raw))).toBe(def.name);
    }
  });

  it("leave the game's cars as they are, and take no car's own weapon", () => {
    expect(netCar(info())).toBe(getCar("grsport"));
    expect(weaponFor("ice", netCarId(info()))).toBe("ice");
    expect(weaponFor("ice", netCarId(info(netBuild("my_1", newBuild()))))).toBe("fire");
  });

  it("are raced by their driver, or the car the others see if the build did not arrive or is gone", () => {
    const save = new SaveManager(memory());
    const id = save.saveBuild(newBuild("Mine"))!;
    expect(myNetCarId(info(netBuild(id, newBuild("Mine"))))).toBe(id);
    expect(myNetCarId(info())).toBe("grsport");
    save.scrapBuild(id);
    expect(myNetCarId(info(netBuild(id, newBuild("Mine"))))).toBe("grsport");
    expect(myNetCarId(info(netBuild("volpe", newBuild())))).toBe("grsport");
  });
});
