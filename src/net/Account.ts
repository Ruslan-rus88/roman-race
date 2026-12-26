/**
 * The player's account: log in to keep progress on the server, so it is the
 * same on every device. Playing without one works as before.
 *
 * The game stays local-first: progress is saved in this browser as always,
 * and while logged in each save is also sent to the server a moment later.
 * The server keeps a revision number; an upload made from an old revision
 * (another device played in between) gets the server's copy back, and the
 * two are merged (SaveSync) and sent again.
 *
 * The guest progress of this device is kept aside while logged in and comes
 * back at logout, unless the player moved it into the account.
 */
import { newSave, migrate, type KeyValueStore, type SaveData, type SaveManager } from "../save/SaveManager";
import { fromSynced, hasProgress, mergeSaves, progressKey, sameProgress, syncedPart } from "../save/SaveSync";
import { serverUrl } from "./NetClient";

export const ACCOUNT_KEY = "romanRace.account";
/** This device's guest progress while an account is logged in */
export const GUEST_KEY = "romanRace.save.guest";

export const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;
export const MIN_PASSWORD = 4;

/** How long after a save it is sent (saves come in bursts: results, rewards, a new car) */
const PUSH_DELAY_MS = 3000;
/** Wait before trying again when the server could not be reached */
const RETRY_MS = 30_000;

interface AccountState {
  token: string;
  username: string;
  /** The server revision this device's progress was last in step with */
  rev: number;
  /** Progress changed here since then */
  dirty: boolean;
  /** The server forgot the session: log in again (progress here is kept) */
  expired?: boolean;
}

export type SyncStatus = "guest" | "synced" | "syncing" | "pending" | "offline" | "expired";

/** What to do with this device's guest progress when logging in to an account that has its own */
export type LoginChoice = "account" | "merge";

/** The account server's HTTP address: the multiplayer server's, over http(s). */
export function apiBase(): string {
  const u = new URL(serverUrl());
  u.protocol = u.protocol === "wss:" ? "https:" : "http:";
  return u.origin;
}

export class ApiError extends Error {
  readonly status: number;
  readonly body: Record<string, unknown>;
  constructor(message: string, status: number, body: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/** Why a username or password would be refused (the server checks the same), or null. */
export function credentialProblem(username: string, password: string): string | null {
  if (!USERNAME_RE.test(username)) return "A username is 3 to 16 letters, digits or _";
  if (password.length < MIN_PASSWORD) return `A password has at least ${MIN_PASSWORD} characters`;
  return null;
}

type Fetch = typeof fetch;

export class Account {
  private state: AccountState | null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  /** Saves since the last upload began (one made during an upload is sent next) */
  private changes = 0;
  /** Set while the account itself writes the save (not a change to send) */
  private applying = false;
  private offline = false;
  /** The last sync could not swap the save in (a race was on) */
  private deferred = false;
  /** When the last sync reached the server (ms) */
  private lastSync = 0;
  /** The progress the server has (progressKey), to skip saves that changed nothing synced */
  private serverKey: string | null = null;

  /** The status or the user changed (for the screen showing it) */
  onChange: () => void = () => undefined;
  /** save.data was replaced by the account's progress: show it */
  onReplaced: () => void = () => undefined;
  /** False while the save may not be swapped (a race is on); swaps wait for the next sync */
  canReplace: () => boolean = () => true;

  constructor(
    private readonly store: KeyValueStore,
    private readonly save: SaveManager,
    private readonly isMobile: boolean,
    private readonly base: () => string = apiBase,
    private readonly fetcher: Fetch = (...a) => fetch(...a),
  ) {
    this.state = this.readState();
    save.onSaved = () => this.changed();
    if (typeof window !== "undefined") window.addEventListener("online", () => this.state && void this.sync());
  }

  /** Stops the pending upload (tests) */
  dispose(): void {
    clearTimeout(this.timer);
    this.save.onSaved = null;
  }

  get username(): string | null {
    return this.state?.username ?? null;
  }

  get status(): SyncStatus {
    const s = this.state;
    if (!s) return "guest";
    if (s.expired) return "expired";
    if (this.running) return "syncing";
    if (this.offline) return "offline";
    return s.dirty ? "pending" : "synced";
  }

  // ---------------------------------------------------------------- Log in / out

  /** Makes an account and moves this device's progress into it. */
  async register(username: string, password: string): Promise<void> {
    const bad = credentialProblem(username, password);
    if (bad) throw new ApiError(bad, 400);
    if (this.state) throw new ApiError(`Log out of ${this.state.username} first`, 400);
    const d = this.save.data;
    if (!d.settings.playerName) d.settings.playerName = username;
    const r = await this.call("POST", "/api/register", { username, password, save: syncedPart(d) });
    // The guest progress is the account's now: a fresh guest at logout.
    this.store.removeItem(GUEST_KEY);
    this.setState({ token: String(r.token), username: String(r.username), rev: Number(r.rev) || 0, dirty: Number(r.rev) === 0 });
    this.serverKey = Number(r.rev) ? progressKey(d) : null;
    this.lastSync = Date.now();
    this.write(this.save.data);
    if (this.state!.dirty) this.schedule(0);
  }

  /**
   * Logs in. If this device has guest progress and the account has other
   * progress, `choose` picks: the account's (the guest progress waits for
   * logout) or both merged into the account. It gets the account's name as
   * the server spells it.
   */
  async login(username: string, password: string, choose: (username: string) => Promise<LoginChoice>): Promise<void> {
    // Only the same account again (its session ended): another one would mix the two players' progress.
    if (this.state && this.state.username.toLowerCase() !== username.trim().toLowerCase()) throw new ApiError(`Log out of ${this.state.username} first`, 400);
    const r = await this.call("POST", "/api/login", { username: username.trim(), password });
    const name = String(r.username);
    const rev = Number(r.rev) || 0;
    const local = this.save.data;
    const again = this.state?.username.toLowerCase() === name.toLowerCase();
    let data: SaveData;
    let dirty = false;
    if (r.save === null || r.save === undefined) {
      // An account without progress yet: this device's goes into it.
      data = local;
      dirty = true;
      if (!again) this.store.removeItem(GUEST_KEY);
    } else {
      const remote = fromSynced(r.save, local.settings, this.isMobile);
      if (again) {
        // The same account after its session ended: nothing here is lost.
        data = mergeSaves(local, remote);
        dirty = !sameProgress(data, remote);
      } else if (hasProgress(local) && !sameProgress(local, remote) && (await choose(name)) === "merge") {
        data = mergeSaves(local, remote);
        dirty = true;
        this.store.removeItem(GUEST_KEY);
      } else {
        if (hasProgress(local)) this.store.setItem(GUEST_KEY, JSON.stringify(local));
        else this.store.removeItem(GUEST_KEY);
        data = remote;
      }
    }
    if (!data.settings.playerName) data.settings.playerName = name;
    this.setState({ token: String(r.token), username: name, rev, dirty });
    this.serverKey = r.save ? progressKey(fromSynced(r.save, local.settings, this.isMobile)) : null;
    this.lastSync = Date.now();
    this.replace(data);
    if (dirty) this.schedule(0);
  }

  /** True if some progress has not reached the server yet (logging out now would leave it on this device only). */
  get unsent(): boolean {
    return !!this.state?.dirty;
  }

  /** Sends what is left, logs out and brings this device's guest progress back. */
  async logout(): Promise<void> {
    const s = this.state;
    if (!s) return;
    if (s.dirty && !s.expired) await this.sync().catch(() => undefined);
    clearTimeout(this.timer);
    if (!s.expired) void this.call("POST", "/api/logout", undefined, s.token).catch(() => undefined);
    const device = this.save.data.settings;
    let guest: SaveData;
    try {
      const raw = this.store.getItem(GUEST_KEY);
      guest = raw ? migrate(JSON.parse(raw) as Record<string, unknown>, this.isMobile) : { ...newSave(this.isMobile), settings: { ...device, playerName: "" } };
    } catch {
      guest = { ...newSave(this.isMobile), settings: { ...device, playerName: "" } };
    }
    // The device's settings stay as they are now.
    guest.settings = { ...device, playerName: guest.settings.playerName, weapon: guest.settings.weapon };
    this.store.removeItem(GUEST_KEY);
    this.setState(null);
    this.offline = false;
    this.serverKey = null;
    this.replace(guest);
  }

  // ---------------------------------------------------------------- Sync

  /** Fetches the account's progress and sends this device's. Safe to call any time. */
  sync(): Promise<void> {
    if (!this.state || this.state.expired) return Promise.resolve();
    if (this.running) return this.running;
    clearTimeout(this.timer);
    this.running = this.run().finally(() => {
      this.running = null;
      this.onChange();
      // Saved again during the upload, or it failed: go again.
      if (this.state?.dirty && !this.state.expired) this.schedule(this.offline || this.deferred ? RETRY_MS : PUSH_DELAY_MS);
    });
    this.onChange();
    return this.running;
  }

  /** Syncs if there is something to send, or the last sync is older than maxAgeMs (another device may have played). */
  refresh(maxAgeMs = 60_000): void {
    const s = this.state;
    if (s && !s.expired && (s.dirty || Date.now() - this.lastSync > maxAgeMs)) void this.sync();
  }

  /** Sends unsent progress right away, even as the page closes. */
  flush(): void {
    const s = this.state;
    if (!s?.dirty || s.expired || this.running) return;
    const { token, rev } = s;
    void this.fetcher(this.base() + "/api/save", {
      method: "PUT",
      keepalive: true,
      headers: { "content-type": "application/json", authorization: `Bearer ${s.token}` },
      body: JSON.stringify({ save: syncedPart(this.save.data), baseRev: s.rev }),
    })
      .then(async (res) => {
        if (!res.ok || this.state?.token !== token || this.state.rev !== rev) return;
        const b = (await res.json()) as { rev: number };
        this.state.rev = b.rev;
        this.state.dirty = false;
        this.writeState();
      })
      .catch(() => undefined);
  }

  private async run(): Promise<void> {
    this.deferred = false;
    const defer = () => {
      this.deferred = true;
    };
    try {
      // First: has another device moved the account on?
      const got = await this.call("GET", "/api/save");
      this.offline = false;
      this.lastSync = Date.now();
      const s = this.state;
      if (!s) return;
      const rev = Number(got.rev) || 0;
      if (!got.save) {
        // The server has none (lost, or never got it): send this device's.
        s.rev = 0;
        s.dirty = true;
      } else if (rev !== s.rev) {
        if (!this.canReplace()) return defer();
        const remote = fromSynced(got.save, this.save.data.settings, this.isMobile);
        const data = s.dirty ? mergeSaves(this.save.data, remote) : remote;
        s.rev = rev;
        s.dirty = s.dirty && !sameProgress(data, remote);
        this.writeState();
        if (!sameProgress(data, this.save.data)) this.replace(data);
        this.serverKey = progressKey(remote);
      }
      // Then send this device's, merging again if another one got in first.
      for (let tries = 0; this.state?.dirty && tries < 4; tries++) {
        const st = this.state;
        const sent = this.changes;
        const key = progressKey(this.save.data);
        try {
          const r = await this.call("PUT", "/api/save", { save: syncedPart(this.save.data), baseRev: st.rev });
          st.rev = Number(r.rev);
          st.dirty = this.changes !== sent;
          this.serverKey = key;
          this.writeState();
        } catch (e) {
          if (!(e instanceof ApiError) || e.status !== 409) throw e;
          if (!this.canReplace()) return defer();
          const remote = fromSynced(e.body.save, this.save.data.settings, this.isMobile);
          st.rev = Number(e.body.rev) || 0;
          this.writeState();
          this.replace(mergeSaves(this.save.data, remote));
        }
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401 && this.state) {
        this.state.expired = true;
        this.writeState();
      } else this.offline = true;
    }
  }

  // ---------------------------------------------------------------- Plumbing

  /** A save was written: send it soon. */
  private changed(): void {
    if (!this.state || this.applying) return;
    // Saved, but nothing the server keeps changed (a setting, the page hiding).
    if (!this.state.dirty && this.serverKey !== null && progressKey(this.save.data) === this.serverKey) return;
    this.changes++;
    if (!this.state.dirty) {
      this.state.dirty = true;
      this.writeState();
    }
    this.schedule(PUSH_DELAY_MS);
    this.onChange();
  }

  private schedule(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.sync(), ms);
  }

  /** Puts `data` in place of the current progress, saves it here and shows it. */
  private replace(data: SaveData): void {
    this.save.data = data;
    this.write(data);
    this.onReplaced();
  }

  private write(data: SaveData): void {
    this.applying = true;
    try {
      this.save.data = data;
      this.save.save();
    } finally {
      this.applying = false;
    }
  }

  private async call(method: string, path: string, body?: unknown, token = this.state?.token): Promise<Record<string, unknown>> {
    let res: Response;
    try {
      res = await this.fetcher(this.base() + path, {
        method,
        headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError("The server can't be reached. Check the connection and try again", 0);
    }
    const text = await res.text();
    let b: Record<string, unknown> = {};
    try {
      b = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      /* not JSON: an error page */
    }
    if (!res.ok) throw new ApiError(typeof b.error === "string" ? b.error : `The server answered ${res.status}`, res.status, b);
    return b;
  }

  private readState(): AccountState | null {
    try {
      const s = JSON.parse(this.store.getItem(ACCOUNT_KEY) ?? "null") as AccountState | null;
      return s && typeof s.token === "string" && typeof s.username === "string" ? { ...s, rev: Number(s.rev) || 0, dirty: !!s.dirty } : null;
    } catch {
      return null;
    }
  }

  private setState(s: AccountState | null): void {
    this.state = s;
    this.writeState();
    this.onChange();
  }

  private writeState(): void {
    if (this.state) this.store.setItem(ACCOUNT_KEY, JSON.stringify(this.state));
    else this.store.removeItem(ACCOUNT_KEY);
  }
}
