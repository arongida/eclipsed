/**
 * Technologies. Three categories, like the board game's tracks: each tech you own in a
 * category makes the next one in it cheaper, and a long track is worth VP at the end.
 * The market is shared: tiles are drawn from a hidden bag at the start and each round,
 * and a researched tile leaves the market.
 */

import { CLASSIC_TECHS } from './classic-tech.js';
import type { Edition } from './economy.js';
import { speciesOf } from './species.js';
import type { Player } from './types.js';

export const TECH_CATEGORIES = ['military', 'grid', 'nano'] as const;
/** Rare techs: one copy each; whoever researches one chooses its track. */
export type TechCategory = (typeof TECH_CATEGORIES)[number] | 'rare';

export interface Tech {
  id: string;
  name: string;
  category: TechCategory;
  cost: number;
  /** Cheapest it can get with discounts. */
  minCost: number;
  /** Copies in the bag. */
  copies?: number;
  /** What it does, for players. */
  text: string;
}

const T = (t: Tech) => t;

export const TECHS: Record<string, Tech> = Object.fromEntries(
  [
    T({ id: 'neutron-bombs', name: 'Neutron Bombs', category: 'military', cost: 2, minCost: 2, copies: 5, text: 'Your ships wipe out all enemy population in a sector they hold alone.' }),
    T({ id: 'starbase-tech', name: 'Starbases', category: 'military', cost: 4, minCost: 3, copies: 5, text: 'Build Starbases (3 materials): strong defenders that cannot move.' }),
    T({ id: 'plasma', name: 'Plasma Cannon', category: 'military', cost: 6, minCost: 4, copies: 5, text: 'Ship part: cannon dealing 2 damage.' }),
    T({ id: 'aegis', name: 'Aegis Shield', category: 'military', cost: 8, minCost: 5, copies: 5, text: 'Ship part: shield −2 to enemy hits.' }),
    T({ id: 'advanced-mining', name: 'Advanced Mining', category: 'military', cost: 10, minCost: 6, copies: 4, text: 'Settle advanced materials planets.' }),
    T({ id: 'stellar', name: 'Stellar Core', category: 'military', cost: 12, minCost: 6, copies: 3, text: 'Ship part: +9 energy.' }),
    T({ id: 'neural', name: 'Neural Computer', category: 'military', cost: 14, minCost: 7, copies: 3, text: 'Ship part: +3 to hit.' }),
    T({ id: 'plasma-torpedo', name: 'Plasma Torpedoes', category: 'military', cost: 16, minCost: 8, copies: 3, text: 'Ship part: 2 missiles dealing 2 damage each, fired once before the battle.' }),
    T({ id: 'deflector', name: 'Deflector', category: 'grid', cost: 2, minCost: 2, copies: 5, text: 'Ship part: shield −1 to enemy hits.' }),
    T({ id: 'fusion', name: 'Fusion Core', category: 'grid', cost: 4, minCost: 3, copies: 5, text: 'Ship part: +6 energy.' }),
    T({ id: 'composite', name: 'Composite Hull', category: 'grid', cost: 6, minCost: 4, copies: 5, text: 'Ship part: +2 hull.' }),
    T({ id: 'quantum', name: 'Quantum Computer', category: 'grid', cost: 8, minCost: 5, copies: 5, text: 'Ship part: +2 to hit.' }),
    T({ id: 'advanced-economy', name: 'Advanced Economy', category: 'grid', cost: 10, minCost: 6, copies: 4, text: 'Settle advanced money planets.' }),
    T({ id: 'hyperdrive', name: 'Hyperdrive', category: 'grid', cost: 12, minCost: 6, copies: 3, text: 'Ship part: move 3, +3 initiative.' }),
    T({ id: 'disruptor', name: 'Disruptor Cannon', category: 'grid', cost: 14, minCost: 7, copies: 3, text: 'Ship part: cannon dealing 4 damage.' }),
    T({ id: 'quantum-grid', name: 'Quantum Grid', category: 'grid', cost: 16, minCost: 8, copies: 3, text: '2 more influence discs on your track: lower upkeep and more actions.' }),
    T({ id: 'nanoforge', name: 'Nanoforge', category: 'nano', cost: 2, minCost: 2, copies: 5, text: 'Build one more thing per Build action.' }),
    T({ id: 'warp-drive', name: 'Warp Drive', category: 'nano', cost: 4, minCost: 3, copies: 5, text: 'Ship part: move 2, +2 initiative.' }),
    T({ id: 'orbital-tech', name: 'Orbitals', category: 'nano', cost: 6, minCost: 4, copies: 5, text: 'Build Orbitals: one more population square for money or science.' }),
    T({ id: 'automation', name: 'Automation', category: 'nano', cost: 8, minCost: 5, copies: 5, text: '1 more influence disc on your track: lower upkeep and more actions.' }),
    T({ id: 'advanced-labs', name: 'Advanced Labs', category: 'nano', cost: 10, minCost: 6, copies: 4, text: 'Settle advanced science planets.' }),
    T({ id: 'monolith-tech', name: 'Monoliths', category: 'nano', cost: 12, minCost: 6, copies: 3, text: 'Build Monoliths: 3 VP each at the end.' }),
    T({ id: 'wormhole-generator', name: 'Gate Engine', category: 'nano', cost: 14, minCost: 7, copies: 3, text: 'Explore, move and influence through an edge with a wormhole on just one side.' }),
    T({ id: 'relic-key', name: 'Relic Key', category: 'nano', cost: 16, minCost: 8, copies: 3, text: '5 resources of one kind for every relic in your sectors, at once.' }),
    // Rare techs: one of each. You choose which track they go on.
    T({ id: 'beam-splitter', name: 'Beam Splitter', category: 'rare', cost: 5, minCost: 5, copies: 1, text: 'Disruptor Cannons split their damage over several targets.' }),
    T({ id: 'bomb-shelters', name: 'Bomb Shelters', category: 'rare', cost: 5, minCost: 5, copies: 1, text: 'Neutron Bombs have no effect on your sectors.' }),
    T({ id: 'flex-hull', name: 'Flex Hull', category: 'rare', cost: 5, minCost: 5, copies: 1, text: 'Ship part: +3 hull, uses 2 energy.' }),
    T({ id: 'solar-shield', name: 'Solar Shield', category: 'rare', cost: 7, minCost: 6, copies: 1, text: 'Ship part: shield −1 to enemy hits and +4 energy.' }),
    T({ id: 'phase-cloak', name: 'Phase Cloak', category: 'rare', cost: 7, minCost: 6, copies: 1, text: 'It takes 2 enemy ships to pin each of yours.' }),
    T({ id: 'jump-logistics', name: 'Fleet Logistics', category: 'rare', cost: 7, minCost: 6, copies: 1, text: 'Move one more ship per Move action.' }),
    T({ id: 'sentient-hull', name: 'Sentient Hull', category: 'rare', cost: 7, minCost: 6, copies: 1, text: 'Ship part: +1 hull and +1 to hit, no energy.' }),
    T({ id: 'graviton', name: 'Graviton Cannon', category: 'rare', cost: 9, minCost: 7, copies: 1, text: 'Ship part: cannon dealing 3 damage.' }),
    T({ id: 'slip-drive', name: 'Slip Drive', category: 'rare', cost: 9, minCost: 7, copies: 1, text: 'Ship part: move 3, no energy.' }),
    T({ id: 'swarm-missile', name: 'Swarm Missiles', category: 'rare', cost: 11, minCost: 8, copies: 1, text: 'Ship part: 2 missiles dealing 1 damage each, +1 initiative, no energy.' }),
    T({ id: 'microfab', name: 'Micro Fabricators', category: 'rare', cost: 11, minCost: 8, copies: 1, text: 'Upgrade places 2 more parts per action.' }),
    T({ id: 'xeno-archive', name: 'Xeno Archive', category: 'rare', cost: 13, minCost: 9, copies: 1, text: 'Draw a discovery tile at once.' }),
    T({ id: 'vacuum-core', name: 'Vacuum Core', category: 'rare', cost: 15, minCost: 10, copies: 1, text: 'Ship part: +12 energy.' }),
    T({ id: 'metasynthesis', name: 'Metasynthesis', category: 'rare', cost: 17, minCost: 11, copies: 1, text: 'Settle advanced planets of every kind.' }),
  ].map((t) => [t.id, t]),
);

/** Tiles in the market at the start, and drawn each round after that, by player count. Rare ones come on top. */
export const TECH_START_DRAW: Record<number, number> = { 2: 12, 3: 14, 4: 16 };
export const TECH_ROUND_DRAW: Record<number, number> = { 2: 5, 3: 6, 4: 7 };
const CLASSIC_START_DRAW: Record<number, number> = { 2: 10, 3: 12, 4: 14 };
const CLASSIC_ROUND_DRAW: Record<number, number> = { 2: 4, 3: 5, 4: 6 };

/** Discount by number of techs already on the track. */
export const TECH_DISCOUNT = [0, 1, 2, 3, 4, 6, 8] as const;
/** VP at game end by number of techs on one track. */
export const TECH_TRACK_VP = [0, 0, 0, 0, 1, 2, 3, 5] as const;
/** Techs that fit on one track. */
export const TECH_TRACK_SIZE = TECH_TRACK_VP.length - 1;

/** Which tech lets you settle advanced planets of each type. */
export const ADVANCED_PLANET_TECH = { money: 'advanced-economy', science: 'advanced-labs', materials: 'advanced-mining' } as const;

export type TechTrack = (typeof TECH_CATEGORIES)[number];

/** Whoever owns the techs: their species says which edition's prices apply. */
export type TechOwner = Pick<Player, 'techs'> & Partial<Pick<Player, 'species' | 'rareTracks'>>;

/** A tech as this player's game prices it. */
export function techDef(id: string, owner?: Partial<Pick<Player, 'species'>>): Tech | undefined {
  return owner && speciesOf(owner).edition === 1 ? CLASSIC_TECHS[id] : TECHS[id];
}

/** The track a tech sits on: its branch, or for a rare tech the one its owner chose. */
export function trackOf(id: string, owner: TechOwner): TechTrack | null {
  const cat = techDef(id, owner)?.category;
  if (!cat) return null;
  return cat === 'rare' ? (owner.rareTracks?.[id] ?? null) : cat;
}

export function techsOnTrack(track: TechTrack, owner: TechOwner): string[] {
  return owner.techs.filter((id) => trackOf(id, owner) === track);
}

/** Tracks a tech could go on now: rare techs fit any track that isn't full. */
export function trackChoices(id: string, owner: TechOwner): TechTrack[] {
  const cat = techDef(id, owner)?.category;
  if (!cat) return [];
  const options = cat === 'rare' ? [...TECH_CATEGORIES] : [cat];
  if (speciesOf(owner).edition === 1) return cat === 'rare' ? [] : options;
  return options.filter((t) => techsOnTrack(t, owner).length < TECH_TRACK_SIZE);
}

/** Price on one track; without `track`, a rare tech is priced on the track where it is cheapest. */
export function techCost(id: string, owner: TechOwner, track?: TechTrack): number {
  const t = techDef(id, owner);
  if (!t) return Infinity;
  if (t.category === 'rare' && speciesOf(owner).edition === 1) return t.cost;
  const on = track ?? bestTrack(id, owner) ?? (t.category === 'rare' ? null : t.category);
  const n = on ? techsOnTrack(on, owner).length : 0;
  return Math.max(t.minCost, t.cost - (TECH_DISCOUNT[Math.min(n, TECH_DISCOUNT.length - 1)] ?? 0));
}

/** The longest track with room: the cheapest place for a rare tech, and the best one for VP. */
export function bestTrack(id: string, owner: TechOwner): TechTrack | null {
  return trackChoices(id, owner).sort((a, b) => techsOnTrack(b, owner).length - techsOnTrack(a, owner).length)[0] ?? null;
}

export function techVp(owner: TechOwner): number {
  return TECH_CATEGORIES.reduce((vp, c) => vp + (TECH_TRACK_VP[Math.min(techsOnTrack(c, owner).length, TECH_TRACK_SIZE)] ?? 0), 0);
}

export const RARE_TECHS = Object.values(TECHS).filter((t) => t.category === 'rare').map((t) => t.id);
export const CLASSIC_RARE_TECHS = Object.values(CLASSIC_TECHS).filter((t) => t.category === 'rare').map((t) => t.id);

export function allTechTiles(edition: Edition = 2): string[] {
  return Object.values(edition === 1 ? CLASSIC_TECHS : TECHS).flatMap((t) => Array.from({ length: t.copies ?? (t.category === 'rare' ? 1 : 3) }, () => t.id));
}

/** Take tiles off the top of the bag. Rare ones come up as extras: they don't count towards the number. */
export function drawTechs(bag: string[], players: number, when: 'start' | 'round', edition: Edition): { drawn: string[]; bag: string[] } {
  const table = edition === 1 ? (when === 'start' ? CLASSIC_START_DRAW : CLASSIC_ROUND_DRAW) : when === 'start' ? TECH_START_DRAW : TECH_ROUND_DRAW;
  let left = table[players] ?? table[2]!;
  let n = 0;
  while (left > 0 && n < bag.length) {
    if (edition === 1 || TECHS[bag[n]!]?.category !== 'rare') left--;
    n++;
  }
  return { drawn: bag.slice(0, n), bag: bag.slice(n) };
}
