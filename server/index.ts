// Roman Race multiplayer server: rooms with a join code, and a relay of each
// player's car state to the others. No physics runs here: every player
// simulates their own car and shows the others from what they send.
//
// Run: node server/index.ts   (Node 22.18+ runs TypeScript directly)
// PORT sets the port (default 8080).

import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import type { ClientMsg, PlayerInfo, PlayerJoin, RaceSetup, RoomInfo, ServerMsg } from "./protocol.ts";

export const MAX_PLAYERS = 8;
/** The green light comes this long after everyone has loaded (holds the 3.6 s countdown plus latency) */
export const GO_DELAY_MS = 4500;
/** Players still loading after this long are left behind */
const LOAD_TIMEOUT_MS = 45_000;
const HEARTBEAT_MS = 15_000;
/** Room codes: no I, L or O (they look like 1 and 0) */
const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ";

interface Client {
  ws: WebSocket;
  id: string;
  player: PlayerInfo | null;
  room: Room | null;
  alive: boolean;
}

interface Room {
  code: string;
  hostId: string;
  clients: Client[];
  setup: RaceSetup | null;
  /** Players of the starting race still building the track (null: not starting) */
  loading: Set<string> | null;
  loadTimer: ReturnType<typeof setTimeout> | null;
}

const TIMES = new Set(["morning", "noon", "sunset", "night"]);
const WEATHERS = new Set(["clear", "cloudy", "rain", "fog", "snow"]);

const str = (v: unknown, max: number): string | undefined => (typeof v === "string" ? v.slice(0, max) : undefined);

function cleanPlayer(id: string, p: unknown): PlayerInfo | null {
  if (!p || typeof p !== "object") return null;
  const o = p as Record<string, unknown>;
  const carId = str(o.carId, 40);
  const paint = str(o.paint, 32);
  if (!carId || !paint || !/^#[0-9a-f]{3,8}$/i.test(paint)) return null;
  return {
    id,
    name: str(o.name, 16)?.trim() || "Racer",
    carId,
    paint,
    glass: str(o.glass, 32),
    underglow: o.underglow === null ? null : str(o.underglow, 32),
    rim: str(o.rim, 32),
  };
}

function cleanSetup(s: unknown): RaceSetup | null {
  if (!s || typeof s !== "object") return null;
  const o = s as Record<string, unknown>;
  const trackKey = str(o.trackKey, 60);
  const laps = Math.round(Number(o.laps));
  if (!trackKey || !Number.isFinite(laps) || !TIMES.has(o.timeOfDay as string) || !WEATHERS.has(o.weather as string)) return null;
  return { trackKey, laps: Math.max(1, Math.min(20, laps)), timeOfDay: o.timeOfDay as RaceSetup["timeOfDay"], weather: o.weather as RaceSetup["weather"] };
}

export function startServer(port: number): Promise<{ server: Server; close: () => Promise<void> }> {
  const rooms = new Map<string, Room>();
  const clients = new Map<WebSocket, Client>();

  const http = createServer((_req, res) => {
    // Health check (Railway) and a sign of life in a browser.
    res.writeHead(200, { "content-type": "text/plain" });
    res.end(`Roman Race multiplayer server: ${rooms.size} room(s)\n`);
  });
  const wss = new WebSocketServer({ server: http, maxPayload: 8 * 1024 });

  const send = (c: Client, msg: ServerMsg) => {
    if (c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(msg));
  };
  const roomInfo = (r: Room): RoomInfo => ({ code: r.code, hostId: r.hostId, players: r.clients.map((c) => c.player!), setup: r.setup });
  const broadcastRoom = (r: Room) => {
    const msg: ServerMsg = { t: "room", room: roomInfo(r) };
    for (const c of r.clients) send(c, msg);
  };

  const newCode = (): string => {
    for (;;) {
      let code = "";
      for (let i = 0; i < 4; i++) code += CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)];
      if (!rooms.has(code)) return code;
    }
  };

  /** Everyone still in the room has built the track (or the wait is over): set the green light. */
  const go = (r: Room) => {
    if (r.loadTimer) clearTimeout(r.loadTimer);
    r.loadTimer = null;
    r.loading = null;
    const msg: ServerMsg = { t: "go", at: Date.now() + GO_DELAY_MS };
    for (const c of r.clients) send(c, msg);
  };

  const leave = (c: Client) => {
    const r = c.room;
    if (!r) return;
    c.room = null;
    r.clients = r.clients.filter((x) => x !== c);
    if (!r.clients.length) {
      if (r.loadTimer) clearTimeout(r.loadTimer);
      rooms.delete(r.code);
      return;
    }
    if (r.hostId === c.id) r.hostId = r.clients[0].id;
    if (r.loading) {
      r.loading.delete(c.id);
      if (!r.loading.size) go(r);
    }
    broadcastRoom(r);
  };

  const join = (c: Client, r: Room, p: PlayerJoin) => {
    if (c.room) leave(c);
    if (r.clients.length >= MAX_PLAYERS) return send(c, { t: "error", message: `Room ${r.code} is full (${MAX_PLAYERS} players)` });
    const player = cleanPlayer(c.id, p);
    if (!player) return send(c, { t: "error", message: "Invalid player details" });
    c.player = player;
    c.room = r;
    r.clients.push(c);
    broadcastRoom(r);
  };

  const handle = (c: Client, msg: ClientMsg) => {
    const r = c.room;
    switch (msg.t) {
      case "ping":
        if (typeof msg.c === "number") send(c, { t: "pong", c: msg.c, s: Date.now() });
        return;
      case "create": {
        const room: Room = { code: newCode(), hostId: c.id, clients: [], setup: null, loading: null, loadTimer: null };
        rooms.set(room.code, room);
        join(c, room, msg.player);
        if (!c.room) rooms.delete(room.code);
        return;
      }
      case "join": {
        const room = rooms.get(String(msg.code ?? "").toUpperCase().trim());
        if (!room) return send(c, { t: "error", message: `No room with code ${String(msg.code ?? "").toUpperCase()}` });
        join(c, room, msg.player);
        return;
      }
      case "leave":
        leave(c);
        return;
      case "setup": {
        if (!r || r.hostId !== c.id) return;
        const setup = cleanSetup(msg.setup);
        if (!setup) return;
        r.setup = setup;
        broadcastRoom(r);
        return;
      }
      case "start": {
        if (!r || r.hostId !== c.id) return;
        if (!r.setup) return send(c, { t: "error", message: "Pick a track first" });
        // A random grid every race.
        const grid = r.clients.map((x) => x.player!).sort(() => Math.random() - 0.5);
        if (r.loadTimer) clearTimeout(r.loadTimer);
        r.loading = new Set(r.clients.map((x) => x.id));
        r.loadTimer = setTimeout(() => go(r), LOAD_TIMEOUT_MS);
        const out: ServerMsg = { t: "start", setup: r.setup, grid };
        for (const x of r.clients) send(x, out);
        return;
      }
      case "loaded":
        if (!r?.loading) return;
        r.loading.delete(c.id);
        if (!r.loading.size) go(r);
        return;
      case "state": {
        if (!r || !msg.s || typeof msg.s !== "object") return;
        const out = JSON.stringify({ t: "state", id: c.id, s: msg.s } satisfies ServerMsg);
        for (const x of r.clients) if (x !== c && x.ws.readyState === x.ws.OPEN) x.ws.send(out);
        return;
      }
    }
  };

  wss.on("connection", (ws) => {
    const c: Client = { ws, id: randomUUID().slice(0, 8), player: null, room: null, alive: true };
    clients.set(ws, c);
    ws.on("pong", () => (c.alive = true));
    ws.on("message", (data) => {
      let msg: ClientMsg;
      try {
        msg = JSON.parse(String(data));
      } catch {
        return;
      }
      if (msg && typeof msg === "object" && typeof msg.t === "string") handle(c, msg);
    });
    ws.on("close", () => {
      clients.delete(ws);
      leave(c);
    });
    ws.on("error", () => ws.terminate());
    send(c, { t: "welcome", id: c.id });
  });

  // Drop connections that stopped answering (a phone that went to sleep).
  const heartbeat = setInterval(() => {
    for (const c of clients.values()) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      c.ws.ping();
    }
  }, HEARTBEAT_MS);

  return new Promise((resolve) => {
    http.listen(port, () =>
      resolve({
        server: http,
        close: () =>
          new Promise<void>((done) => {
            clearInterval(heartbeat);
            for (const r of rooms.values()) if (r.loadTimer) clearTimeout(r.loadTimer);
            for (const ws of wss.clients) ws.terminate();
            wss.close();
            http.close(() => done());
          }),
      }),
    );
  });
}

// Started directly (not imported by a test)?
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 8080;
  void startServer(port).then(() => console.log(`Roman Race multiplayer server on port ${port}`));
}
