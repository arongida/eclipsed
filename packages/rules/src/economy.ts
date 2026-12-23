import { speciesOf } from './species.js';
import { RESOURCES, type Player, type Resource, type Resources } from './types.js';

/** Which set of numbers a game uses: 1 = games started before the rules matched Second Dawn. */
export type Edition = 1 | 2;

export interface EconomyTables {
  /** Cubes per population track at the start, before the home sector is settled. */
  cubes: number;
  /** Production by number of cubes moved off a track. */
  production: readonly number[];
  /** Upkeep in money by number of uncovered spaces on the influence track. */
  upkeep: readonly number[];
}

/** Production grows with every cube you move out; upkeep grows faster with every disc you put to work. */
export const ECONOMY: Record<Edition, EconomyTables> = {
  1: {
    cubes: 12,
    production: [1, 3, 5, 6, 8, 10, 12, 14, 17, 20, 23, 26, 30],
    upkeep: [0, 0, 1, 2, 3, 5, 7, 9, 12, 15, 18, 22, 26, 30],
  },
  2: {
    cubes: 11,
    production: [2, 3, 4, 6, 8, 10, 12, 15, 18, 21, 24, 28],
    upkeep: [0, 0, 0, 1, 2, 3, 5, 7, 10, 13, 17, 21, 25, 30],
  },
};

type HasSpecies = Partial<Pick<Player, 'species'>>;
export function economyOf(p: HasSpecies | undefined): EconomyTables {
  return ECONOMY[speciesOf(p).edition];
}

export const POPULATION_PER_TRACK = ECONOMY[2].cubes;
export const PRODUCTION = ECONOMY[2].production;
export const UPKEEP = ECONOMY[2].upkeep;

/** Spaces on the influence track, which most species start with a disc on each of. */
export const INFLUENCE_DISCS = 13;

export const COLONY_SHIPS = 3;
export const COLONY_SHIPS_PER_INFLUENCE = 2;

export function production(player: Pick<Player, 'populationOnTrack'> & HasSpecies, resource: Resource): number {
  const t = economyOf(player);
  const placed = t.cubes - player.populationOnTrack[resource];
  return t.production[Math.max(0, Math.min(placed, t.production.length - 1))] ?? 0;
}

/** Influence discs a player has in all: their species' count, plus those from techs. */
export function totalDiscs(player: Pick<Player, 'techs'> & HasSpecies): number {
  const techs = player.techs ?? [];
  return speciesOf(player).discs + (techs.includes('quantum-grid') ? 2 : 0) + (techs.includes('automation') ? 1 : 0);
}

/** How many spaces the influence track has. */
export function influenceSpaces(player: HasSpecies | undefined): number {
  const sp = speciesOf(player);
  return sp.edition === 1 ? sp.discs : INFLUENCE_DISCS;
}

/**
 * Spaces of the influence track with no disc on them; the last one uncovered shows the
 * upkeep. A species with fewer discs starts with spaces already uncovered. Extra discs
 * from techs don't make the track longer: they cover spaces again, so they lower upkeep
 * as well as allow more actions.
 */
export function uncoveredSpaces(player: Pick<Player, 'discsOnTrack'> & HasSpecies): number {
  return Math.max(0, influenceSpaces(player) - player.discsOnTrack);
}

export function upkeep(player: Pick<Player, 'discsOnTrack'> & HasSpecies): number {
  const t = economyOf(player).upkeep;
  return t[Math.min(uncoveredSpaces(player), t.length - 1)] ?? 0;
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
