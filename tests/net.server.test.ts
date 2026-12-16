/** The multiplayer server: rooms, the start handshake and the state relay, over real WebSockets. */
import { afterEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import { GO_DELAY_MS, MAX_PLAYERS, startServer } from "../server/index";
import type { CarSnapshot, ClientMsg, PlayerJoin, ServerMsg } from "../server/protocol";

let stop: (() => Promise<void>) | null = null;
afterEach(async () => {
  await stop?.();
  stop = null;
});

async function server(): Promise<string> {
  const s = await startServer(0);
  stop = s.close;
  return `ws://127.0.0.1:${(s.server.address() as AddressInfo).port}`;
}

/** A test client: sends messages and waits for the next one of a kind. */
async function client(url: string) {
  const ws = new WebSocket(url);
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
    a.send({ t: "start" });
    await b.next("start");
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
