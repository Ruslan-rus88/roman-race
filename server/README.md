# Roman Race multiplayer server

A small WebSocket relay. It creates rooms with 4-letter codes, starts races for
everyone in a room at once, and passes each player's car state to the others
(about 20 times a second). It runs no physics: each player's game simulates
their own car and shows the others from what they send.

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
