// Player accounts: a unique username, a password, and the player's progress
// kept on the server so it follows them to every device.
//
// HTTP, next to the multiplayer WebSocket on the same port:
//   POST /api/register  { username, password, save? }  → { token, username, save, rev }
//   POST /api/login     { username, password }         → { token, username, save, rev }
//   POST /api/logout                                    → 204
//   GET  /api/save                                      → { username, save, rev }
//   PUT  /api/save      { save, baseRev }               → { rev }, or 409 { save, rev }
// Calls after login send `Authorization: Bearer <token>`.
//
// The server does not read the save: it stores the JSON the game sends. A save
// has a revision; an upload names the revision it was made from, and if
// another device uploaded in between, the server answers 409 with its copy so
// the game can merge the two and try again.
//
// Storage: Postgres when DATABASE_URL is set (Railway), else memory (tests and
// local play; accounts are lost when the server stops).

import type { IncomingMessage, ServerResponse } from "node:http";
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

export const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;
export const MIN_PASSWORD = 4;
export const MAX_PASSWORD = 64;
/** The largest save accepted (a long-played save is about 20 KB) */
export const MAX_SAVE_BYTES = 256 * 1024;
/** A session unused this long is forgotten (ms) */
const SESSION_TTL_MS = 180 * 24 * 3600 * 1000;

export interface UserRow {
  id: number;
  username: string;
  passHash: string;
}

export type PutResult = { ok: true; rev: number } | { ok: false; save: unknown; rev: number };

/** Where accounts live. */
export interface AccountStore {
  /** null: the username (any case) is taken */
  createUser(key: string, username: string, passHash: string): Promise<UserRow | null>;
  findUser(key: string): Promise<UserRow | null>;
  createSession(tokenHash: string, userId: number): Promise<void>;
  /** The user of a session that is still valid; marks it used */
  sessionUser(tokenHash: string): Promise<UserRow | null>;
  deleteSession(tokenHash: string): Promise<void>;
  getSave(userId: number): Promise<{ save: unknown; rev: number } | null>;
  /** Stores the save if the server copy is still at baseRev (0: none yet) */
  putSave(userId: number, save: unknown, baseRev: number): Promise<PutResult>;
  close(): Promise<void>;
}

// ------------------------------------------------------------------ Memory

export function memoryStore(): AccountStore {
  const users = new Map<string, UserRow>();
  const byId = new Map<number, UserRow>();
  const sessions = new Map<string, { userId: number; used: number }>();
  const saves = new Map<number, { save: unknown; rev: number }>();
  let nextId = 1;
  return {
    async createUser(key, username, passHash) {
      if (users.has(key)) return null;
      const u = { id: nextId++, username, passHash };
      users.set(key, u);
      byId.set(u.id, u);
      return u;
    },
    async findUser(key) {
      return users.get(key) ?? null;
    },
    async createSession(tokenHash, userId) {
      sessions.set(tokenHash, { userId, used: Date.now() });
    },
    async sessionUser(tokenHash) {
      const s = sessions.get(tokenHash);
      if (!s) return null;
      if (Date.now() - s.used > SESSION_TTL_MS) {
        sessions.delete(tokenHash);
        return null;
      }
      s.used = Date.now();
      return byId.get(s.userId) ?? null;
    },
    async deleteSession(tokenHash) {
      sessions.delete(tokenHash);
    },
    async getSave(userId) {
      const s = saves.get(userId);
      return s ? { save: structuredClone(s.save), rev: s.rev } : null;
    },
    async putSave(userId, save, baseRev) {
      const cur = saves.get(userId);
      const rev = cur?.rev ?? 0;
      if (rev !== baseRev) return { ok: false, save: structuredClone(cur?.save ?? null), rev };
      saves.set(userId, { save: structuredClone(save), rev: rev + 1 });
      return { ok: true, rev: rev + 1 };
    },
    async close() {},
  };
}

// ------------------------------------------------------------------ Postgres

/** The part of the `pg` package used here */
interface PgPool {
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: R[]; rowCount: number | null }>;
  end(): Promise<void>;
}

export async function postgresStore(url: string): Promise<AccountStore> {
  const { default: pg } = await import("pg");
  // Railway's private network has no TLS; its public proxy (and most hosts) does.
  const local = /\.railway\.internal|localhost|127\.0\.0\.1/.test(url);
  const pool = new pg.Pool({ connectionString: url, max: 5, ssl: local ? false : { rejectUnauthorized: false } }) as unknown as PgPool;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username_key TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL,
      pass_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_used TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS saves (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      data JSONB NOT NULL,
      rev INTEGER NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );`);
  // Old sessions go at each start (the server restarts with every deploy).
  await pool.query(`DELETE FROM sessions WHERE last_used < now() - interval '180 days'`);
  type Row = { id: number; username: string; pass_hash: string };
  const user = (r: Row | undefined): UserRow | null => (r ? { id: r.id, username: r.username, passHash: r.pass_hash } : null);
  const store: AccountStore = {
    async createUser(key, username, passHash) {
      const r = await pool.query<Row>(
        `INSERT INTO users (username_key, username, pass_hash) VALUES ($1, $2, $3) ON CONFLICT (username_key) DO NOTHING RETURNING id, username, pass_hash`,
        [key, username, passHash],
      );
      return user(r.rows[0]);
    },
    async findUser(key) {
      const r = await pool.query<Row>(`SELECT id, username, pass_hash FROM users WHERE username_key = $1`, [key]);
      return user(r.rows[0]);
    },
    async createSession(tokenHash, userId) {
      await pool.query(`INSERT INTO sessions (token_hash, user_id) VALUES ($1, $2)`, [tokenHash, userId]);
    },
    async sessionUser(tokenHash) {
      const r = await pool.query<Row>(
        `UPDATE sessions s SET last_used = now() FROM users u
         WHERE s.token_hash = $1 AND u.id = s.user_id AND s.last_used > now() - interval '180 days'
         RETURNING u.id, u.username, u.pass_hash`,
        [tokenHash],
      );
      return user(r.rows[0]);
    },
    async deleteSession(tokenHash) {
      await pool.query(`DELETE FROM sessions WHERE token_hash = $1`, [tokenHash]);
    },
    async getSave(userId) {
      const r = await pool.query<{ data: unknown; rev: number }>(`SELECT data, rev FROM saves WHERE user_id = $1`, [userId]);
      return r.rows[0] ? { save: r.rows[0].data, rev: r.rows[0].rev } : null;
    },
    async putSave(userId, save, baseRev) {
      const json = JSON.stringify(save);
      const r =
        baseRev === 0
          ? await pool.query<{ rev: number }>(`INSERT INTO saves (user_id, data, rev) VALUES ($1, $2, 1) ON CONFLICT (user_id) DO NOTHING RETURNING rev`, [userId, json])
          : await pool.query<{ rev: number }>(`UPDATE saves SET data = $2, rev = rev + 1, updated_at = now() WHERE user_id = $1 AND rev = $3 RETURNING rev`, [userId, json, baseRev]);
      if (r.rows[0]) return { ok: true, rev: r.rows[0].rev };
      const cur = await store.getSave(userId);
      return { ok: false, save: cur?.save ?? null, rev: cur?.rev ?? 0 };
    },
    close: () => pool.end(),
  };
  return store;
}

// ------------------------------------------------------------------ Passwords and tokens

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 32);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [kind, salt, hash] = stored.split("$");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const want = Buffer.from(hash, "base64");
  const got = await scrypt(password, Buffer.from(salt, "base64"), want.length);
  return timingSafeEqual(want, got);
}

/** Sessions are stored by the hash of their token (a copy of the table logs no one in) */
const tokenHash = (token: string) => createHash("sha256").update(token).digest("base64url");

/** Why a username or password is refused, or null if it is fine. */
export function checkCredentials(username: unknown, password: unknown): string | null {
  if (typeof username !== "string" || !USERNAME_RE.test(username)) return "A username is 3 to 16 letters, digits or _";
  if (typeof password !== "string" || password.length < MIN_PASSWORD) return `A password has at least ${MIN_PASSWORD} characters`;
  if (password.length > MAX_PASSWORD) return `A password has at most ${MAX_PASSWORD} characters`;
  return null;
}

// ------------------------------------------------------------------ HTTP

export interface AccountLimits {
  /** Wrong passwords one address may try a minute (a 4-digit PIN has 10,000) */
  maxFailedLoginsPerMinute: number;
  /** New accounts one address may make an hour */
  maxRegistrationsPerHour: number;
  /** API calls one address may make a minute */
  maxRequestsPerMinute: number;
}

export const DEFAULT_ACCOUNT_LIMITS: AccountLimits = { maxFailedLoginsPerMinute: 10, maxRegistrationsPerHour: 10, maxRequestsPerMinute: 120 };

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Counts per address in a time window. */
function counter(windowMs: number) {
  const m = new Map<string, { n: number; since: number }>();
  return {
    count(key: string, add = 1): number {
      const now = Date.now();
      let c = m.get(key);
      if (!c || now - c.since > windowMs) m.set(key, (c = { n: 0, since: now }));
      c.n += add;
      return c.n;
    },
    sweep() {
      const now = Date.now();
      for (const [k, c] of m) if (now - c.since > windowMs) m.delete(k);
    },
  };
}

function readBody(req: IncomingMessage, max: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      // Too large: the rest is read and dropped, so the answer still gets through.
      if (size > max) return reject(new HttpError(413, "Too large"));
      chunks.push(c);
    });
    req.on("end", () => {
      if (size > max) return;
      if (!size) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new HttpError(400, "Not JSON"));
      }
    });
    req.on("error", reject);
  });
}

/**
 * The account API. `handle` answers a request under /api/ and returns true;
 * anything else is left to the caller.
 */
export function accountApi(store: AccountStore, o: { allowedOrigin: (origin: string | undefined) => boolean; clientIp: (req: IncomingMessage) => string; limits?: Partial<AccountLimits>; log?: (line: string) => void }) {
  const lim = { ...DEFAULT_ACCOUNT_LIMITS, ...o.limits };
  const failedLogins = counter(60_000);
  const registrations = counter(3600_000);
  const requests = counter(60_000);
  const sweep = setInterval(() => [failedLogins, registrations, requests].forEach((c) => c.sweep()), 60_000);
  sweep.unref();

  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };

  const auth = async (req: IncomingMessage): Promise<{ user: UserRow; hash: string }> => {
    const h = req.headers.authorization ?? "";
    const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
    if (!token || token.length > 100) throw new HttpError(401, "Not logged in");
    const hash = tokenHash(token);
    const user = await store.sessionUser(hash);
    if (!user) throw new HttpError(401, "Logged out: log in again");
    return { user, hash };
  };

  const newSession = async (user: UserRow) => {
    const token = randomBytes(32).toString("base64url");
    await store.createSession(tokenHash(token), user.id);
    return token;
  };

  const validSave = (save: unknown): boolean => !!save && typeof save === "object" && !Array.isArray(save) && JSON.stringify(save).length <= MAX_SAVE_BYTES;

  const route = async (req: IncomingMessage, res: ServerResponse, path: string, ip: string) => {
    const m = req.method;
    if (path === "/api/register" && m === "POST") {
      const b = (await readBody(req, MAX_SAVE_BYTES + 4096)) as Record<string, unknown>;
      const bad = checkCredentials(b.username, b.password);
      if (bad) throw new HttpError(400, bad);
      if (b.save !== undefined && !validSave(b.save)) throw new HttpError(400, "Bad save");
      if (registrations.count(ip, 0) >= lim.maxRegistrationsPerHour) throw new HttpError(429, "Too many new accounts from here. Try again later");
      const username = b.username as string;
      const user = await store.createUser(username.toLowerCase(), username, await hashPassword(b.password as string));
      if (!user) throw new HttpError(409, `The username ${username} is taken. Pick another`);
      registrations.count(ip);
      let rev = 0;
      if (b.save !== undefined) {
        const r = await store.putSave(user.id, b.save, 0);
        if (r.ok) rev = r.rev;
      }
      o.log?.(`account: new user ${user.username}`);
      return json(res, 200, { token: await newSession(user), username: user.username, save: b.save ?? null, rev });
    }
    if (path === "/api/login" && m === "POST") {
      const b = (await readBody(req, 4096)) as Record<string, unknown>;
      if (failedLogins.count(ip, 0) >= lim.maxFailedLoginsPerMinute) throw new HttpError(429, "Too many wrong passwords. Wait a minute");
      const name = typeof b.username === "string" ? b.username.trim() : "";
      const password = typeof b.password === "string" ? b.password : "";
      const user = USERNAME_RE.test(name) && password.length <= MAX_PASSWORD ? await store.findUser(name.toLowerCase()) : null;
      if (!user || !(await checkPassword(password, user.passHash))) {
        failedLogins.count(ip);
        throw new HttpError(401, "Wrong username or password");
      }
      const s = await store.getSave(user.id);
      return json(res, 200, { token: await newSession(user), username: user.username, save: s?.save ?? null, rev: s?.rev ?? 0 });
    }
    if (path === "/api/logout" && m === "POST") {
      const { hash } = await auth(req);
      await store.deleteSession(hash);
      res.writeHead(204);
      return res.end();
    }
    if (path === "/api/save" && m === "GET") {
      const { user } = await auth(req);
      const s = await store.getSave(user.id);
      return json(res, 200, { username: user.username, save: s?.save ?? null, rev: s?.rev ?? 0 });
    }
    if (path === "/api/save" && m === "PUT") {
      const { user } = await auth(req);
      const b = (await readBody(req, MAX_SAVE_BYTES + 1024)) as Record<string, unknown>;
      const baseRev = b.baseRev;
      if (!validSave(b.save) || typeof baseRev !== "number" || !Number.isInteger(baseRev) || baseRev < 0) throw new HttpError(400, "Bad save");
      const r = await store.putSave(user.id, b.save, baseRev);
      return r.ok ? json(res, 200, { rev: r.rev }) : json(res, 409, { save: r.save, rev: r.rev });
    }
    throw new HttpError(404, "Not found");
  };

  return {
    async handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
      const path = (req.url ?? "").split("?")[0];
      if (!path.startsWith("/api/")) return false;
      const origin = req.headers.origin;
      if (!o.allowedOrigin(origin)) {
        json(res, 403, { error: "Origin not allowed" });
        return true;
      }
      // The game is served from another address (Vercel): allow it to call.
      if (origin) {
        res.setHeader("access-control-allow-origin", origin);
        res.setHeader("vary", "Origin");
      }
      if (req.method === "OPTIONS") {
        res.writeHead(204, { "access-control-allow-methods": "GET, POST, PUT", "access-control-allow-headers": "content-type, authorization", "access-control-max-age": "86400" });
        res.end();
        return true;
      }
      const ip = o.clientIp(req);
      try {
        if (requests.count(ip) > lim.maxRequestsPerMinute) throw new HttpError(429, "Too many requests. Wait a minute");
        await route(req, res, path, ip);
      } catch (e) {
        if (res.headersSent) return true;
        if (e instanceof HttpError) json(res, e.status, { error: e.message });
        else {
          o.log?.(`account error: ${(e as Error).message}`);
          json(res, 500, { error: "Server error. Try again later" });
        }
      }
      return true;
    },
    close: () => clearInterval(sweep),
  };
}
