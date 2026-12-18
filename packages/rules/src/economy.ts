import { speciesOf } from './species.js';
import { RESOURCES, type Player, type Resource, type Resources } from './types.js';

/**
 * Our own numbers, tuned for this game rather than copied from the board game.
 * They keep Eclipse's shape: production grows with every cube you move out,
 * and upkeep grows faster with every disc you put to work.
 */

/** Cubes per population track at the start, before the home sector is settled. */
export const POPULATION_PER_TRACK = 12;
/** Production by number of cubes moved off a track (index = cubes on planets). */
export const PRODUCTION = [1, 3, 5, 6, 8, 10, 12, 14, 17, 20, 23, 26, 30] as const;

export const INFLUENCE_DISCS = 13;
/** Upkeep in money by number of discs off the track (in sectors or on actions). */
export const UPKEEP = [0, 0, 1, 2, 3, 5, 7, 9, 12, 15, 18, 22, 26, 30] as const;

export const COLONY_SHIPS = 3;
export const INFLUENCE_ACTIVATIONS = 2;
export const COLONY_SHIPS_PER_INFLUENCE = 2;
/** Give this many of one resource for 1 of another. */
export const TRADE_RATE = 3;

export const STARTING_STORAGE: Resources = { money: 2, science: 3, materials: 3 };

export function production(player: Player, resource: Resource): number {
  const placed = POPULATION_PER_TRACK - player.populationOnTrack[resource];
  return PRODUCTION[Math.min(placed, PRODUCTION.length - 1)] ?? 0;
}

/** Influence discs a player has in all: their species' count, plus 2 with Quantum Grid. */
export function totalDiscs(player: Pick<Player, 'techs'> & Partial<Pick<Player, 'species'>>): number {
  return speciesOf(player).discs + ((player.techs ?? []).includes('quantum-grid') ? 2 : 0);
}

export function upkeep(player: Player): number {
  // Species with fewer discs simply have fewer to put to work; the costs are the same.
  const off = totalDiscs(player) - player.discsOnTrack;
  return UPKEEP[Math.min(Math.max(off, 0), UPKEEP.length - 1)] ?? 0;
}

/** What the player would get at the next upkeep: money already has upkeep taken off. */
export function incomePreview(player: Player): Resources {
  return {
    money: production(player, 'money') - upkeep(player),
    science: production(player, 'science'),
    materials: production(player, 'materials'),
  };
}

/** Money left after this round's upkeep if it were paid now (negative = short). */
export function upkeepBalance(player: Player): number {
  return player.storage.money + production(player, 'money') - upkeep(player);
}

export function emptyResources(): Resources {
  return Object.fromEntries(RESOURCES.map((r) => [r, 0])) as Resources;
}
