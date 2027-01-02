// Roman Race multiplayer server: rooms with a join code, and a relay of each
// player's car state to the others. No physics runs here: every player
// simulates their own car and shows the others from what they send.
// It also keeps player accounts and their progress (accounts.ts, under /api/).
//
// Run: node server/index.ts   (Node 22.18+ runs TypeScript directly)
// PORT sets the port (default 8080). ALLOWED_ORIGINS (comma-separated) adds
// web addresses the game may be served from, besides DEFAULT_ORIGINS.
// DATABASE_URL (Postgres) keeps the accounts; without it they live in memory.
//
// The address of this server is public (every player's browser connects to
// it), so it protects itself: only the game's own sites may connect from a
// browser, connections, rooms and messages are capped, room codes cannot be
// guessed in bulk, and car states are checked before they are passed on.

import { createServer, type IncomingMessage, type Server } from "node:http";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import type { CarRule, CarSnapshot, ClientMsg, NetBuild, NetWeapon, PlayerInfo, PlayerJoin, RaceSetup, RoomInfo, RoomSummary, ServerMsg } from "./protocol.ts";
import { accountApi, memoryStore, postgresStore, type AccountLimits, type AccountStore } from "./accounts.ts";

/** Web pages allowed to connect (a browser always says where it comes from; other programs can say anything) */
export const DEFAULT_ORIGINS: (string | RegExp)[] = [
  "https://roman-race.vercel.app",
  // Vercel preview deployments of the game
  /^https:\/\/roman-race-[a-z0-9-]+-ruslan-khousseins-projects\.vercel\.app$/,
  // Development: this computer, and phones on the home network (npm run dev:lan)
  /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/,
  /^http:\/\/(10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2})(:\d+)?$/,
];

export interface Limits {
  origins: (string | RegExp)[];
  maxConnections: number;
  /** Connections from one address (a family or a LAN party shares one) */
  maxPerIp: number;
  maxRooms: number;
  /** Messages a second one connection may send before it is cut off (a racing player sends about 21) */
  maxMessagesPerSecond: number;
  /** Wrong room codes one address may try a minute */
  maxFailedJoinsPerMinute: number;
}

export const DEFAULT_LIMITS: Limits = {
  origins: DEFAULT_ORIGINS,
  maxConnections: 400,
  maxPerIp: 12,
  maxRooms: 150,
  maxMessagesPerSecond: 80,
  maxFailedJoinsPerMinute: 8,
};

/**
 * The player's address. Behind Railway's proxy the connection comes from the
 * proxy: the player's address is the last one the proxy added to
 * X-Forwarded-For (earlier entries could be made up by the client).
 */
function clientIp(req: IncomingMessage): string {
  const real = req.headers["x-real-ip"];
  if (typeof real === "string" && real) return real.trim();
  const fwd = req.headers["x-forwarded-for"];
  const list = (Array.isArray(fwd) ? fwd.join(",") : fwd ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return list[list.length - 1] ?? req.socket.remoteAddress ?? "?";
}

/** Logs (not during tests). */
const log = (line: string) => {
  if (!process.env.VITEST) console.log(line);
};

/** An address with its end hidden, for the log: 85.12.x.x */
const maskIp = (ip: string) => (ip.includes(".") ? ip.split(".").slice(0, 2).join(".") + ".x.x" : ip.split(":").slice(0, 3).join(":") + ":…");

const num = (v: unknown, max = 1e6): number | null => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= max ? v : null);
const vec = (v: unknown, n: number, max: number): number[] | null => {
  if (!Array.isArray(v) || v.length !== n) return null;
  const out = v.map((x) => num(x, max));
  return out.every((x) => x !== null) ? (out as number[]) : null;
};

/** A car state with exactly the expected fields, all finite numbers in range; null if it is not one. */
export function cleanSnapshot(s: unknown): CarSnapshot | null {
  if (!s || typeof s !== "object") return null;
  const o = s as Record<string, unknown>;
  const p = vec(o.p, 3, 1e5);
  const q = vec(o.q, 4, 1.01);
  const v = vec(o.v, 3, 500);
  const f = { t: num(o.t, 1e5), sp: num(o.sp, 500), st: num(o.st, 2), rpm: num(o.rpm, 30000), g: num(o.g, 20), th: num(o.th, 1), br: num(o.br, 1), pr: num(o.pr, 1e7), lp: num(o.lp, 1000), bl: num(o.bl, 1e5), ft: num(o.ft, 1e5) };
  if (!p || !q || !v || Object.values(f).some((x) => x === null)) return null;
  const n = f as Record<keyof typeof f, number>;
  return { t: n.t, p: p as CarSnapshot["p"], q: q as CarSnapshot["q"], v: v as CarSnapshot["v"], sp: n.sp, st: n.st, rpm: n.rpm, g: n.g, th: n.th, br: n.br, b: o.b ? 1 : 0, ...(o.fl ? { fl: 1 as const } : {}), pr: n.pr, lp: n.lp, bl: n.bl, ft: n.ft };
}

export const MAX_PLAYERS = 8;
/** The green light comes this long after everyone has loaded (holds the 3.6 s countdown plus latency) */
export const GO_DELAY_MS = 4500;
/** The least time between two weapon shots of one player (ms): the game charges the weapon in 10 s */
export const SHOT_INTERVAL_MS = 5000;
/** The least time between two room lists sent to one client (ms), the most rooms listed, the longest password */
export const LIST_INTERVAL_MS = 1000;
const MAX_LISTED_ROOMS = 60;
const MAX_PASSWORD = 32;

const now = () => Date.now();
/** Compares passwords in constant time (a wrong guess tells nothing about the right one) */
const samePassword = (want: string, got: unknown): boolean => {
  if (typeof got !== "string") return false;
  const a = Buffer.from(want);
  const b = Buffer.from(got.trim().slice(0, MAX_PASSWORD));
  return a.length === b.length && timingSafeEqual(a, b);
};

/** The least time between two car or weapon changes of one player (ms): each one goes to the whole room */
export const CHANGE_INTERVAL_MS = 250;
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
  ip: string;
  /** Messages in the current second, and when that second started */
  msgCount: number;
  msgWindow: number;
  /** When this client last threw a weapon / changed car / asked for the room list (ms) */
  lastShot: number;
  lastChange: number;
  lastList: number;
}

interface Room {
  code: string;
  name: string;
  hostId: string;
  clients: Client[];
  setup: RaceSetup | null;
  cars: CarRule;
  weapons: boolean;
  /** Empty: an open room */
  password: string;
  /** Players of the starting race still building the track (null: not starting) */
  loading: Set<string> | null;
  loadTimer: ReturnType<typeof setTimeout> | null;
}

const TIMES = new Set(["morning", "noon", "sunset", "night"]);
const WEATHERS = new Set(["clear", "cloudy", "rain", "fog", "snow"]);

/** Places for parts, sizes or colours a built car may have (the game has about half) */
const MAX_BUILD_KEYS = 60;

/** The weapons (the game's WEAPONS), and those only one car may take */
export const NET_WEAPONS: readonly NetWeapon[] = ["fire", "wind", "food", "ice", "electro", "dabcha", "snow", "human", "backwards", "tornado", "rocket", "icecream", "sleep"];
export const CAR_WEAPONS: Partial<Record<NetWeapon, string>> = { ice: "grsport", snow: "grsport", rocket: "tank", icecream: "icecream", sleep: "airtiger" };
/** Weapons that hit every other player at once */
const HITS_ALL = new Set<NetWeapon>(["dabcha"]);
/** The weapon a player races with: theirs if their car may take it, else Fire (as in the game) */
const weaponOf = (w: unknown, carId: string): NetWeapon => {
  const k = NET_WEAPONS.find((x) => x === w);
  return k && (!CAR_WEAPONS[k] || CAR_WEAPONS[k] === carId) ? k : "fire";
};

/** A room name: up to MAX_ROOM_NAME characters, one line */
export const MAX_ROOM_NAME = 15;
export const cleanRoomName = (v: unknown): string =>
  typeof v === "string" ? [...v.replace(/\s+/g, " ").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/ +/g, " ").trim()].slice(0, MAX_ROOM_NAME).join("").trim() : "";
/** Names for rooms whose host gave none */
export const ROOM_NAMES = ["Circus Maximus", "Via Appia", "Colosseo", "Foro Romano", "Palatino", "Campidoglio", "Trastevere", "Aventino", "Pantheon", "Ostia Antica", "Tivoli", "Pompei", "Via Sacra", "Campo Marzio", "Gianicolo", "Quirinale", "Esquilino", "Testaccio", "Celio", "Viminale"];

const str = (v: unknown, max: number): string | undefined => (typeof v === "string" ? v.slice(0, max) : undefined);

/** A list of codes or numbers: plain short keys, only values `ok` lets through, not too many. Null if anything is off. */
function cleanMap<V>(raw: unknown, ok: (v: unknown) => v is V): Record<string, V> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entries = Object.entries(raw);
  if (entries.length > MAX_BUILD_KEYS || !entries.every(([k, v]) => /^[a-z]\w{0,23}$/i.test(k) && ok(v))) return null;
  return Object.fromEntries(entries) as Record<string, V>;
}
const isCode = (v: unknown): v is string => typeof v === "string" && /^[\w#-]{1,32}$/.test(v);
const isNumber = (v: unknown): v is number => typeof v === "number" && Math.abs(v) <= 1e6;

/**
 * A car a player built: passed on if it is a small list of codes, whatever
 * they mean (each game replaces the parts it does not know). Anything else is
 * dropped, and the player races the `carId` sent with it.
 */
export function cleanBuild(raw: unknown): NetBuild | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const parts = cleanMap(o.parts, isCode);
  const sizes = cleanMap(o.sizes, isNumber);
  const look = cleanMap(o.look, (v): v is string | number | null => v === null || isCode(v) || isNumber(v));
  if (!isCode(o.id) || !isNumber(o.v) || !parts || !sizes || !look) return undefined;
  return { id: o.id, v: o.v, name: str(o.name, 16)?.trim() ?? "", parts, sizes, look };
}

function cleanPlayer(id: string, p: unknown): PlayerInfo | null {
  if (!p || typeof p !== "object") return null;
  const o = p as Record<string, unknown>;
  const carId = str(o.carId, 40);
  const paint = str(o.paint, 32);
  if (!carId || !paint || !/^#[0-9a-f]{3,8}$/i.test(paint)) return null;
  const build = cleanBuild(o.build);
  return {
    id,
    name: str(o.name, 16)?.trim() || "Racer",
    carId,
    ...(build ? { build } : {}),
    paint,
    glass: str(o.glass, 32),
    underglow: o.underglow === null ? null : str(o.underglow, 32),
    rim: str(o.rim, 32),
    // The weapons of one car only are not for a built one.
    weapon: weaponOf(o.weapon, build ? "" : carId),
    ready: false,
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

export interface ServerOptions {
  /** Where accounts are kept (default: memory) */
  store?: AccountStore;
  accountLimits?: Partial<AccountLimits>;
}

export function startServer(port: number, limits: Partial<Limits> = {}, opts: ServerOptions = {}): Promise<{ server: Server; close: () => Promise<void> }> {
  const lim: Limits = { ...DEFAULT_LIMITS, ...limits };
  const extra = (process.env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const origins = [...lim.origins, ...extra];
  const rooms = new Map<string, Room>();
  const clients = new Map<WebSocket, Client>();
  /** Open connections per address */
  const perIp = new Map<string, number>();
  /** Wrong room codes per address in the current minute */
  const failedJoins = new Map<string, { n: number; since: number }>();

  const allowedOrigin = (origin: string | undefined) =>
    // No origin: not a browser (a test, a script). Those can claim any origin anyway.
    !origin || origins.some((o) => (typeof o === "string" ? o === origin : o.test(origin)));
  const api = accountApi(opts.store ?? memoryStore(), { allowedOrigin, clientIp, limits: opts.accountLimits, log });
  const http = createServer((req, res) => {
    void api.handle(req, res).then((done) => {
      if (done) return;
      // Health check (Railway) and a sign of life in a browser.
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(`Roman Race multiplayer server: ${rooms.size} room(s)\n`);
    });
  });
  const wss = new WebSocketServer({
    server: http,
    maxPayload: 8 * 1024,
    verifyClient: (info, done) => {
      const ip = clientIp(info.req);
      const refuse = (code: number, why: string) => {
        log(`refused ${maskIp(ip)}: ${why}${info.origin ? ` (from ${info.origin})` : ""}`);
        done(false, code, why);
      };
      if (!allowedOrigin(info.origin)) return refuse(403, "Origin not allowed");
      if (clients.size >= lim.maxConnections) return refuse(503, "Server full");
      if ((perIp.get(ip) ?? 0) >= lim.maxPerIp) return refuse(429, "Too many connections");
      done(true);
    },
  });

  /** Counts a wrong room code; true when this address has tried too many this minute. */
  const tooManyFailedJoins = (ip: string, failed: boolean): boolean => {
    const now = Date.now();
    let f = failedJoins.get(ip);
    if (!f || now - f.since > 60_000) failedJoins.set(ip, (f = { n: 0, since: now }));
    if (failed) f.n++;
    return f.n >= lim.maxFailedJoinsPerMinute;
  };

  const send = (c: Client, msg: ServerMsg) => {
    if (c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(msg));
  };
  const roomInfo = (r: Room): RoomInfo => ({ code: r.code, name: r.name, hostId: r.hostId, players: r.clients.map((c) => c.player!), setup: r.setup, cars: r.cars, weapons: r.weapons, locked: !!r.password });
  /** The room list: rooms with space first, then the fullest (friends gather there) */
  const roomList = (): RoomSummary[] =>
    [...rooms.values()]
      .map((r) => ({ code: r.code, name: r.name, host: r.clients.find((c) => c.id === r.hostId)?.player?.name ?? "", players: r.clients.length, max: MAX_PLAYERS, cars: r.cars, weapons: r.weapons, locked: !!r.password }))
      .sort((a, b) => Number(a.players >= a.max) - Number(b.players >= b.max) || b.players - a.players || a.code.localeCompare(b.code))
      .slice(0, MAX_LISTED_ROOMS);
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

  /** A name no other room has: a free Roman place, else one with a number */
  const newName = (): string => {
    const used = new Set([...rooms.values()].map((r) => r.name));
    const free = ROOM_NAMES.filter((n) => !used.has(n));
    if (free.length) return free[Math.floor(Math.random() * free.length)];
    const short = ROOM_NAMES.filter((n) => n.length <= MAX_ROOM_NAME - 3);
    for (;;) {
      const n = `${short[Math.floor(Math.random() * short.length)]} ${10 + Math.floor(Math.random() * 90)}`;
      if (!used.has(n)) return n;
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
        if (rooms.size >= lim.maxRooms) return send(c, { t: "error", message: "The server is full. Try again later" });
        // The host may pick the code (easy to tell friends), else a random one.
        const wanted = typeof msg.code === "string" ? msg.code.toUpperCase().trim() : "";
        if (wanted && !/^[A-Z]{4}$/.test(wanted)) return send(c, { t: "error", message: "A room code is 4 letters" });
        if (wanted && rooms.has(wanted)) return send(c, { t: "error", message: `Room ${wanted} is taken. Join it, or pick another code` });
        const password = typeof msg.password === "string" ? msg.password.trim().slice(0, MAX_PASSWORD) : "";
        const cars: CarRule = msg.cars === "all" ? "all" : "owned";
        const room: Room = { code: wanted || newCode(), name: cleanRoomName(msg.name) || newName(), hostId: c.id, clients: [], setup: null, cars, weapons: msg.weapons !== false, password, loading: null, loadTimer: null };
        rooms.set(room.code, room);
        join(c, room, msg.player);
        if (!c.room) rooms.delete(room.code);
        return;
      }
      case "join": {
        // Wrong codes are limited, so codes cannot be tried one after another.
        if (tooManyFailedJoins(c.ip, false)) return send(c, { t: "error", message: "Too many wrong codes. Wait a minute" });
        const code = String(msg.code ?? "").toUpperCase().trim().slice(0, 8);
        const room = rooms.get(code);
        if (!room) {
          tooManyFailedJoins(c.ip, true);
          return send(c, { t: "error", message: `No room with code ${code}` });
        }
        // A wrong password counts like a wrong code.
        if (room.password && !samePassword(room.password, msg.password)) {
          tooManyFailedJoins(c.ip, true);
          return send(c, { t: "error", message: msg.password ? "Wrong password" : `Room ${code} has a password: type it, then join` });
        }
        join(c, room, msg.player);
        return;
      }
      case "list":
        if (now() - c.lastList < LIST_INTERVAL_MS) return;
        c.lastList = now();
        return send(c, { t: "rooms", rooms: roomList() });
      case "leave":
        leave(c);
        return;
      case "player": {
        // A new car or weapon: kept for the next race (the grid of a race is fixed at its start).
        const now = Date.now();
        if (!r || !c.player || now - c.lastChange < CHANGE_INTERVAL_MS) return;
        const p = cleanPlayer(c.id, msg.player);
        if (!p) return send(c, { t: "error", message: "Bad player details" });
        c.lastChange = now;
        // Still ready: a new car does not undo it.
        c.player = { ...p, ready: c.player.ready };
        broadcastRoom(r);
        return;
      }
      case "ready": {
        if (!r || !c.player) return;
        const ready = msg.ready === true;
        if (c.player.ready === ready) return;
        c.player.ready = ready;
        broadcastRoom(r);
        return;
      }
      case "setup": {
        if (!r || r.hostId !== c.id) return;
        const setup = cleanSetup(msg.setup);
        if (!setup) return;
        // A different race: everyone says again that they are ready for it.
        if (JSON.stringify(setup) !== JSON.stringify(r.setup)) for (const x of r.clients) if (x.player) x.player.ready = false;
        r.setup = setup;
        broadcastRoom(r);
        return;
      }
      case "start": {
        if (!r || r.hostId !== c.id) return;
        if (!r.setup) return send(c, { t: "error", message: "Pick a track first" });
        const waiting = r.clients.filter((x) => x.id !== r.hostId && !x.player?.ready);
        if (waiting.length) return send(c, { t: "error", message: `Waiting for ${waiting.map((x) => x.player?.name ?? "a player").join(", ")} to be ready` });
        // A random grid every race.
        const grid = r.clients.map((x) => x.player!).sort(() => Math.random() - 0.5);
        if (r.loadTimer) clearTimeout(r.loadTimer);
        r.loading = new Set(r.clients.map((x) => x.id));
        r.loadTimer = setTimeout(() => go(r), LOAD_TIMEOUT_MS);
        const out: ServerMsg = { t: "start", setup: r.setup, grid };
        for (const x of r.clients) send(x, out);
        // Back in the room after the race, everyone presses Ready again.
        for (const x of r.clients) if (x.player) x.player.ready = false;
        broadcastRoom(r);
        return;
      }
      case "loaded":
        if (!r?.loading) return;
        r.loading.delete(c.id);
        if (!r.loading.size) go(r);
        return;
      case "state": {
        // Only in a room, and only a well-formed state (it goes to everybody's physics).
        const s = r && cleanSnapshot(msg.s);
        if (!r || !s) return;
        const out = JSON.stringify({ t: "state", id: c.id, s } satisfies ServerMsg);
        for (const x of r.clients) if (x !== c && x.ws.readyState === x.ws.OPEN) x.ws.send(out);
        return;
      }
      case "shot": {
        // The player's own weapon, at another player of the room (or all of
        // them, for Dabcha), and not more often than the weapon can charge
        // (10 s in the game; some slack for lag).
        const now = Date.now();
        const k = c.player?.weapon ?? "fire";
        if (!r || !r.weapons || msg.k !== k || typeof msg.to !== "string") return;
        if (HITS_ALL.has(k) ? msg.to !== "*" : msg.to === c.id || !r.clients.some((x) => x.id === msg.to)) return;
        // Dabcha's dancers: other players of the room, each once.
        let targets: string[] | undefined;
        if (HITS_ALL.has(k) && msg.targets !== undefined) {
          if (!Array.isArray(msg.targets) || msg.targets.length > MAX_PLAYERS) return;
          targets = [...new Set(msg.targets)].filter((id) => typeof id === "string" && id !== c.id && r.clients.some((x) => x.id === id));
          if (!targets.length) return;
        }
        if (now - c.lastShot < SHOT_INTERVAL_MS) return;
        c.lastShot = now;
        const out = JSON.stringify({ t: "shot", id: c.id, k, to: msg.to, ...(targets ? { targets } : {}) } satisfies ServerMsg);
        for (const x of r.clients) if (x !== c && x.ws.readyState === x.ws.OPEN) x.ws.send(out);
        return;
      }
    }
  };

  wss.on("connection", (ws, req) => {
    const ip = clientIp(req);
    const c: Client = { ws, id: randomUUID().slice(0, 8), player: null, room: null, alive: true, ip, msgCount: 0, msgWindow: Date.now(), lastShot: 0, lastChange: 0, lastList: 0 };
    clients.set(ws, c);
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
    log(`connect ${maskIp(ip)} (${clients.size} open, ${rooms.size} rooms)`);
    ws.on("pong", () => (c.alive = true));
    ws.on("message", (data) => {
      // A flood: cut the connection off.
      const now = Date.now();
      if (now - c.msgWindow >= 1000) {
        c.msgWindow = now;
        c.msgCount = 0;
      }
      if (++c.msgCount > lim.maxMessagesPerSecond) {
        ws.close(1008, "Too many messages");
        return;
      }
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
      const n = (perIp.get(ip) ?? 1) - 1;
      if (n > 0) perIp.set(ip, n);
      else perIp.delete(ip);
      leave(c);
    });
    ws.on("error", () => ws.terminate());
    send(c, { t: "welcome", id: c.id });
  });

  // Drop connections that stopped answering (a phone that went to sleep).
  const heartbeat = setInterval(() => {
    const now = Date.now();
    for (const [ip, f] of failedJoins) if (now - f.since > 60_000) failedJoins.delete(ip);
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
            api.close();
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
  const db = process.env.DATABASE_URL;
  if (!db) console.log("No DATABASE_URL: accounts are kept in memory only (lost when the server stops)");
  void (db ? postgresStore(db) : Promise.resolve(memoryStore()))
    .then((store) => startServer(port, {}, { store }))
    .then(() => console.log(`Roman Race server on port ${port}${db ? " (accounts in Postgres)" : ""}`));
}
