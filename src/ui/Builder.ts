import type { SaveManager } from "../save/SaveManager";
import type { CarDef } from "../vehicles/CarDefinitions";
import { assembleCar, hasRoof } from "../vehicles/AssembleCar";
import { hasBedRoom } from "../vehicles/CarBody";
import { PARTS, SIZES, type BodyPart, type CabinPart, type DrivePart, type EndPart, type EnginePart, type HoodPart, type KitPart, type PartBase, type PartSlot, type SizeId, type TirePart, type WingPart } from "../vehicles/CarParts";
import {
  ACCENTS, CALIPERS, MAX_BUILD_NAME, TAIL_COLORS, cleanBuild, isItemOpen, lookItem, newBuild, partKey, randomBuild, type CarBuild, type LookKind, type ShopItem,
} from "../vehicles/CarBuild";
import { PAINTS } from "../vehicles/Paints";
import { GLASSES, glassSwatch } from "../vehicles/Glass";
import { RIMS, rimSwatch } from "../vehicles/Rims";
import { GLOWS, glowSwatch } from "../vehicles/Underglow";
import { performanceIndex, starRating } from "../vehicles/Upgrades";
import { peakPowerKw } from "../physics/Drivetrain";
import { smoothCurve } from "../core/MathUtil";
import { rating } from "./CarCard";
import { button, el, escapeHtml } from "./dom";
import { stageX } from "./Rotate";

/**
 * The Workshop's builder: the car on the turntable, its parts in the panel on
 * the right, what they do to it on the left. Everything can be tried on; what
 * is not the player's yet is bought before the car can be driven.
 */
export interface BuilderOptions {
  save: SaveManager;
  /** The built car to change (null: a new one) */
  id: string | null;
  /** What to start from (none: the free starter car) */
  from: CarBuild | null;
  /** Shows the car on the turntable */
  preview: (def: CarDef, look: CarBuild["look"]) => void;
  /** Turns the car to show this side (rad from the front; null: it keeps turning) */
  face: (angle: number | null) => void;
  /** Turns it a little further (dragged) */
  turn: (by: number) => void;
  /** How far off the middle of the screen the car stands (-1 left .. 1 right, 1 up) and how much further away than usual */
  frame: (aside: number, raised: number, distance: number) => void;
  /** Leaves the builder; the id of the car if it was saved */
  done: (saved: string | null) => void;
}

/** Id of a car on the turntable that is not saved */
const DRAFT = "my_draft";

type Block = PartSlot | `size:${SizeId}` | LookKind | "accent" | "caliper" | "tailColor" | "number";

interface Tab {
  id: string;
  name: string;
  icon: string;
  blocks: Block[];
  face: number | null;
}

const FRONT = 0.55;
const SIDE = Math.PI / 2;
const REAR = Math.PI - 0.55;

const TABS: Tab[] = [
  { id: "body", name: "Body", icon: "🚗", blocks: ["body", "kit", "size:length", "size:width", "size:ride"], face: 1.05 },
  { id: "front", name: "Front", icon: "💡", blocks: ["nose", "headlights", "hood", "front"], face: FRONT },
  { id: "rear", name: "Rear", icon: "🚨", blocks: ["tail", "bed", "taillights", "tailColor", "exhausts"], face: REAR },
  { id: "cabin", name: "Cabin", icon: "🪟", blocks: ["cabin", "roof", "size:glass", "glass"], face: 1.05 },
  { id: "engine", name: "Engine", icon: "⚙️", blocks: ["engine", "drive"], face: null },
  { id: "wheels", name: "Wheels", icon: "◎", blocks: ["tires", "rims", "size:wheel", "size:tireWidth", "rim", "caliper"], face: SIDE - 0.25 },
  { id: "extras", name: "Extras", icon: "🏁", blocks: ["wing", "fins", "jets", "livery", "number", "glow"], face: REAR - 0.35 },
  { id: "colors", name: "Colors", icon: "🎨", blocks: ["paint", "accent"], face: null },
];

const TITLES: Record<PartSlot, string> = {
  body: "Body", nose: "Front bumper and hood", tail: "Rear bumper", cabin: "Roof", engine: "Engine", drive: "Drive", tires: "Tires", rims: "Rims", wing: "Wing",
  headlights: "Headlights", taillights: "Tail lights", exhausts: "Exhausts", hood: "On the hood", livery: "Livery",
  kit: "Body kit", front: "On the front bumper", bed: "Pickup bed", roof: "On the roof", fins: "Fins", jets: "Jets",
};

const hp = (d: CarDef) => Math.round(peakPowerKw(d.engine) * 1.341);
const cents = (n: number) => `${n.toLocaleString()} ¢`;

/** The figures beside the car; `low`: less is better */
const FIGURES: { name: string; short: string; of: (d: CarDef) => number; text: (v: number) => string; low?: boolean }[] = [
  { name: "Power", short: "Power", of: hp, text: (v) => `${v} hp` },
  { name: "Top speed", short: "Top", of: (d) => d.stats.topSpeedKmh, text: (v) => `${v} km/h` },
  { name: "0-100 km/h", short: "0-100", of: (d) => +d.stats.zeroTo100.toFixed(1), text: (v) => `${v.toFixed(1)} s`, low: true },
  { name: "Grip", short: "Grip", of: (d) => +d.tires.mu.toFixed(2), text: (v) => `${v.toFixed(2)} μ` },
  { name: "Downforce", short: "Down", of: (d) => +d.aero.clA.toFixed(2), text: (v) => v.toFixed(2) },
  { name: "Weight", short: "Weight", of: (d) => Math.round(d.mass), text: (v) => `${v} kg`, low: true },
];

/** What a part does, in a few words. */
function facts(slot: PartSlot, p: PartBase): string {
  const less = (cdA: number) => (cdA < -0.005 ? "less drag" : cdA > 0.005 ? "more drag" : "");
  switch (slot) {
    case "body": {
      const b = p as BodyPart;
      return `${b.length.toFixed(1)} m · ${b.mid ? "mid" : "front"} engine`;
    }
    case "nose":
    case "tail":
      return less((p as EndPart).cdA);
    case "cabin":
      if ((p as CabinPart).open) return "no roof";
      return `${Math.round((p as CabinPart).rise * 100)} cm tall`;
    case "engine": {
      const e = p as EnginePart;
      return `${Math.round(peakPowerKw(e.engine) * 1.341)} hp · ${e.kg} kg`;
    }
    case "drive":
      return `${(p as DrivePart).kg} kg`;
    case "tires":
      return `grip ${(p as TirePart).mu.toFixed(2)}${(p as TirePart).loose ? " · best off the road" : ""}`;
    case "wing": {
      const w = p as WingPart;
      return w.clA ? `+${w.clA.toFixed(2)} downforce` : "";
    }
    case "jets":
      return (p as KitPart<"jets">).kit ? "fires with the booster" : "";
    case "hood": {
      const h = p as HoodPart;
      if (h.kit === "cannon") return "weapons fire from it";
      return h.boost ? `+${Math.round((h.boost - 1) * 100)}% power` : "";
    }
    case "kit":
    case "front":
    case "bed":
    case "roof":
    case "fins": {
      const k = p as KitPart<"sides">;
      if (k.kit === "wide") return "wheels further apart";
      if (k.clA) return `+${k.clA.toFixed(2)} downforce`;
      return k.kg ? `${k.kg > 0 ? "+" : "−"}${Math.abs(k.kg)} kg` : "";
    }
    default:
      return "";
  }
}

/** Why a kind of part cannot be seen on this car, if so. */
function useless(slot: PartSlot, d: CarDef): string {
  if (slot === "exhausts" && d.engine.electric) return "an electric car has none";
  if (slot === "bed" && !hasBedRoom(d.body)) return "no room: the cabin reaches the tail";
  if (slot === "roof" && !hasRoof(d.body)) return "this car has no roof";
  return "";
}

/** How a car will feel, from its weight, length and height: the two things that matter most. */
function feel(d: CarDef): string {
  const out: string[] = [];
  if (d.frontWeight < 0.48 && d.drive === "FWD") out.push("engine behind you but the front wheels pull: try rear-wheel drive");
  const stance = d.track / (2 * d.cogHeight);
  if (stance < 1.35) out.push("tall: leans in corners");
  if (d.wheelbase > 3) out.push("long: calm, slow to turn");
  else if (d.wheelbase < 2.35) out.push("short: turns in quickly");
  if (d.drive === "RWD" && hp(d) / d.mass > 0.28) out.push("strong rear drive: easy on the gas");
  if (d.drive === "FWD" && d.frontWeight > 0.6) out.push("heavy nose: pushes wide");
  if (d.mass > 1650) out.push("heavy: brake early");
  if (stance > 1.75) out.push("low and wide: flat in corners");
  return out.slice(0, 2).join(" · ") || "balanced";
}

/** The car from the side, drawn from the same lines as the 3D body (front on the right). */
function silhouette(d: CarDef, scale: number | null): string {
  const b = d.body;
  const len = scale ?? b.length + 0.3;
  const x = (t: number) => ((t - 0.5) * b.length + len / 2).toFixed(2);
  const H = 2.1;
  const y = (h: number) => (H - h).toFixed(2);
  const top = smoothCurve(b.top);
  const line = Array.from({ length: 25 }, (_, i) => `${x(i / 24)} ${y(top(i / 24))}`).join("L");
  const c = b.cabin;
  const glass = [[c.start, top(c.start) - 0.05], [c.roofStart, c.roofHeight], [c.roofEnd, c.roofHeight], [c.end, top(c.end) - 0.05]];
  // Without a roof: the windshield and a hoop; a cage is its outline.
  const house = !c.open ? `<path class="glass" d="M${glass.map(([t, h]) => `${x(t)} ${y(h)}`).join("L")}Z"/>`
    : c.open === "cage" ? `<path class="wing" d="M${glass.map(([t, h]) => `${x(t)} ${y(h)}`).join("L")}M${x(c.roofStart)} ${y(c.roofHeight)}V${y(top(c.roofStart))}"/>`
      : `<path class="wing" d="M${x(c.roofEnd)} ${y(c.roofHeight)}L${x(c.end)} ${y(top(c.end) - 0.05)}M${x(c.roofStart)} ${y(c.roofHeight - 0.03)}V${y(top(c.roofStart) - 0.05)}"/><circle class="glass" cx="${x((c.roofStart + c.roofEnd) / 2)}" cy="${y(top(0.5) + 0.2)}" r="0.14"/>`;
  const wheel = (s: number) => {
    const at = `cx="${(len / 2 + s * d.wheelbase / 2).toFixed(2)}" cy="${y(d.wheelRadius)}"`;
    return `<circle class="tire" ${at} r="${d.wheelRadius}"/><circle class="hub" ${at} r="${(d.wheelRadius * 0.55).toFixed(2)}"/>`;
  };
  const deck = top(0.03);
  const wing = b.wing === "gt" ? `<path class="wing" d="M${x(0.06)} ${y(deck)}V${y(deck + 0.3)}M${x(0)} ${y(deck + 0.34)}L${x(0.1)} ${y(deck + 0.28)}"/>`
    : b.wing === "tower" ? `<path class="wing" d="M${x(0.09)} ${y(deck)}L${x(0.02)} ${y(deck + 0.56)}M${x(-0.01)} ${y(deck + 0.58)}H${x(0.06)}"/>`
    : b.wing === "double" ? `<path class="wing" d="M${x(0.05)} ${y(deck)}V${y(deck + 0.52)}M${x(0)} ${y(deck + 0.3)}L${x(0.09)} ${y(deck + 0.24)}M${x(-0.01)} ${y(deck + 0.56)}L${x(0.08)} ${y(deck + 0.5)}"/>`
    : b.wing === "ducktail" ? `<path class="wing" d="M${x(0)} ${y(deck + 0.14)}L${x(0.07)} ${y(deck)}"/>`
      : b.wing === "roof" ? `<path class="wing" d="M${x(c.roofStart - 0.05)} ${y(c.roofHeight + 0.03)}H${x(c.roofStart + 0.05)}"/>` : "";
  return `<svg viewBox="0 0 ${len.toFixed(2)} ${H}" aria-hidden="true">${house}
    <path class="shell" d="M${x(0)} ${y(b.rideHeight)}L${line}L${x(1)} ${y(b.rideHeight)}Z"/>${wing}${wheel(-1)}${wheel(1)}</svg>`;
}

export function builderScreen(o: BuilderOptions): { node: HTMLElement; start: () => void; stop: () => void } {
  const { save } = o;
  let build = o.from ? cleanBuild(o.from) : newBuild();
  if (o.from && !o.id) build.name = `${build.name.slice(0, MAX_BUILD_NAME - 2)} 2`;
  const before = JSON.stringify(build);
  /** The car as it was when the builder opened: the changes are shown against it */
  const original = assembleCar(build, DRAFT);
  let def = original;
  let tab = TABS[0];
  /** Earlier builds, for Undo */
  const history: string[] = [];
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  /** Cards still to get their figures; a new list of cards drops the old one's */
  let pending: (() => void)[] = [];
  let workTimer: ReturnType<typeof setTimeout> | undefined;

  const s = el("div", "screen garage-show builder");
  s.innerHTML = `
    <div class="gs-head"><div class="gs-back"></div><label class="bd-name"><span aria-hidden="true">✎</span><input type="text" maxlength="${MAX_BUILD_NAME}" aria-label="Name of the car" autocomplete="off" spellcheck="false"></label><div class="credits"></div></div>
    <div class="gs-stage"></div>
    <div class="bd-info"><div class="bd-rate"></div><div class="bd-figures"></div><div class="bd-feel"></div></div>
    <div class="bd-foot"><div class="bd-missing" role="status"></div><div class="bd-buttons"></div></div>
    <aside class="bd-panel"><div class="bd-tabs" role="tablist"></div><div class="bd-body"></div></aside>`;
  const q = <T extends HTMLElement = HTMLElement>(sel: string) => s.querySelector(sel) as T;
  const open = (i: ShopItem) => isItemOpen(i, save.data.garage.parts, save.data.profile.level);

  // ---- Changes
  /** Shows the build on the turntable: at once, or a moment after the last move of a slider. */
  const show3d = (wait = 0) => {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => o.preview(def, build.look), wait);
  };
  const remember = () => {
    const now = JSON.stringify(build);
    if (history[history.length - 1] !== now) history.push(now);
    if (history.length > 50) history.shift();
  };
  const changed = (wait = 0) => {
    def = assembleCar(build, DRAFT);
    show3d(wait);
    figures();
    foot();
  };
  const change = (f: () => void) => {
    remember();
    f();
    changed();
    panel();
  };
  const undo = () => {
    const last = history.pop();
    if (!last) return;
    const name = build.name;
    build = JSON.parse(last) as CarBuild;
    build.name = name;
    changed();
    panel();
  };

  // ---- Left: what the car is
  const figures = () => {
    q(".credits").textContent = `${cents(save.data.profile.credits)} · Level ${save.data.profile.level}`;
    const pi = performanceIndex(def);
    const was = performanceIndex(original);
    const delta = (d: number, text: string, low = false) => (d ? `<i class="${d > 0 !== low ? "up" : "down"}">${d > 0 ? "+" : "−"}${text}</i>` : "");
    q(".bd-rate").innerHTML = `<span class="cls cls-${def.carClass}">${def.carClass}</span>${rating(starRating(def))}<span class="pi">PI ${pi} ${delta(pi - was, String(Math.abs(pi - was)))}</span>`;
    q(".bd-figures").innerHTML = FIGURES.map((f) => {
      const v = f.of(def);
      const d = +(v - f.of(original)).toFixed(2);
      return `<div><span class="long">${f.name}</span><span class="short">${f.short}</span><b>${f.text(v)}</b>${delta(d, f.text(Math.abs(d)).replace(/ .*/, ""), f.low)}</div>`;
    }).join("");
    q(".bd-feel").innerHTML = `<b>${Math.round(def.frontWeight * 100)} / ${Math.round((1 - def.frontWeight) * 100)}</b> front / rear · wheelbase <b>${def.wheelbase.toFixed(2)} m</b> · center of gravity <b>${Math.round(def.cogHeight * 100)} cm</b><br><em>${feel(def)}</em>`;
  };

  // ---- Bottom: what is missing, and the buttons
  const foot = () => {
    const missing = save.missing(build);
    const cost = missing.reduce((a, i) => a + (i.price ?? 0), 0);
    const gated = missing.filter((i) => i.level !== undefined);
    const short = cost - save.data.profile.credits;
    q(".bd-missing").textContent = gated.length
      ? `🔒 ${gated.map((i) => `${i.name}: level ${i.level}`).join(" · ")}`
      : missing.length ? `Trying on: ${missing.map((i) => i.name).join(", ")}` : "";
    const row = q(".bd-buttons");
    row.innerHTML = "";
    const back = button("", undo, "btn small");
    back.innerHTML = `↶<span class="long"> Undo</span>`;
    back.title = "Undo";
    back.disabled = !history.length;
    const dice = button("", () => change(() => (build = randomBuild(build.name, save.data.garage.parts, save.data.profile.level))), "btn small");
    dice.innerHTML = `🎲<span class="long"> Surprise me</span>`;
    dice.title = "A random car out of the parts you have";
    row.append(back, dice);
    if (!missing.length) return row.append(button("Save car", store, "btn primary"));
    row.append(button("Save unfinished", store, "btn small"));
    const buy = button(cost ? `Buy ${missing.length - gated.length} part${missing.length - gated.length > 1 ? "s" : ""} · ${cents(cost)}` : `🔒 Level ${Math.max(...gated.map((i) => i.level!))}`, () => {
      if (!save.buyItems(missing.filter((i) => i.level === undefined))) return;
      figures();
      foot();
      panel();
    }, "btn primary");
    buy.disabled = !cost || short > 0;
    buy.title = short > 0 && cost ? `You need ${cents(short)} more.` : "Bought once, yours for every car you build.";
    row.append(buy);
  };
  const store = () => {
    build.name = q<HTMLInputElement>(".bd-name input").value.trim() || build.name;
    const id = save.saveBuild(build, o.id ?? undefined);
    if (!id) return alert("The Workshop is full: scrap a car first.");
    // A new car that can be driven is the one you want to drive.
    if (!o.id && save.owns(id)) {
      save.data.garage.selected = id;
      save.save();
    }
    o.done(id);
  };
  const leave = () => {
    build.name = q<HTMLInputElement>(".bd-name input").value.trim() || build.name;
    if (JSON.stringify(build) !== before && !confirm("Leave without saving this car?")) return;
    o.done(null);
  };

  // ---- Right: the parts
  const title = (text: string, note = "") => el("h4", "", `${escapeHtml(text)}${note ? ` <small>${escapeHtml(note)}</small>` : ""}`);
  const tag = (i: ShopItem) => (open(i) ? "" : i.level !== undefined ? `<span class="tag lock">🔒 Level ${i.level}</span>` : `<span class="tag">${cents(i.price!)}</span>`);

  /** Which parts change how the car looks from the side, and which how it drives */
  const DRAWN: PartSlot[] = ["body", "nose", "tail", "cabin", "wing"];
  const FELT: PartSlot[] = ["body", "nose", "tail", "cabin", "engine", "drive", "tires", "wing", "kit", "hood", "front", "bed", "roof", "jets"];

  const partCards = (box: HTMLElement, slot: PartSlot) => {
    box.appendChild(title(TITLES[slot], useless(slot, def)));
    const grid = el("div", "bd-cards");
    for (const p of PARTS[slot] as PartBase[]) {
      const on = build.parts[slot] === p.id;
      const item: ShopItem = { key: partKey(slot, p.id), name: p.name, price: p.price, level: p.level };
      const b = el("button", "bd-card" + (on ? " on" : "") + (open(item) ? "" : " locked"));
      b.type = "button";
      b.setAttribute("aria-pressed", String(on));
      const text = facts(slot, p);
      b.innerHTML = `${DRAWN.includes(slot) ? `<span class="pic"></span>` : ""}<b>${escapeHtml(p.name)}</b>${text ? `<small>${escapeHtml(text)}</small>` : ""}<span class="bd-tags">${tag(item)}</span>`;
      b.addEventListener("click", () => build.parts[slot] !== p.id && change(() => (build.parts[slot] = p.id)));
      grid.appendChild(b);
      if (!FELT.includes(slot)) continue;
      // What the car would be with this part: worked out card by card, so the screen never waits for it.
      pending.push(() => {
        const other = on ? def : assembleCar({ ...build, parts: { ...build.parts, [slot]: p.id } }, DRAFT);
        const pic = b.querySelector(".pic");
        if (pic) pic.innerHTML = silhouette(other, slot === "body" ? 6.3 : null);
        const d = performanceIndex(other) - performanceIndex(def);
        if (d) b.querySelector(".bd-tags")!.insertAdjacentHTML("afterbegin", `<i class="${d > 0 ? "up" : "down"}">PI ${d > 0 ? "+" : "−"}${Math.abs(d)}</i>`);
      });
    }
    box.appendChild(grid);
  };

  const slider = (box: HTMLElement, id: SizeId) => {
    const z = SIZES[id];
    const signed = z.min < 0;
    const text = (v: number) => `${signed && v > 0 ? "+" : ""}${v} ${z.unit}`;
    const row = el("label", "bd-slider", `<span>${z.name}</span><b>${text(build.sizes[id])}</b><input type="range" min="${z.min}" max="${z.max}" step="1" value="${build.sizes[id]}">`);
    const input = row.querySelector("input")!;
    let moving = false;
    input.addEventListener("input", () => {
      if (!moving) remember();
      moving = true;
      build.sizes[id] = Number(input.value);
      row.querySelector("b")!.textContent = text(build.sizes[id]);
      changed(60);
    });
    // Let go: the cards show what they do to the new size.
    input.addEventListener("change", () => {
      moving = false;
      cards();
    });
    box.appendChild(row);
  };

  /** A row of colours; `custom`: with a colour of the player's own */
  const swatches = (box: HTMLElement, list: { name: string; css: string; value: string | null; item?: ShopItem; cls?: string; glow?: string }[], current: string | null, set: (v: string | null) => void, custom = false) => {
    const row = el("div", "swatches");
    for (const c of list) {
      const locked = !!c.item && !open(c.item);
      const b = el("button", `swatch ${c.cls ?? ""}` + (locked ? " locked" : "") + (c.value === current ? " on" : ""));
      b.type = "button";
      b.style.setProperty("--paint", c.css);
      if (c.glow) b.style.setProperty("--glow", c.glow);
      b.title = locked ? `${c.name} · ${cents(c.item!.price!)}` : c.name;
      b.setAttribute("aria-label", b.title);
      b.addEventListener("click", () => c.value !== current && change(() => set(c.value)));
      row.appendChild(b);
    }
    if (custom) {
      const own = !list.some((c) => c.value === current);
      const pick = el("label", "swatch any" + (own ? " on" : ""), `<input type="color" value="${current}" aria-label="Any color">`);
      pick.title = "Any color";
      if (own) pick.style.setProperty("--paint", current!);
      const input = pick.querySelector("input")!;
      input.addEventListener("change", () => change(() => set(input.value)));
      row.appendChild(pick);
    }
    box.appendChild(row);
  };
  const plain = (colors: readonly string[]) => colors.map((c) => ({ name: c, css: c, value: c }));

  const block = (box: HTMLElement, id: Block) => {
    const look = build.look;
    switch (id) {
      case "paint":
        box.appendChild(title("Paint", "plain colors are free"));
        return swatches(box, PAINTS.map((p) => ({ name: p.name, css: p.hex, value: p.hex, item: lookItem("paint", p.hex), cls: p.tier === "custom" ? "custom" : "" })), look.paint, (v) => (look.paint = v!), true);
      case "accent":
        box.appendChild(title("Second color", "stripes and plain rims"));
        return swatches(box, plain(ACCENTS), look.accent, (v) => (look.accent = v!), true);
      case "caliper":
        box.appendChild(title("Brake calipers"));
        return swatches(box, plain(CALIPERS), look.caliper, (v) => (look.caliper = v!), true);
      case "tailColor":
        box.appendChild(title("Color of the tail lights"));
        return swatches(box, plain(TAIL_COLORS), look.tailColor, (v) => (look.tailColor = v!));
      case "glass":
        box.appendChild(title("Window tint"));
        return swatches(box, GLASSES.map((g) => ({ name: g.name, css: glassSwatch(g), value: g.id, item: lookItem("glass", g.id), cls: "glass" })), look.glass, (v) => (look.glass = v!));
      case "rim":
        box.appendChild(title("Rim color"));
        return swatches(box, [{ name: "Second color", css: look.accent, value: "factory", cls: "rim" }, ...RIMS.map((r) => ({ name: r.name, css: rimSwatch(r), value: r.id, item: lookItem("rim", r.id), cls: "rim" }))], look.rim, (v) => (look.rim = v!));
      case "glow":
        box.appendChild(title("Underglow"));
        return swatches(box, [{ name: "Off", css: "", value: null, cls: "glow-off" }, ...GLOWS.map((g) => ({ name: g.name, css: glowSwatch(g), value: g.id, item: lookItem("glow", g.id), cls: `glow${g.tier === "animated" ? " animated" : ""}`, glow: g.colors[0] }))], look.glow, (v) => (look.glow = v));
      case "number": {
        const row = el("label", "bd-number", `<span>Race number</span><input type="number" min="0" max="99" step="1" value="${look.number}" inputmode="numeric">`);
        const input = row.querySelector("input")!;
        input.addEventListener("change", () => {
          const n = Math.max(0, Math.min(99, Math.round(Number(input.value)) || 0));
          input.value = String(n);
          if (n !== look.number) change(() => (look.number = n));
        });
        return void box.appendChild(row);
      }
      default:
        if (id.startsWith("size:")) return slider(box, id.slice(5) as SizeId);
        partCards(box, id as PartSlot);
    }
  };

  const work = () => {
    pending.shift()?.();
    if (pending.length) workTimer = setTimeout(work);
  };
  /** Draws the open tab; the scroll position stays. */
  const cards = () => {
    clearTimeout(workTimer);
    pending = [];
    const box = q(".bd-body");
    const scroll = box.scrollTop;
    box.innerHTML = "";
    for (const id of tab.blocks) block(box, id);
    box.scrollTop = scroll;
    workTimer = setTimeout(work);
  };
  const panel = () => {
    const tabs = q(".bd-tabs");
    tabs.innerHTML = "";
    for (const t of TABS) {
      const b = el("button", "bd-tab", `<span aria-hidden="true">${t.icon}</span>${t.name}`);
      b.type = "button";
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(t === tab));
      b.addEventListener("click", () => {
        if (t === tab) return;
        tab = t;
        o.face(t.face);
        q(".bd-body").scrollTop = 0;
        panel();
      });
      tabs.appendChild(b);
    }
    cards();
  };

  // ---- The car stands in the space the panels leave
  const frame = () => {
    const w = s.clientWidth;
    if (!w) return;
    const right = q(".bd-panel").offsetLeft;
    const info = q(".bd-info");
    // On a phone the figures are a column on the left; else they are under the car.
    const h = s.clientHeight;
    const column = info.offsetTop < h / 2;
    const left = column ? info.offsetLeft + info.offsetWidth : 0;
    const bottom = column ? q(".bd-foot").offsetTop : info.offsetTop;
    const top = q(".gs-head").offsetTop + q(".gs-head").offsetHeight;
    const metres = (2 * 7.5 * Math.tan(0.4) * (w / h) * (right - left)) / w;
    o.frame((left + right) / w - 1, 1.1 - (top + bottom) / h, Math.max(1, Math.min(1.5, 6.4 / metres)));
  };

  // Drag the car to turn it.
  const stage = q(".gs-stage");
  let dragX: number | null = null;
  stage.addEventListener("pointerdown", (e) => {
    dragX = stageX(e);
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener("pointermove", (e) => {
    if (dragX === null) return;
    const x = stageX(e);
    o.turn((dragX - x) * 0.009);
    dragX = x;
  });
  for (const end of ["pointerup", "pointercancel"]) stage.addEventListener(end, () => (dragX = null));

  const onKey = (e: KeyboardEvent) => {
    const field = (e.target as Element | null)?.tagName === "INPUT";
    if (e.key === "Escape") field ? (e.target as HTMLElement).blur() : leave();
    else if (e.key.toLowerCase() === "z" && (e.ctrlKey || e.metaKey) && !field) undo();
    else return;
    e.preventDefault();
  };
  return {
    node: s,
    start: () => {
      const name = q<HTMLInputElement>(".bd-name input");
      name.value = build.name;
      name.addEventListener("keydown", (e) => e.key === "Enter" && name.blur());
      q(".gs-back").appendChild(button("‹ Back", leave, "btn ghost"));
      window.addEventListener("keydown", onKey);
      window.addEventListener("resize", frame);
      figures();
      foot();
      panel();
      o.face(tab.face);
      frame();
      o.preview(def, build.look);
    },
    stop: () => {
      clearTimeout(previewTimer);
      clearTimeout(workTimer);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", frame);
    },
  };
}
