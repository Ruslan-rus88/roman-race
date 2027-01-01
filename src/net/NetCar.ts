/**
 * The cars of an online race. A player's own built car travels as its part
 * codes (`PlayerInfo.build`); every other player's game puts it together
 * again from them.
 */
import type { NetBuild, PlayerInfo } from "../../server/protocol";
import { assembleCar } from "../vehicles/AssembleCar";
import { cleanBuild, isBuiltId, type CarBuild } from "../vehicles/CarBuild";
import { findCar, getCar, type CarDef } from "../vehicles/CarDefinitions";

/** A built car as it is sent: its codes, and the id it has in its owner's garage */
export const netBuild = (id: string, build: CarBuild): NetBuild => ({ id, ...cleanBuild(build) });

/**
 * The id of a player's car as the others know it. A built car gets one from
 * its driver: it is never mixed up with the cars this player has built.
 */
export const netCarId = (p: PlayerInfo): string => (p.build ? `net_${p.id}` : p.carId);

/** The car another player races. */
export const netCar = (p: PlayerInfo): CarDef => (p.build ? assembleCar(cleanBuild(p.build), netCarId(p)) : getCar(p.carId));

export const netCarName = (p: PlayerInfo): string => (p.build ? cleanBuild(p.build).name : getCar(p.carId).name);

/**
 * The car this player races, from their own place on the grid. Without the
 * build there (a server that does not know built cars), the one the others see.
 */
export const myNetCarId = (me: PlayerInfo): string => (me.build && isBuiltId(me.build.id) && findCar(me.build.id) ? me.build.id : me.carId);
