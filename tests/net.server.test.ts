/** The multiplayer server: rooms, the start handshake and the state relay, over real WebSockets. */
import { afterEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import { CAR_WEAPONS, GO_DELAY_MS, MAX_PLAYERS, MAX_ROOM_NAME, NET_WEAPONS, ROOM_NAMES, cleanBuild, cleanRoomName, cleanSnapshot, startServer, type Limits } from "../server/index";
import { WEAPONS } from "../src/game/WeaponDefs";
import { netBuild } from "../src/net/NetCar";
import { newBuild } from "../src/vehicles/CarBuild";
import { GLASSES } from "../src/vehicles/Glass";
import { RIMS } from "../src/vehicles/Rims";
import { GLOWS } from "../src/vehicles/Underglow";
import { randomBuilds } from "./builds";
import type { CarSnapshot, ClientMsg, PlayerJoin, ServerMsg } from "../server/protocol";

let stop: (() => Promise<void>) | null = null;
afterEach(async () => {
  await stop?.();
  stop = null;
});

async function server(limits: Partial<Limits> = {}): Promise<string> {
  const s = await startServer(0, limits);
  stop = s.close;
  return `ws://127.0.0.1:${(s.server.address() as AddressInfo).port}`;
}

/** A connection the server should turn away: resolves with the HTTP status it answered. */
function refused(url: string, origin?: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, origin ? { origin } : {});
    ws.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
    ws.on("open", () => reject(new Error("the server accepted it")));
    ws.on("error", () => undefined);
  });
}

/** A test client: sends messages and waits for the next one of a kind. */
async function client(url: string, origin?: string) {
  const ws = new WebSocket(url, origin ? { origin } : {});
  const inbox: ServerMsg[] = [];
  const waiters: { t: string; resolve: (m: ServerMsg) => void }[] = [];
  ws.on("message", (d) => {
    const m = JSON.parse(String(d)) as ServerMsg;
    const i = waiters.findIndex((w) => w.t === m.t);
    if (i >= 0) waiters.splice(i, 1)[0].resolve(m);
    else inbox.push(m);
  });
  const next = <T extends ServerMsg["t"]>(t: T): Promise<Extract<ServerMsg, { t: T }>> => {
    const i = inbox.findIndex((m) => m.t === t);
    if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0] as Extract<ServerMsg, { t: T }>);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no "${t}" message`)), 2000);
      waiters.push({ t, resolve: (m) => (clearTimeout(timer), resolve(m as Extract<ServerMsg, { t: T }>)) });
    });
  };
  const send = (m: ClientMsg) => ws.send(JSON.stringify(m));
  const welcome = await next("welcome");
  return { ws, id: welcome.id, send, next, inbox };
}

const player = (name: string): PlayerJoin => ({ name, carId: "volpe", paint: "#c0392b" });
const setup = { trackKey: "coastal_marina", laps: 2, timeOfDay: "noon", weather: "clear" } as const;
const snap = (t: number): CarSnapshot => ({ t, p: [1, 2, 3], q: [0, 0, 0, 1], v: [0, 0, 10], sp: 10, st: 0, rpm: 3000, g: 2, th: 1, br: 0, b: 0, pr: 5, lp: 0, bl: 0, ft: 0 });

describe("multiplayer server", () => {
  it("creates a room, lets a second player join by code, and relays car states to the others only", async () => {
    const url = await server();
    const a = await client(url);
    const b = await client(url);
    a.send({ t: "create", player: player("Ann") });
    const created = (await a.next("room")).room;
    expect(created.code).toMatch(/^[A-Z]{4}$/);
    expect(created.hostId).toBe(a.id);

    b.send({ t: "join", code: created.code.toLowerCase(), player: player("Ben") });
    const joined = (await b.next("room")).room;
    expect(joined.players.map((p) => p.name)).toEqual(["Ann", "Ben"]);
    expect((await a.next("room")).room.players).toHaveLength(2);

    b.send({ t: "state", s: snap(1.5) });
    const relayed = await a.next("state");
    expect(relayed.id).toBe(b.id);
    expect(relayed.s.t).toBe(1.5);
    await new Promise((r) => setTimeout(r, 50));
    expect(b.inbox.some((m) => m.t === "state")).toBe(false);
  });

  it("starts a race: grid for everyone, then the green light once all have loaded", async () => {
    const url = await server();
    const a = await client(url);
    const b = await client(url);
    a.send({ t: "create", player: player("Ann") });
    const { code } = (await a.next("room")).room;
    b.send({ t: "join", code, player: player("Ben") });
    await b.next("room");

    // Only the host picks and starts.
    b.send({ t: "setup", setup: { ...setup, laps: 9 } });
    a.send({ t: "setup", setup });
    expect((await b.next("room")).room.setup).toEqual(setup);

    b.send({ t: "ready", ready: true });
    await b.next("room");
    a.send({ t: "start" });
    const sa = await a.next("start");
    const sb = await b.next("start");
    expect(sa.setup).toEqual(setup);
    expect(sa.grid.map((p) => p.id).sort()).toEqual([a.id, b.id].sort());
    expect(sb.grid).toEqual(sa.grid);

    a.send({ t: "loaded" });
    await new Promise((r) => setTimeout(r, 50));
    expect(a.inbox.some((m) => m.t === "go")).toBe(false); // Ben is still loading
    const before = Date.now();
    b.send({ t: "loaded" });
    const go = await a.next("go");
    expect((await b.next("go")).at).toBe(go.at);
    expect(go.at - before).toBeGreaterThanOrEqual(GO_DELAY_MS - 50);
  });

  it("gives the room to the next player when the host leaves, and the green light when the last loader leaves", async () => {
    const url = await server();
    const a = await client(url);
    const b = await client(url);
    a.send({ t: "create", player: player("Ann") });
    const { code } = (await a.next("room")).room;
    a.send({ t: "setup", setup });
    await a.next("room");
    b.send({ t: "join", code, player: player("Ben") });
    await b.next("room");
    b.send({ t: "ready", ready: true });
    await b.next("room");
    a.send({ t: "start" });
    await b.next("start");
    await b.next("room"); // Ready undone for the next race
    b.send({ t: "loaded" });
    a.ws.close(); // the host leaves while loading
    const room = (await b.next("room")).room;
    expect(room.hostId).toBe(b.id);
    expect(room.players).toHaveLength(1);
    await b.next("go");
  });

  it("answers pings with its clock and refuses bad codes, full rooms and bad paint", async () => {
    const url = await server();
    const a = await client(url);
    a.send({ t: "ping", c: 42 });
    const pong = await a.next("pong");
    expect(pong.c).toBe(42);
    expect(Math.abs(pong.s - Date.now())).toBeLessThan(1000);

    a.send({ t: "join", code: "ZZZZ", player: player("Ann") });
    expect((await a.next("error")).message).toMatch(/No room/);
    a.send({ t: "create", player: { ...player("Ann"), paint: "red;background:url(x)" } });
    expect((await a.next("error")).message).toMatch(/Invalid/);

    a.send({ t: "create", player: player("Ann") });
    const { code } = (await a.next("room")).room;
    for (let i = 1; i < MAX_PLAYERS; i++) {
      const c = await client(url);
      c.send({ t: "join", code, player: player(`P${i}`) });
      await c.next("room");
    }
    const late = await client(url);
    late.send({ t: "join", code, player: player("Late") });
    expect((await late.next("error")).message).toMatch(/full/);
  });
});

describe("multiplayer server protection", () => {
  it("lets browsers in only from the game's own sites", async () => {
    const url = await server();
    expect(await refused(url, "https://evil.example")).toBe(403);
    expect(await refused(url, "https://roman-race.vercel.app.evil.example")).toBe(403);
    for (const ok of ["https://roman-race.vercel.app", "https://roman-race-git-main-ruslan-khousseins-projects.vercel.app", "http://localhost:5173", "http://192.168.1.20:5173"]) {
      const c = await client(url, ok);
      c.ws.close();
    }
  });

  it("caps connections per address", async () => {
    const url = await server({ maxPerIp: 2 });
    const a = await client(url);
    await client(url);
    expect(await refused(url)).toBe(429);
    a.ws.close();
    await new Promise((r) => setTimeout(r, 50));
    await client(url); // a place is free again
  });

  it("cuts off a connection that floods messages", async () => {
    const url = await server({ maxMessagesPerSecond: 20 });
    const a = await client(url);
    const closed = new Promise<number>((r) => a.ws.on("close", (code) => r(code)));
    for (let i = 0; i < 40; i++) a.send({ t: "ping", c: i });
    expect(await closed).toBe(1008);
  });

  it("stops an address from trying room codes one after another", async () => {
    const url = await server({ maxFailedJoinsPerMinute: 3 });
    const a = await client(url);
    for (let i = 0; i < 3; i++) {
      a.send({ t: "join", code: `ZZZ${"ABC"[i]}`, player: player("Ann") });
      expect((await a.next("error")).message).toMatch(/No room/);
    }
    a.send({ t: "join", code: "ZZZD", player: player("Ann") });
    expect((await a.next("error")).message).toMatch(/Too many wrong codes/);
  });

  it("caps the number of rooms", async () => {
    const url = await server({ maxRooms: 1 });
    const a = await client(url);
    const b = await client(url);
    a.send({ t: "create", player: player("Ann") });
    await a.next("room");
    b.send({ t: "create", player: player("Ben") });
    expect((await b.next("error")).message).toMatch(/full/);
  });

  it("passes on only well-formed car states, rebuilt with the known fields", async () => {
    const url = await server();
    const a = await client(url);
    const b = await client(url);
    a.send({ t: "create", player: player("Ann") });
    const { code } = (await a.next("room")).room;
    b.send({ t: "join", code, player: player("Ben") });
    await b.next("room");
    await a.next("room");
    const bad = [{ ...snap(1), p: [1, 2] }, { ...snap(1), t: "1" }, { ...snap(1), v: [0, Number.MAX_VALUE, 0] }, null, "x"];
    for (const s of bad) b.send({ t: "state", s } as unknown as ClientMsg);
    b.send({ t: "state", s: { ...snap(2), extra: "x".repeat(2000) } as CarSnapshot });
    const got = await a.next("state");
    expect(got.s.t).toBe(2); // the bad ones never arrived
    expect(Object.keys(got.s).sort()).toEqual(Object.keys(snap(2)).sort());
    expect(cleanSnapshot({ ...snap(1), q: [0, 0, 0, 1.5] })).toBeNull();
  });
});

describe("room codes picked by the host", () => {
  it("creates the room with the code typed, refuses a taken one, and others join it by that code", async () => {
    const url = await server();
    const a = await client(url);
    const b = await client(url);
    a.send({ t: "create", player: player("Ann"), code: "aaaa" });
    expect((await a.next("room")).room.code).toBe("AAAA");
    b.send({ t: "create", player: player("Ben"), code: "AAAA" });
    expect((await b.next("error")).message).toMatch(/AAAA is taken/);
    b.send({ t: "join", code: "AAAA", player: player("Ben") });
    expect((await b.next("room")).room.players.map((p) => p.name)).toEqual(["Ann", "Ben"]);
    b.send({ t: "create", player: player("Ben"), code: "AB1" });
    expect((await b.next("error")).message).toMatch(/4 letters/);
  });
});

describe("weapon shots", () => {
  it("passes a fire shot to everyone else in the room, at a player of the room only, once per 5 s", async () => {
    const url = await server();
    const a = await client(url);
    const b = await client(url);
    const c = await client(url);
    const out = await client(url);
    a.send({ t: "create", player: player("Ann") });
    const code = (await a.next("room")).room.code;
    b.send({ t: "join", code, player: player("Ben") });
    await b.next("room");
    c.send({ t: "join", code, player: player("Cat") });
    await c.next("room");

    a.send({ t: "shot", k: "fire", to: b.id });
    const atB = await b.next("shot");
    expect(atB).toEqual({ t: "shot", id: a.id, k: "fire", to: b.id });
    // The others see it fly too.
    expect((await c.next("shot")).to).toBe(b.id);

    // Too soon after the last one, at someone outside the room, at yourself, or another weapon: dropped.
    a.send({ t: "shot", k: "fire", to: c.id });
    b.send({ t: "shot", k: "fire", to: out.id });
    b.send({ t: "shot", k: "fire", to: b.id });
    b.send({ t: "shot", k: "ice", to: a.id } as unknown as ClientMsg);
    await new Promise((r) => setTimeout(r, 100));
    expect([a, b, c, out].some((x) => x.inbox.some((m) => m.t === "shot"))).toBe(false);

    // A first shot of another player goes through.
    c.send({ t: "shot", k: "fire", to: a.id });
    expect((await a.next("shot")).id).toBe(c.id);
  });
});

describe("cars and weapons in the lobby", () => {
  it("knows the game's weapons, and which car each car-only weapon belongs to", () => {
    expect([...NET_WEAPONS].sort()).toEqual(WEAPONS.map((w) => w.id).sort());
    expect(CAR_WEAPONS).toEqual(Object.fromEntries(WEAPONS.filter((w) => w.car).map((w) => [w.id, w.car])));
  });

  it("passes a new car and weapon to the room, and gives Fire for a weapon the car may not take", async () => {
    const url = await server();
    const a = await client(url);
    const b = await client(url);
    a.send({ t: "create", player: { ...player("Ann"), weapon: "snow" } });
    const code = (await a.next("room")).room.code;
    // The Snow Cannon is the gRSport's own: Ann's car gets Fire.
    b.send({ t: "join", code, player: player("Ben") });
    const room = (await b.next("room")).room;
    expect(room.players.map((p) => p.weapon)).toEqual(["fire", "fire"]);
    await a.next("room");

    a.send({ t: "player", player: { ...player("Ann"), carId: "grsport", weapon: "snow" } });
    const changed = (await b.next("room")).room.players[0];
    expect(changed).toMatchObject({ id: a.id, name: "Ann", carId: "grsport", weapon: "snow" });

    // The race grid has the new car.
    a.send({ t: "setup", setup });
    await b.next("room");
    b.send({ t: "ready", ready: true });
    await b.next("room");
    a.send({ t: "start" });
    expect((await b.next("start")).grid.find((p) => p.id === a.id)?.carId).toBe("grsport");
  });

  it("passes a built car on to the room and the grid, unchanged; its driver gets no car's own weapon", async () => {
    const url = await server();
    const a = await client(url);
    const b = await client(url);
    const [build] = randomBuilds(1).map((x) => netBuild("my_abc1", x));
    a.send({ t: "create", player: { ...player("Ann"), carId: "grsport", weapon: "ice", build } });
    const room = (await a.next("room")).room;
    expect(room.players[0]).toMatchObject({ carId: "grsport", build, weapon: "fire" });
    b.send({ t: "join", code: room.code, player: player("Ben") });
    expect((await b.next("room")).room.players[0].build).toEqual(build);
    expect((await a.next("room")).room.players[1]).not.toHaveProperty("build");
    a.send({ t: "setup", setup });
    await b.next("room");
    b.send({ t: "ready", ready: true });
    await b.next("room");
    a.send({ t: "start" });
    expect((await b.next("start")).grid.find((p) => p.id === a.id)?.build).toEqual(build);

    // Back to one of the game's cars.
    a.send({ t: "player", player: player("Ann") });
    await new Promise((r) => setTimeout(r, 100));
    const last = b.inbox.filter((m) => m.t === "room").pop() as Extract<ServerMsg, { t: "room" }>;
    expect(last.room.players[0]).not.toHaveProperty("build");
  });

  it("knows every part and colour as a code, and drops what is not a small list of codes", () => {
    for (const b of randomBuilds(300)) {
      b.look.glow = GLOWS[0].id;
      const sent = JSON.parse(JSON.stringify(netBuild("my_abc1", b)));
      expect(cleanBuild(sent)).toEqual(sent);
      expect(JSON.stringify(sent).length).toBeLessThan(2000); // well under what a message may be (8 KB)
    }
    for (const list of [GLOWS, GLASSES, RIMS]) for (const { id } of list) expect(id).toMatch(/^[\w#-]{1,32}$/);
    const good = netBuild("my_abc1", newBuild("Ok"));
    const many = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`k${i}`, "x"]));
    const bad: unknown[] = [
      null, "x", [], {}, { ...good, id: undefined }, { ...good, id: "<b>" }, { ...good, parts: null }, { ...good, parts: ["a"] }, { ...good, parts: many },
      { ...good, parts: { ...good.parts, body: "<img src=x>" } }, { ...good, parts: { ...good.parts, body: { deep: 1 } } }, { ...good, parts: { body: "x".repeat(500) } },
      { ...good, sizes: { length: "9" } }, { ...good, sizes: { length: 1e300 } }, { ...good, look: { paint: "url(x)" } }, { ...good, parts: JSON.parse('{"__proto__":"x"}') },
    ];
    for (const b of bad) expect(cleanBuild(b), JSON.stringify(b)).toBeUndefined();
    expect(cleanBuild({ ...good, name: "x".repeat(99), extra: "y".repeat(4000) })).toEqual({ ...good, name: "x".repeat(16) });
  });

  it("passes on only the player's own weapon; Dabcha goes to everyone", async () => {
    const url = await server();
    const a = await client(url);
    const b = await client(url);
    const c = await client(url);
    a.send({ t: "create", player: { ...player("Ann"), weapon: "dabcha" } });
    const code = (await a.next("room")).room.code;
    b.send({ t: "join", code, player: { ...player("Ben"), weapon: "human" } });
    await b.next("room");
    c.send({ t: "join", code, player: player("Cat") });
    await c.next("room");

    // Not their weapon, or Dabcha at one player: dropped.
    b.send({ t: "shot", k: "fire", to: a.id });
    a.send({ t: "shot", k: "dabcha", to: b.id });
    await new Promise((r) => setTimeout(r, 100));
    expect([a, b, c].some((x) => x.inbox.some((m) => m.t === "shot"))).toBe(false);

    a.send({ t: "shot", k: "dabcha", to: "*" });
    for (const x of [b, c]) expect(await x.next("shot")).toEqual({ t: "shot", id: a.id, k: "dabcha", to: "*" });
    b.send({ t: "shot", k: "human", to: c.id });
    expect(await c.next("shot")).toEqual({ t: "shot", id: b.id, k: "human", to: c.id });
  });
});

describe("room list, passwords and car rules", () => {
  it("lists the rooms for everyone, with their host, players, password lock and cars", async () => {
    const url = await server();
    const a = await client(url);
    const b = await client(url);
    const look = await client(url);
    a.send({ t: "create", player: player("Ann"), code: "OPEN" });
    await a.next("room");
    b.send({ t: "create", player: player("Ben"), code: "LOCK", cars: "all", password: "secret" });
    const locked = (await b.next("room")).room;
    expect(locked).toMatchObject({ code: "LOCK", cars: "all", locked: true });
    look.send({ t: "list" });
    const list = (await look.next("rooms")).rooms;
    expect(list).toEqual([
      { code: "LOCK", name: expect.any(String), host: "Ben", players: 1, max: MAX_PLAYERS, cars: "all", weapons: true, locked: true },
      { code: "OPEN", name: expect.any(String), host: "Ann", players: 1, max: MAX_PLAYERS, cars: "owned", weapons: true, locked: false },
    ]);
    // The password itself never leaves the server.
    expect(JSON.stringify(list) + JSON.stringify(locked)).not.toContain("secret");
  });

  it("lets a player into a locked room only with its password, and counts wrong ones like wrong codes", async () => {
    const url = await server({ maxFailedJoinsPerMinute: 3 });
    const a = await client(url);
    const b = await client(url);
    a.send({ t: "create", player: player("Ann"), code: "LOCK", password: "pass 1" });
    await a.next("room");

    b.send({ t: "join", code: "LOCK", player: player("Ben") });
    expect((await b.next("error")).message).toMatch(/has a password/);
    b.send({ t: "join", code: "LOCK", player: player("Ben"), password: "pass 2" });
    expect((await b.next("error")).message).toBe("Wrong password");
    b.send({ t: "join", code: "LOCK", player: player("Ben"), password: " pass 1 " });
    expect((await b.next("room")).room.players.map((p) => p.name)).toEqual(["Ann", "Ben"]);

    // Three wrong tries this minute: no more tries, even with the right password.
    const c = await client(url);
    for (let i = 0; i < 2; i++) {
      c.send({ t: "join", code: "LOCK", player: player("Cat"), password: `guess${i}` });
      await c.next("error");
    }
    c.send({ t: "join", code: "LOCK", player: player("Cat"), password: "pass 1" });
    expect((await c.next("error")).message).toMatch(/Too many/);
  });
});

describe("Dabcha's dancers", () => {
  it("passes on the players the thrower picked, keeping only other players of the room", async () => {
    const url = await server();
    const a = await client(url);
    const b = await client(url);
    const c = await client(url);
    const out = await client(url);
    a.send({ t: "create", player: { ...player("Ann"), weapon: "dabcha" } });
    const code = (await a.next("room")).room.code;
    for (const [x, n] of [[b, "Ben"], [c, "Cat"]] as const) {
      x.send({ t: "join", code, player: player(n) });
      await x.next("room");
    }
    // Only outsiders and the thrower: nobody left to dance, dropped.
    a.send({ t: "shot", k: "dabcha", to: "*", targets: [out.id, a.id] });
    await new Promise((r) => setTimeout(r, 100));
    expect([b, c].some((x) => x.inbox.some((m) => m.t === "shot"))).toBe(false);

    a.send({ t: "shot", k: "dabcha", to: "*", targets: [b.id, out.id, b.id] });
    for (const x of [b, c]) expect(await x.next("shot")).toEqual({ t: "shot", id: a.id, k: "dabcha", to: "*", targets: [b.id] });
  });
});

describe("rooms without weapons", () => {
  it("lists the room as weaponless and passes on no shots in it", async () => {
    const url = await server();
    const a = await client(url);
    const b = await client(url);
    a.send({ t: "create", player: player("Ann"), weapons: false });
    const room = (await a.next("room")).room;
    expect(room.weapons).toBe(false);
    b.send({ t: "join", code: room.code, player: player("Ben") });
    await b.next("room");
    b.send({ t: "list" });
    expect((await b.next("rooms")).rooms[0]).toMatchObject({ code: room.code, weapons: false });
    b.send({ t: "shot", k: "fire", to: a.id });
    await new Promise((r) => setTimeout(r, 100));
    expect(a.inbox.some((m) => m.t === "shot")).toBe(false);
  });
});

describe("room names", () => {
  it("keeps the host's name, up to 15 characters on one line", () => {
    expect(cleanRoomName("  Friday   race ")).toBe("Friday race");
    expect(cleanRoomName("A very long room name indeed")).toHaveLength(MAX_ROOM_NAME);
    expect(cleanRoomName("Ro\u0000ma\n\u202eX")).toBe("Roma X");
    expect(cleanRoomName("🏎️🏎️🏎️🏎️🏎️🏎️🏎️🏎️🏎️🏎️")).not.toMatch(/\uD83C$/);
    expect(cleanRoomName(42)).toBe("");
    expect(ROOM_NAMES.every((n) => n.length <= MAX_ROOM_NAME)).toBe(true);
  });

  it("names the room as the host typed it, or picks a free Roman name when none is given", async () => {
    const url = await server();
    const a = await client(url);
    const b = await client(url);
    const c = await client(url);
    a.send({ t: "create", player: player("Ann"), name: "Ann's room" });
    expect((await a.next("room")).room.name).toBe("Ann's room");
    b.send({ t: "create", player: player("Ben") });
    const picked = (await b.next("room")).room.name;
    expect(ROOM_NAMES).toContain(picked);
    c.send({ t: "create", player: player("Cid"), name: "   " });
    const other = (await c.next("room")).room.name;
    expect(ROOM_NAMES).toContain(other);
    expect(other).not.toBe(picked);
    c.send({ t: "list" });
    const list = (await c.next("rooms")).rooms;
    expect(list.map((r) => r.name).sort()).toEqual(["Ann's room", picked, other].sort());
  });
});

describe("ready before the start", () => {
  it("starts only once every guest pressed Ready; a new race or the start undoes it", async () => {
    const url = await server();
    const a = await client(url);
    const b = await client(url);
    const c = await client(url);
    a.send({ t: "create", player: player("Ann") });
    const { code } = (await a.next("room")).room;
    a.send({ t: "setup", setup });
    await a.next("room");
    b.send({ t: "join", code, player: player("Ben") });
    await b.next("room");
    c.send({ t: "join", code, player: player("Cid") });
    const joined = (await c.next("room")).room;
    expect(joined.players.map((p) => p.ready)).toEqual([false, false, false]);

    // Nobody ready: no start, and the host is told who it waits for.
    a.send({ t: "start" });
    expect((await a.next("error")).message).toBe("Waiting for Ben, Cid to be ready");
    b.send({ t: "ready", ready: true });
    expect((await c.next("room")).room.players.find((p) => p.id === b.id)?.ready).toBe(true);
    a.send({ t: "start" });
    expect((await a.next("error")).message).toBe("Waiting for Cid to be ready");

    // A different race undoes Ready.
    a.send({ t: "setup", setup: { ...setup, laps: 5 } });
    let room = (await b.next("room")).room;
    while (room.setup?.laps !== 5) room = (await b.next("room")).room;
    expect(room.players.every((p) => !p.ready)).toBe(true);

    // A new car keeps it.
    b.send({ t: "ready", ready: true });
    c.send({ t: "ready", ready: true });
    for (;;) {
      room = (await a.next("room")).room;
      if (room.players.filter((p) => p.ready).length === 2) break;
    }
    b.send({ t: "player", player: { ...player("Ben"), carId: "grsport" } });
    for (;;) {
      room = (await a.next("room")).room;
      if (room.players.find((p) => p.id === b.id)?.carId === "grsport") break;
    }
    expect(room.players.find((p) => p.id === b.id)?.ready).toBe(true);

    // Everyone ready: it starts, and Ready is undone for the race after.
    a.send({ t: "start" });
    await c.next("start");
    for (;;) {
      room = (await c.next("room")).room;
      if (room.players.every((p) => !p.ready)) break;
    }
    expect(a.inbox.some((m) => m.t === "error")).toBe(false);
  });

  it("lets the host race alone without anyone pressing Ready", async () => {
    const url = await server();
    const a = await client(url);
    a.send({ t: "create", player: player("Ann") });
    await a.next("room");
    a.send({ t: "setup", setup });
    await a.next("room");
    a.send({ t: "start" });
    expect((await a.next("start")).grid).toHaveLength(1);
  });
});
