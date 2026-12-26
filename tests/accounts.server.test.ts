/** Player accounts on the server: register, log in, and the save with its revisions, over real HTTP. */
import { afterEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import { startServer, type ServerOptions } from "../server/index";
import { checkCredentials, checkPassword, hashPassword } from "../server/accounts";

let stop: (() => Promise<void>) | null = null;
afterEach(async () => {
  await stop?.();
  stop = null;
});

async function server(opts: ServerOptions = {}) {
  const s = await startServer(0, {}, opts);
  stop = s.close;
  const base = `http://127.0.0.1:${(s.server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  };
  return { base, call };
}

describe("account server", () => {
  it("registers with the guest save, logs in on another device and gets it back", async () => {
    const { call } = await server();
    const save = { profile: { level: 3, credits: 1234 } };
    const reg = await call("POST", "/api/register", { username: "Ruslan_1", password: "1234", save });
    expect(reg.status).toBe(200);
    expect(reg.body.username).toBe("Ruslan_1");
    expect(reg.body.rev).toBe(1);
    expect(typeof reg.body.token).toBe("string");

    // Any case logs in; the name keeps the case it was made with.
    const login = await call("POST", "/api/login", { username: "ruslan_1", password: "1234" });
    expect(login.status).toBe(200);
    expect(login.body).toMatchObject({ username: "Ruslan_1", save, rev: 1 });
    expect(login.body.token).not.toBe(reg.body.token);

    const got = await call("GET", "/api/save", undefined, login.body.token);
    expect(got.body).toMatchObject({ username: "Ruslan_1", save, rev: 1 });
  });

  it("keeps usernames unique whatever their case", async () => {
    const { call } = await server();
    expect((await call("POST", "/api/register", { username: "Roman", password: "0000" })).status).toBe(200);
    const again = await call("POST", "/api/register", { username: "ROMAN", password: "9999" });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatch(/taken/);
  });

  it("refuses short passwords and bad usernames", async () => {
    const { call } = await server();
    expect((await call("POST", "/api/register", { username: "Roman", password: "123" })).body.error).toMatch(/at least 4/);
    expect((await call("POST", "/api/register", { username: "Ro", password: "1234" })).status).toBe(400);
    expect((await call("POST", "/api/register", { username: "Ro man", password: "1234" })).status).toBe(400);
    expect((await call("POST", "/api/register", { username: "Roman", password: "abcd" })).status).toBe(200);
  });

  it("refuses wrong passwords, then too many of them from one address", async () => {
    const { call } = await server({ accountLimits: { maxFailedLoginsPerMinute: 3 } });
    await call("POST", "/api/register", { username: "Roman", password: "1234" });
    for (let i = 0; i < 3; i++) expect((await call("POST", "/api/login", { username: "Roman", password: `000${i}` })).status).toBe(401);
    expect((await call("POST", "/api/login", { username: "Nobody", password: "1234" })).status).toBe(429);
    // Even the right password waits out the minute.
    expect((await call("POST", "/api/login", { username: "Roman", password: "1234" })).status).toBe(429);
  });

  it("stores a save only on top of the revision it was made from", async () => {
    const { call } = await server();
    const { token } = (await call("POST", "/api/register", { username: "Roman", password: "1234" })).body;
    expect((await call("GET", "/api/save", undefined, token)).body).toMatchObject({ save: null, rev: 0 });

    const a = await call("PUT", "/api/save", { save: { n: 1 }, baseRev: 0 }, token);
    expect(a.body).toEqual({ rev: 1 });
    const b = await call("PUT", "/api/save", { save: { n: 2 }, baseRev: 1 }, token);
    expect(b.body).toEqual({ rev: 2 });
    // Another device, still at revision 1: told about revision 2 instead.
    const stale = await call("PUT", "/api/save", { save: { n: 99 }, baseRev: 1 }, token);
    expect(stale.status).toBe(409);
    expect(stale.body).toEqual({ save: { n: 2 }, rev: 2 });
    expect((await call("PUT", "/api/save", { save: "nope", baseRev: 2 }, token)).status).toBe(400);
  });

  it("needs a valid session, and logout ends it", async () => {
    const { call } = await server();
    expect((await call("GET", "/api/save")).status).toBe(401);
    expect((await call("GET", "/api/save", undefined, "made-up")).status).toBe(401);
    const { token } = (await call("POST", "/api/register", { username: "Roman", password: "1234" })).body;
    expect((await call("POST", "/api/logout", undefined, token)).status).toBe(204);
    expect((await call("GET", "/api/save", undefined, token)).status).toBe(401);
  });

  it("answers the game's own sites (CORS) and turns other sites away", async () => {
    const { call } = await server();
    const pre = await call("OPTIONS", "/api/login", undefined, undefined, { origin: "https://roman-race.vercel.app", "access-control-request-method": "POST" });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe("https://roman-race.vercel.app");
    expect(pre.headers.get("access-control-allow-headers")).toMatch(/authorization/);
    expect((await call("POST", "/api/login", { username: "a", password: "b" }, undefined, { origin: "https://evil.example" })).status).toBe(403);
  });

  it("still answers the health check outside /api/", async () => {
    const { base } = await server();
    const res = await fetch(base + "/");
    expect(res.status).toBe(200);
    expect(await res.text()).toMatch(/Roman Race/);
  });

  it("hashes passwords with a salt, and checks them", async () => {
    const a = await hashPassword("1234");
    const b = await hashPassword("1234");
    expect(a).not.toBe(b);
    expect(a).not.toContain("1234");
    expect(await checkPassword("1234", a)).toBe(true);
    expect(await checkPassword("1235", a)).toBe(false);
    expect(checkCredentials("abc", "1234")).toBeNull();
  });
});

// The Postgres store, when a test database is given: TEST_DATABASE_URL=postgres://… npm test
const pgUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!pgUrl)("account server on Postgres", () => {
  it("keeps users, sessions and save revisions in the database", async () => {
    const { postgresStore } = await import("../server/accounts");
    const store = await postgresStore(pgUrl!);
    try {
      const { call } = await server({ store });
      const name = `t${Date.now().toString(36)}`;
      const reg = await call("POST", "/api/register", { username: name, password: "1234", save: { n: 1 } });
      expect(reg.body.rev).toBe(1);
      expect((await call("POST", "/api/register", { username: name.toUpperCase(), password: "1234" })).status).toBe(409);
      expect((await call("POST", "/api/login", { username: name, password: "4321" })).status).toBe(401);
      const { token } = (await call("POST", "/api/login", { username: name.toUpperCase(), password: "1234" })).body;
      expect((await call("GET", "/api/save", undefined, token)).body).toMatchObject({ save: { n: 1 }, rev: 1 });
      expect((await call("PUT", "/api/save", { save: { n: 2 }, baseRev: 1 }, token)).body).toEqual({ rev: 2 });
      expect((await call("PUT", "/api/save", { save: { n: 3 }, baseRev: 1 }, token)).body).toEqual({ save: { n: 2 }, rev: 2 });
      // A user without a save yet: the first upload (revision 0) creates it, a second one from 0 conflicts.
      const t2 = (await call("POST", "/api/register", { username: name + "b", password: "1234" })).body.token;
      expect((await call("PUT", "/api/save", { save: { m: 1 }, baseRev: 0 }, t2)).body).toEqual({ rev: 1 });
      expect((await call("PUT", "/api/save", { save: { m: 9 }, baseRev: 0 }, t2)).status).toBe(409);
      expect((await call("POST", "/api/logout", undefined, token)).status).toBe(204);
      expect((await call("GET", "/api/save", undefined, token)).status).toBe(401);
    } finally {
      await store.close();
    }
  });
});
