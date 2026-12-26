/**
 * Accounts from the game's side: merging two copies of progress, and whole
 * flows (register, a second device, both playing, logout) against the real
 * server over HTTP.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import { startServer } from "../server/index";
import { memoryStore, type AccountStore } from "../server/accounts";
import { GUEST_KEY, Account, type LoginChoice } from "../src/net/Account";
import { SaveManager, newSave, type KeyValueStore, type SaveData } from "../src/save/SaveManager";
import { hasProgress, mergeSaves, syncedPart } from "../src/save/SaveSync";

class MemoryStore implements KeyValueStore {
  map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
}

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function server(store: AccountStore = memoryStore()) {
  const s = await startServer(0, {}, { store });
  cleanups.push(s.close);
  return `http://127.0.0.1:${(s.server.address() as AddressInfo).port}`;
}

/** A browser with the game: its own storage, save and account. */
function device(base: string, store = new MemoryStore()) {
  const save = new SaveManager(store);
  const account = new Account(store, save, false, () => base, (...a) => fetch(...a));
  cleanups.push(() => account.dispose());
  let replaced = 0;
  account.onReplaced = () => replaced++;
  return { store, save, account, replaced: () => replaced };
}

const never = async (): Promise<LoginChoice> => {
  throw new Error("should not ask");
};

/** Plays a race: credits, xp, a record, maybe a new car. */
function play(d: { save: SaveManager }, o: { xp: number; credits?: number; car?: string; track?: string; lap?: number }) {
  d.save.data.profile.races++;
  d.save.addRewards(o.credits ?? 0, o.xp);
  if (o.car && !d.save.data.garage.owned.includes(o.car)) d.save.data.garage.owned.push(o.car);
  if (o.track) d.save.recordRace(o.track, "gladius", o.lap ?? 60, (o.lap ?? 60) * 3);
  d.save.save();
}

describe("merging two copies of progress", () => {
  const base = (): SaveData => newSave(false);

  it("keeps everything unlocked on either side and the best results", () => {
    const a = base();
    const b = base();
    a.profile.xp = 900;
    a.profile.level = 2;
    a.profile.credits = 100;
    b.profile.xp = 400;
    b.profile.credits = 9999;
    a.garage.owned.push("volpe");
    b.garage.owned.push("aquila");
    b.garage.upgrades.gladius = { engine: 2 };
    a.garage.upgrades.gladius = { engine: 1, tires: 3 };
    b.garage.colors.gladius = ["#ff0000"];
    a.garage.colors.gladius = ["#00ff00"];
    a.records.coastal = { bestLap: 70, bestRace: 220, carId: "gladius", date: "a" };
    b.records.coastal = { bestLap: 65, bestRace: 230, carId: "aquila", date: "b" };
    b.records.hills = { bestLap: 80, bestRace: 250, carId: "aquila", date: "b" };
    b.progress.championshipsWon = ["cup1"];
    a.settings.quality = "low";
    b.settings.quality = "ultra";
    b.settings.playerName = "Remote";
    a.settings.playerName = "Here";

    const m = mergeSaves(a, b);
    expect(m.garage.owned).toEqual(expect.arrayContaining(["volpe", "aquila", "gladius"]));
    expect(m.garage.upgrades.gladius).toEqual({ engine: 2, tires: 3 });
    expect(m.garage.colors.gladius.sort()).toEqual(["#00ff00", "#ff0000"]);
    expect(m.records.coastal).toEqual({ bestLap: 65, bestRace: 220, carId: "aquila", date: "b" });
    expect(m.records.hills.bestLap).toBe(80);
    expect(m.progress.championshipsWon).toEqual(["cup1"]);
    expect(m.profile.level).toBe(2);
    // Credits (spent and earned) come from the copy with more xp.
    expect(m.profile.credits).toBe(100);
    // This device's settings, the leader's name.
    expect(m.settings.quality).toBe("low");
    expect(m.settings.playerName).toBe("Here");
  });

  it("knows a fresh save from one that has been played", () => {
    const s = base();
    expect(hasProgress(s)).toBe(false);
    s.profile.races = 1;
    expect(hasProgress(s)).toBe(true);
  });

  it("sends no device settings to the server", () => {
    const s = syncedPart(base()) as unknown as { settings: Record<string, unknown> };
    expect(Object.keys(s.settings).sort()).toEqual(["playerName", "weapon"]);
  });
});

describe("accounts in the game", () => {
  it("registers with the guest progress, and a second device logs in to the same progress", async () => {
    const url = await server();
    const phone = device(url);
    play(phone, { xp: 600, credits: 2000, car: "volpe" });
    await phone.account.register("Roman", "1234");
    expect(phone.account.status).toBe("synced");
    expect(phone.save.data.settings.playerName).toBe("Roman");

    const pc = device(url);
    pc.save.data.settings.quality = "ultra";
    await pc.account.login("roman", "1234", never);
    expect(pc.account.username).toBe("Roman");
    expect(pc.save.data.profile.xp).toBe(600);
    expect(pc.save.data.garage.owned).toContain("volpe");
    expect(pc.save.data.settings.quality).toBe("ultra");
  });

  it("merges progress when two devices both played", async () => {
    const url = await server();
    const a = device(url);
    await a.account.register("Roman", "1234");
    const b = device(url);
    await b.account.login("Roman", "1234", never);

    play(a, { xp: 300, car: "volpe", track: "coastal", lap: 70 });
    await a.account.sync();
    play(b, { xp: 500, car: "aquila", track: "coastal", lap: 66 });
    expect(b.account.status).toBe("pending");
    await b.account.sync();
    await a.account.sync();
    for (const d of [a, b]) {
      expect(d.save.data.garage.owned).toEqual(expect.arrayContaining(["volpe", "aquila"]));
      expect(d.save.data.records.coastal.bestLap).toBe(66);
      expect(d.account.status).toBe("synced");
    }
  });

  it("keeps the guest progress aside when the account's is chosen, and brings it back at logout", async () => {
    const url = await server();
    const a = device(url);
    play(a, { xp: 2000, car: "volpe" });
    await a.account.register("Roman", "1234");

    const shared = device(url);
    play(shared, { xp: 50, car: "aquila" });
    let asked = 0;
    await shared.account.login("Roman", "1234", async () => (asked++, "account"));
    expect(asked).toBe(1);
    expect(shared.save.data.garage.owned).toContain("volpe");
    expect(shared.save.data.garage.owned).not.toContain("aquila");
    expect(shared.store.getItem(GUEST_KEY)).not.toBeNull();

    await shared.account.logout();
    expect(shared.account.username).toBeNull();
    expect(shared.save.data.profile.xp).toBe(50);
    expect(shared.save.data.garage.owned).toContain("aquila");
    expect(shared.save.data.garage.owned).not.toContain("volpe");
  });

  it("adds the guest progress to the account when asked, and starts a fresh guest at logout", async () => {
    const url = await server();
    const a = device(url);
    play(a, { xp: 2000, car: "volpe" });
    await a.account.register("Roman", "1234");

    const b = device(url);
    play(b, { xp: 50, car: "aquila" });
    await b.account.login("Roman", "1234", async () => "merge");
    expect(b.save.data.garage.owned).toEqual(expect.arrayContaining(["volpe", "aquila"]));
    await b.account.sync();
    await a.account.sync();
    expect(a.save.data.garage.owned).toContain("aquila");

    await b.account.logout();
    expect(hasProgress(b.save.data)).toBe(false);
  });

  it("keeps progress made while the server was away, and sends it later", async () => {
    const url = await server();
    const a = device(url);
    await a.account.register("Roman", "1234");
    const offline = device("http://127.0.0.1:9", a.store);
    a.account.dispose();
    play(offline, { xp: 700, car: "volpe" });
    await offline.account.sync();
    expect(offline.account.status).toBe("offline");
    offline.account.dispose();

    // Back online (same browser storage).
    const back = device(url, a.store);
    expect(back.account.status).toBe("pending");
    await back.account.sync();
    expect(back.account.status).toBe("synced");
    const other = device(url);
    await other.account.login("Roman", "1234", never);
    expect(other.save.data.garage.owned).toContain("volpe");
  });

  it("asks to log in again when the session is gone, without losing what was played", async () => {
    const store = memoryStore();
    const url = await server(store);
    const a = device(url);
    await a.account.register("Roman", "1234");
    // The session is forgotten (as after 180 days unused).
    const token = JSON.parse(a.store.getItem("romanRace.account")!).token as string;
    await store.deleteSession((await import("node:crypto")).createHash("sha256").update(token).digest("base64url"));
    play(a, { xp: 400, car: "volpe" });
    await a.account.sync();
    expect(a.account.status).toBe("expired");
    await expect(a.account.login("Someone", "1234", never)).rejects.toThrow(/Log out of Roman first/);
    await a.account.login("Roman", "1234", never);
    await a.account.sync();
    expect(a.account.status).toBe("synced");
    const b = device(url);
    await b.account.login("Roman", "1234", never);
    expect(b.save.data.garage.owned).toContain("volpe");
  });

  it("does not swap the progress during a race, and does it after", async () => {
    const url = await server();
    const a = device(url);
    await a.account.register("Roman", "1234");
    const b = device(url);
    await b.account.login("Roman", "1234", never);
    play(a, { xp: 300, car: "volpe" });
    await a.account.sync();

    let racing = true;
    b.account.canReplace = () => !racing;
    const before = b.replaced();
    await b.account.sync();
    expect(b.replaced()).toBe(before);
    racing = false;
    await b.account.sync();
    expect(b.save.data.garage.owned).toContain("volpe");
  });

  it("refuses a taken username and a short password", async () => {
    const url = await server();
    await device(url).account.register("Roman", "1234");
    await expect(device(url).account.register("ROMAN", "5678")).rejects.toThrow(/taken/);
    await expect(device(url).account.register("Ruslan", "123")).rejects.toThrow(/at least 4/);
    await expect(device(url).account.login("Roman", "0000", never)).rejects.toThrow(/Wrong username or password/);
  });
});
