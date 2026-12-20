import type { CarRule, CarSnapshot, ClientMsg, NetWeapon, PlayerInfo, PlayerJoin, RaceSetup, RoomInfo, RoomSummary, ServerMsg } from "../../server/protocol";

export type { CarRule, CarSnapshot, NetWeapon, PlayerInfo, PlayerJoin, RaceSetup, RoomInfo, RoomSummary } from "../../server/protocol";

/**
 * Where the multiplayer server is: `?server=wss://…` in the URL, else the
 * VITE_MP_SERVER build setting, else port 8080 of the host the game came
 * from (the local server: `npm run server`).
 */
/** What the host picks for a new room */
export interface RoomOptions {
  /** Empty: the server picks one */
  name: string;
  cars: CarRule;
  weapons: boolean;
  /** Empty: open to all */
  password: string;
}

export function serverUrl(): string {
  const q = new URLSearchParams(location.search).get("server");
  if (q) return q;
  const env = import.meta.env.VITE_MP_SERVER as string | undefined;
  if (env) return env;
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.hostname || "localhost"}:8080`;
}

/** Clock samples kept to estimate the server clock (the one with the shortest round trip wins) */
const CLOCK_SAMPLES = 12;
const PING_EVERY_MS = 2000;

/** The connection to the multiplayer server: rooms, the shared clock and car states. */
export class NetClient {
  /** This player's id, given by the server */
  id = "";
  room: RoomInfo | null = null;
  /** Server time (ms) of the green light of the current race; null until everyone has loaded */
  private goAt: number | null = null;
  private readonly samples: { rtt: number; offset: number }[] = [];
  /** Server clock − local clock (ms) */
  private offset = 0;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private closed = false;

  onRoom: (room: RoomInfo) => void = () => undefined;
  onRooms: (rooms: RoomSummary[]) => void = () => undefined;
  onStart: (setup: RaceSetup, grid: PlayerInfo[]) => void = () => undefined;
  onState: (id: string, s: CarSnapshot) => void = () => undefined;
  /** Player `from` threw a weapon at player `to` (maybe you) */
  onShot: (from: string, kind: NetWeapon, to: string, targets?: string[]) => void = () => undefined;
  onError: (message: string) => void = () => undefined;
  /** The connection dropped (not called after close()) */
  onClose: () => void = () => undefined;

  private constructor(private readonly ws: WebSocket) {}

  /** Connects; resolves once the server has said hello. */
  static connect(url: string, timeoutMs = 6000): Promise<NetClient> {
    return new Promise((resolve, reject) => {
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch (e) {
        reject(e);
        return;
      }
      const net = new NetClient(ws);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error("timeout"));
      }, timeoutMs);
      ws.onmessage = (e) => {
        const msg = JSON.parse(String(e.data)) as ServerMsg;
        if (msg.t === "welcome" && !net.id) {
          net.id = msg.id;
          clearTimeout(timer);
          ws.onmessage = (ev) => net.receive(JSON.parse(String(ev.data)) as ServerMsg);
          net.startClockSync();
          resolve(net);
        }
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error("connection failed"));
      };
      ws.onclose = () => {
        clearTimeout(timer);
        if (!net.id) reject(new Error("connection closed"));
        else net.dropped();
      };
    });
  }

  get connected(): boolean {
    return !this.closed && this.ws.readyState === WebSocket.OPEN;
  }

  get isHost(): boolean {
    return !!this.room && this.room.hostId === this.id;
  }

  /** Server clock now (ms). */
  serverNow(): number {
    return performance.now() + this.offset;
  }

  /** Race time now (s since the green light, negative before it); null while waiting for everyone to load. */
  raceTime(): number | null {
    return this.goAt === null ? null : (this.serverNow() - this.goAt) / 1000;
  }

  /** Creates a room: with the 4-letter `code` given, else a random one. */
/**
   * Creates a room: `code` picked by the host (none: random), the cars it
   * races, with or without weapons, a name (empty: the server picks one) and
   * a password (empty: open).
   */
  create(player: PlayerJoin, code: string | undefined, o: RoomOptions): void {
    this.send({ t: "create", player, ...(o.name.trim() ? { name: o.name.trim() } : {}), cars: o.cars, weapons: o.weapons, ...(code ? { code: code.trim().toUpperCase() } : {}), ...(o.password ? { password: o.password } : {}) });
  }

  join(code: string, player: PlayerJoin, password = ""): void {
    this.send({ t: "join", code: code.trim().toUpperCase(), player, ...(password ? { password } : {}) });
  }

  /** Asks for the room list (answered through onRooms). */
  listRooms(): void {
    this.send({ t: "list" });
  }

  /** In a room: a new car or weapon (for the next race). */
  updatePlayer(player: PlayerJoin): void {
    this.send({ t: "player", player });
  }

  /** Ready (or not) for the next race */
  setReady(ready: boolean): void {
    this.send({ t: "ready", ready });
  }

  setup(setup: RaceSetup): void {
    this.send({ t: "setup", setup });
  }

  start(): void {
    this.send({ t: "start" });
  }

  loaded(): void {
    this.send({ t: "loaded" });
  }

  sendState(s: CarSnapshot): void {
    this.send({ t: "state", s });
  }

  /** Tells the others you threw a weapon at player `to` ("*": everyone, for Dabcha). */
  sendShot(kind: NetWeapon, to: string, targets?: string[]): void {
    this.send({ t: "shot", k: kind, to, ...(targets ? { targets } : {}) });
  }

  /** Leaves the room and disconnects. */
  close(): void {
    if (this.closed) return;
    this.send({ t: "leave" });
    this.closed = true;
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.ws.close();
  }

  private send(msg: ClientMsg): void {
    if (this.connected) this.ws.send(JSON.stringify(msg));
  }

  private receive(msg: ServerMsg): void {
    switch (msg.t) {
      case "room":
        this.room = msg.room;
        this.onRoom(msg.room);
        break;
      case "rooms":
        this.onRooms(msg.rooms);
        break;
      case "start":
        this.goAt = null;
        this.onStart(msg.setup, msg.grid);
        break;
      case "go":
        this.goAt = msg.at;
        break;
      case "state":
        this.onState(msg.id, msg.s);
        break;
      case "shot":
        this.onShot(msg.id, msg.k, msg.to, msg.targets);
        break;
      case "pong":
        this.clockSample(msg.c, msg.s);
        break;
      case "error":
        this.onError(msg.message);
        break;
    }
  }

  private dropped(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.closed) return;
    this.closed = true;
    this.onClose();
  }

  /** A few quick pings to set the clock, then one every couple of seconds to follow it. */
  private startClockSync(): void {
    const ping = () => this.send({ t: "ping", c: performance.now() });
    for (let i = 0; i < 5; i++) setTimeout(ping, i * 120);
    this.pingTimer = setInterval(ping, PING_EVERY_MS);
  }

  private clockSample(sentAt: number, serverTime: number): void {
    const now = performance.now();
    const rtt = now - sentAt;
    // The server read its clock about half way through the round trip.
    this.samples.push({ rtt, offset: serverTime + rtt / 2 - now });
    if (this.samples.length > CLOCK_SAMPLES) this.samples.shift();
    let best = this.samples[0];
    for (const s of this.samples) if (s.rtt < best.rtt) best = s;
    this.offset = best.offset;
  }

  /** Round trip to the server (ms), best of the recent samples */
  get ping(): number {
    return this.samples.length ? Math.round(Math.min(...this.samples.map((s) => s.rtt))) : 0;
  }
}
