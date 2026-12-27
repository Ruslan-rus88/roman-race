/**
 * Custom Race: special maps with their own rules and look, grouped under one
 * menu entry. To add a map: give its environment's tracks (TrackDefinitions)
 * and one entry here; the menu and the race setup pick it up.
 */
export type CustomMapId = "antarctica" | "volcano" | "ocean" | "pyramids" | "space" | "unicorns";

export interface CustomMapDef {
  id: CustomMapId;
  name: string;
  icon: string;
  /** Environment id (TrackDefinitions) whose tracks this map races on */
  environment: string;
  /** One line on the map's card */
  tagline: string;
  /** What to expect, shown on the race setup */
  note: string;
  /** CSS class for the card and the setup screen */
  theme: string;
  /** The map has its own light: no time of day or weather to pick */
  fixedSky?: boolean;
}

export const CUSTOM_MAPS: CustomMapDef[] = [
  {
    id: "antarctica",
    name: "Antarctica",
    icon: "❄",
    environment: "antarctic",
    tagline: "A road of ice past penguin colonies, ice cliffs and icebergs.",
    note: "Everything is ice: the road shines and slides, penguins watch from the snow. Brake early, steer gently.",
    theme: "ice-mode",
  },
  {
    id: "volcano",
    name: "Volcano",
    icon: "🌋",
    environment: "volcano",
    tagline: "Inside a live crater: rivers of lava, fire everywhere, lava falling on the road.",
    note: "A causeway over the lava. A red ring on the road means lava is about to land there. Drive through a burning pool and your car catches fire: −20% speed while it burns.",
    theme: "lava-mode",
    fixedSky: true,
  },
  {
    id: "ocean",
    name: "Ocean",
    icon: "🌊",
    environment: "ocean",
    tagline: "A glass tube on the sea bed: reefs, kelp, fish schools and sharks all round.",
    note: "The tube has cracks: now and then one leaks and a puddle grows under it (−30% speed). A fish may come down with the water: hit it and your car brakes.",
    theme: "ocean-mode",
    fixedSky: true,
  },
  {
    id: "pyramids",
    name: "Pyramids",
    icon: "🏜️",
    environment: "pyramids",
    tagline: "Golden dunes under the pyramids: sphinxes, pharaohs and eagles in the sky.",
    note: "Rocks fall on the road: a shadow with an amber ring shows where. A rock landing on you takes 45% of your speed, and it lies there a few seconds: hit it and you lose 35%. Sand blows across the road in places: it drags and slides.",
    theme: "pyramid-mode",
  },
  {
    id: "space",
    name: "Space",
    icon: "🚀",
    environment: "space",
    tagline: "From the Earth to the Moon on a road of light, past the planets and the Sun.",
    note: "A one-way road through space. An orange ring on the road means an asteroid is about to hit it: a hit or its burning crater slows you down. A black hole comes for you from far away: in 20 seconds it swallows you, a white hole spits you out far in space, and 3 seconds later you land back on the road. Every lap ends on the Moon, where a bubble carries you back to the Earth. The last lap ends on the Moon.",
    theme: "space-mode",
    fixedSky: true,
  },
  {
    id: "unicorns",
    name: "Unicorns",
    icon: "🦄",
    environment: "unicorns",
    tagline: "A road in the sky at sunset, under a rainbow, with unicorns flying all round.",
    note: "The road floats over a sea of clouds. Popcorn falls from the sky: a yellow ring on the road shows where it lands. Get hit by it or drive into the pile and your car drops to 18 km/h.",
    theme: "unicorn-mode",
    fixedSky: true,
  },
];

export const isCustomMap = (id: string): id is CustomMapId => CUSTOM_MAPS.some((m) => m.id === id);

export function getCustomMap(id: string): CustomMapDef | undefined {
  return CUSTOM_MAPS.find((m) => m.id === id);
}
