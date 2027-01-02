// Messages between the game and the multiplayer server (JSON over a WebSocket).
// Types only: the server runs this file with Node's type stripping, the game
// imports it with `import type`.

/**
 * A car the player built themselves (the game's CarBuild): part codes, sizes
 * and colours. The server only checks its shape, so new parts need no new server.
 */
export interface NetBuild {
  /** Its id in its owner's garage */
  id: string;
  v: number;
  name: string;
  parts: Record<string, string>;
  sizes: Record<string, number>;
  look: Record<string, string | number | null>;
}

/** A player as the others see them: name and car */
export interface PlayerInfo {
  id: string;
  name: string;
  /** One of the game's cars (with `build`: for games too old to show that one) */
  carId: string;
  /** They race this car, which they built, instead of `carId` */
  build?: NetBuild;
  paint: string;
  glass?: string;
  underglow?: string | null;
  rim?: string;
  /** The weapon they race with (none: Fire) */
  weapon?: NetWeapon;
  /** Pressed Ready for the next race (the host starts it once every other player has) */
  ready?: boolean;
}

/** What the host has picked for the next race */
export interface RaceSetup {
  trackKey: string;
  laps: number;
  timeOfDay: "morning" | "noon" | "sunset" | "night";
  weather: "clear" | "cloudy" | "rain" | "fog" | "snow";
}

/** Which cars a room races: each player's own (with their upgrades), or every car with full upgrades */
export type CarRule = "owned" | "all";

export interface RoomInfo {
  code: string;
  /** The room's name (the host's, or one the server picked) */
  name: string;
  hostId: string;
  players: PlayerInfo[];
  setup: RaceSetup | null;
  cars: CarRule;
  /** Races with weapons (false: no weapons, pure racing) */
  weapons: boolean;
  /** Joining needs the password */
  locked: boolean;
}

/** A room as the room list shows it */
export interface RoomSummary {
  code: string;
  name: string;
  host: string;
  players: number;
  max: number;
  cars: CarRule;
  weapons: boolean;
  locked: boolean;
}

/**
 * One car's state, sent about 20 times a second by the player who drives it.
 * Times are race times (s since the green light), the same on every client.
 */
export interface CarSnapshot {
  /** Race time of the sample (s) */
  t: number;
  /** Position of the centre of mass */
  p: [number, number, number];
  /** Rotation quaternion (x, y, z, w) */
  q: [number, number, number, number];
  /** Linear velocity (m/s) */
  v: [number, number, number];
  /** Forward speed (m/s, negative reversing): turns the wheels */
  sp: number;
  /** Front wheel steer angle (rad) */
  st: number;
  rpm: number;
  /** Gear (−1 reverse) */
  g: number;
  /** Throttle and brake as applied, 0..1 (engine sound, brake lights) */
  th: number;
  br: number;
  /** 1 while a boost pad or the booster is pushing (exhaust flames) */
  b: 0 | 1;
  /** 1 while it flies (NEXUS R-1) */
  fl?: 1;
  /** Distance raced (m, the race position) and laps done */
  pr: number;
  lp: number;
  /** Best lap (s, 0 = none yet) */
  bl: number;
  /** Race time it finished (s, 0 = still racing) */
  ft: number;
}

/** The weapons (the game's WeaponId): the hit player's own game holds their car */
export type NetWeapon = "fire" | "wind" | "food" | "ice" | "electro" | "dabcha" | "snow" | "human" | "backwards" | "tornado" | "rocket" | "icecream" | "sleep";

/** Player details sent when creating or joining a room (the server adds the id) */
export type PlayerJoin = Omit<PlayerInfo, "id">;

export type ClientMsg =
  /** `code`: the 4 letters the host picked (none: a random code); `password`: none or empty for an open room; `weapons`: none means on */
  | { t: "create"; player: PlayerJoin; code?: string; name?: string; cars?: CarRule; weapons?: boolean; password?: string }
  | { t: "join"; code: string; player: PlayerJoin; password?: string }
  /** The rooms there are now (answered with "rooms") */
  | { t: "list" }
  /** In a room: a new car or weapon (from the next race) */
  | { t: "player"; player: PlayerJoin }
  /** Ready (or not) for the next race */
  | { t: "ready"; ready: boolean }
  /** Host: the race the lobby shows */
  | { t: "setup"; setup: RaceSetup }
  /** Host: start the race for everyone in the room (once every other player is ready) */
  | { t: "start" }
  /** The track is built: ready for the countdown */
  | { t: "loaded" }
  | { t: "state"; s: CarSnapshot }
  /**
   * A weapon thrown at player `to` ("*" for Dabcha: the players in `targets`,
   * those ahead of the thrower; none: every other player). The target's own
   * game holds its car when it lands
   */
  | { t: "shot"; k: NetWeapon; to: string; targets?: string[] }
  /** Clock sync: `c` is the client's clock when sent */
  | { t: "ping"; c: number }
  | { t: "leave" };

export type ServerMsg =
  | { t: "welcome"; id: string }
  | { t: "room"; room: RoomInfo }
  | { t: "rooms"; rooms: RoomSummary[] }
  /** Build the track: `grid` lists the players in grid order */
  | { t: "start"; setup: RaceSetup; grid: PlayerInfo[] }
  /** Everyone is ready: the green light is at server time `at` (ms) */
  | { t: "go"; at: number }
  | { t: "state"; id: string; s: CarSnapshot }
  /** Player `id` threw a weapon at player `to` */
  | { t: "shot"; id: string; k: NetWeapon; to: string; targets?: string[] }
  /** Reply to a ping: `s` is the server's clock (ms) */
  | { t: "pong"; c: number; s: number }
  | { t: "error"; message: string };
