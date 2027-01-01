# Roman Race multiplayer server

A small WebSocket relay. It creates rooms with 4-letter codes, starts races for
everyone in a room at once, and passes each player's car state to the others
(about 20 times a second). It runs no physics: each player's game simulates
their own car and shows the others from what they send.

A car that a player built in the Workshop travels as its part codes
(`PlayerInfo.build`). The server checks only that it is a small list of codes, so
new parts in the game need no new server.

Messages are defined in [protocol.ts](protocol.ts), which the game imports too.

## Run it locally

```
npm run server        # from the project root: listens on port 8080
npm run dev           # the game, in another terminal
```

Open the game in two browser windows side by side (both visible: a hidden tab
stops rendering, so its car stops sending), then Multiplayer → Create room in one
and Join room with the code in the other.

The game connects to port 8080 of the host it was loaded from, so
`npm run dev:lan` works for phones on the same Wi-Fi too. Override the server
with `?server=ws://host:port` in the game's URL.

`node tools/mp-test.mjs` runs a full two-player race in headless Chrome and
checks that each window shows the other car where it really is.

## Deploy (Railway)

- New service from this repo, **Root Directory** `server`.
- Railway runs `npm start` (`node index.ts`; needs Node 22.18 or later,
  set in `engines`) and sets `PORT` itself.
- Generate a domain; the game then connects with `wss://<domain>`.
- Build the game with that address:
  `VITE_MP_SERVER=wss://<domain> npm run build`.

## Accounts

The same server keeps player accounts, so progress follows a player to every
device ([accounts.ts](accounts.ts)). Playing without an account works as before.

- A username is 3 to 16 letters, digits or `_`, unique whatever its case.
  A password has at least 4 characters (a 4-digit PIN works). Passwords are
  stored as salted scrypt hashes.
- HTTP on the same port: `POST /api/register`, `POST /api/login`,
  `POST /api/logout`, `GET /api/save`, `PUT /api/save`. Only the game's own
  sites may call it from a browser (the same origins as the WebSocket).
- The server stores the save the game sends, with a revision number. An upload
  made from an old revision is answered with the server's copy, and the game
  merges the two (`src/save/SaveSync.ts`) and sends again.
- Wrong passwords are limited to 10 a minute per address, new accounts to 10
  an hour.

Storage: Postgres when `DATABASE_URL` is set, else memory (local play and the
tests; accounts are lost when the server stops).

`node tools/account-test.mjs` runs the whole flow in two headless browsers
(make an account, log in on a second "device", sync, log out).
`TEST_DATABASE_URL=postgres://… npm test` also runs the store tests on a real
Postgres.

### Database on Railway

1. In the Railway project: **+ New → Database → PostgreSQL**.
2. In the `roman-race` service, **Variables → New variable**:
   `DATABASE_URL` = `${{Postgres.DATABASE_URL}}` (Railway's private network).
3. Redeploy. The log says `accounts in Postgres`; the server makes its
   tables itself. Railway's **Data** tab shows the `users` table.
