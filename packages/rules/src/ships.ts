/**
 * Ship parts, ship types and blueprints. Our own names; the numbers follow Eclipse:
 * Second Dawn:
 * cannons roll dice, computers make hits easier, shields make them harder, hull soaks damage,
 * drives give movement and initiative, energy sources power everything.
 */

import { speciesOf, type SpeciesId } from './species.js';

export const SHIP_TYPES = ['interceptor', 'cruiser', 'dreadnought', 'starbase'] as const;
export type ShipType = (typeof SHIP_TYPES)[number];

export interface ShipPart {
  id: string;
  name: string;
  /** Positive: produces energy. Negative: uses it. */
  energy: number;
  initiative?: number;
  move?: number;
  hull?: number;
  computer?: number;
  shield?: number;
  /** Damage per die; a cannon rolls its dice every engagement round. */
  cannon?: number;
  /** Damage per die; missiles are fired once, before the battle proper. */
  missile?: number;
  /** Dice rolled, when it's more than one. */
  dice?: number;
  /** Damage mended after every engagement round. */
  repair?: number;
  /** Once per activation, move to a neighbouring sector without a wormhole. */
  jump?: true;
  /** Sits outside the design's slots, and stays there. */
  external?: true;
  /** Tech needed before this part can go on a blueprint. */
  tech?: string;
  /** Found on a discovery tile: one copy per tile found, no research needed. */
  ancient?: true;
}

const P = (part: ShipPart) => part;

export const PARTS: Record<string, ShipPart> = Object.fromEntries(
  [
    // Available from the start.
    P({ id: 'laser', name: 'Laser Cannon', energy: -1, cannon: 1 }),
    P({ id: 'targeting', name: 'Targeting Computer', energy: 0, computer: 1 }),
    P({ id: 'plating', name: 'Armor Plating', energy: 0, hull: 1 }),
    P({ id: 'fission', name: 'Fission Core', energy: 3 }),
    P({ id: 'ion-drive', name: 'Ion Drive', energy: -1, move: 1, initiative: 1 }),
    // Unlocked by research.
    P({ id: 'plasma', name: 'Plasma Cannon', energy: -2, cannon: 2, tech: 'plasma' }),
    P({ id: 'disruptor', name: 'Disruptor Cannon', energy: -4, cannon: 4, tech: 'disruptor' }),
    P({ id: 'quantum', name: 'Quantum Computer', energy: -1, computer: 2, tech: 'quantum' }),
    P({ id: 'deflector', name: 'Deflector', energy: 0, shield: 1, tech: 'deflector' }),
    P({ id: 'aegis', name: 'Aegis Shield', energy: -1, shield: 2, tech: 'aegis' }),
    P({ id: 'composite', name: 'Composite Hull', energy: 0, hull: 2, tech: 'composite' }),
    P({ id: 'fusion', name: 'Fusion Core', energy: 6, tech: 'fusion' }),
    P({ id: 'warp-drive', name: 'Warp Drive', energy: -2, move: 2, initiative: 2, tech: 'warp-drive' }),
    P({ id: 'sentient-hull', name: 'Sentient Hull', energy: 0, hull: 1, computer: 1, tech: 'sentient-hull' }),
    P({ id: 'neural', name: 'Neural Computer', energy: -2, computer: 3, tech: 'neural' }),
    P({ id: 'stellar', name: 'Stellar Core', energy: 9, tech: 'stellar' }),
    P({ id: 'hyperdrive', name: 'Hyperdrive', energy: -3, move: 3, initiative: 3, tech: 'hyperdrive' }),
    P({ id: 'plasma-torpedo', name: 'Plasma Torpedoes', energy: -1, missile: 2, dice: 2, tech: 'plasma-torpedo' }),
    P({ id: 'flex-hull', name: 'Flex Hull', energy: -2, hull: 3, tech: 'flex-hull' }),
    P({ id: 'solar-shield', name: 'Solar Shield', energy: 4, shield: 1, tech: 'solar-shield' }),
    P({ id: 'graviton', name: 'Graviton Cannon', energy: -3, cannon: 3, tech: 'graviton' }),
    P({ id: 'slip-drive', name: 'Slip Drive', energy: 0, move: 3, tech: 'slip-drive' }),
    P({ id: 'swarm-missile', name: 'Swarm Missiles', energy: 0, missile: 1, dice: 2, initiative: 1, tech: 'swarm-missile' }),
    P({ id: 'vacuum-core', name: 'Vacuum Core', energy: 12, tech: 'vacuum-core' }),
    // Found on discovery tiles.
    P({ id: 'foresight', name: 'Foresight Computer', energy: 0, computer: 2, initiative: 1, ancient: true }),
    P({ id: 'graviton-lance', name: 'Graviton Lance', energy: -1, cannon: 3, ancient: true }),
    P({ id: 'pulse-laser', name: 'Pulse Laser', energy: 0, cannon: 1, initiative: 3, ancient: true }),
    P({ id: 'laser-turret', name: 'Laser Turret', energy: 0, cannon: 1, dice: 2, ancient: true }),
    P({ id: 'plasma-turret', name: 'Plasma Turret', energy: -3, cannon: 2, dice: 2, ancient: true }),
    P({ id: 'laser-missile', name: 'Laser Missiles', energy: 0, missile: 1, dice: 3, ancient: true }),
    P({ id: 'graviton-missile', name: 'Graviton Missile', energy: 0, missile: 3, initiative: 1, ancient: true }),
    P({ id: 'disruptor-missile', name: 'Disruptor Missile', energy: 0, missile: 4, ancient: true }),
    P({ id: 'fold-drive', name: 'Fold Drive', energy: -2, move: 4, initiative: 2, ancient: true }),
    P({ id: 'blink-drive', name: 'Blink Drive', energy: -2, move: 1, jump: true, ancient: true }),
    P({ id: 'dynamo-drive', name: 'Dynamo Drive', energy: 2, move: 2, ancient: true }),
    P({ id: 'flux-field', name: 'Flux Field', energy: -2, shield: 3, initiative: 1, ancient: true }),
    P({ id: 'mirror-field', name: 'Mirror Field', energy: 2, shield: 2, ancient: true }),
    P({ id: 'living-field', name: 'Living Field', energy: 0, shield: 1, initiative: 1, repair: 1, ancient: true }),
    P({ id: 'pocket-star', name: 'Pocket Star', energy: 2, initiative: 1, external: true, ancient: true }),
    P({ id: 'axion', name: 'Axion Computer', energy: 0, computer: 3, ancient: true }),
    P({ id: 'hypergrid', name: 'Hypergrid Core', energy: 11, ancient: true }),
    P({ id: 'shard-hull', name: 'Shard Hull', energy: 0, hull: 3, ancient: true }),
    P({ id: 'conifold', name: 'Conifold Field', energy: -2, shield: 3, ancient: true }),
  ].map((p) => [p.id, p]),
);

export interface ShipClass {
  type: ShipType;
  name: string;
  slots: number;
  /** Built into the hull, before parts. */
  baseInitiative: number;
  baseEnergy: number;
  /** Materials to build one. */
  cost: number;
  /** How many each player can have on the map. */
  limit: number;
  /** Reputation draws for destroying one. */
  bounty: number;
}

export const SHIP_CLASSES: Record<ShipType, ShipClass> = {
  interceptor: { type: 'interceptor', name: 'Interceptor', slots: 4, baseInitiative: 2, baseEnergy: 0, cost: 3, limit: 8, bounty: 1 },
  cruiser: { type: 'cruiser', name: 'Cruiser', slots: 6, baseInitiative: 1, baseEnergy: 0, cost: 5, limit: 4, bounty: 2 },
  dreadnought: { type: 'dreadnought', name: 'Dreadnought', slots: 8, baseInitiative: 0, baseEnergy: 0, cost: 8, limit: 2, bounty: 3 },
  starbase: { type: 'starbase', name: 'Starbase', slots: 5, baseInitiative: 4, baseEnergy: 3, cost: 3, limit: 4, bounty: 1 },
};

/** What a ship class needs before you can build it. */
export const SHIP_TECH: Partial<Record<ShipType, string>> = { starbase: 'starbase-tech' };

export type Blueprint = (string | null)[];
export type Blueprints = Record<ShipType, Blueprint>;

export const STARTING_BLUEPRINTS: Blueprints = {
  interceptor: ['laser', 'fission', 'ion-drive', null],
  cruiser: ['laser', 'plating', 'targeting', 'fission', 'ion-drive', null],
  dreadnought: ['laser', 'laser', 'plating', 'plating', 'targeting', 'fission', 'ion-drive', null],
  starbase: ['laser', 'plating', 'plating', 'targeting', null],
};

/** Everything combat and movement need to know about one ship design. */
export interface ShipStats {
  initiative: number;
  move: number;
  hull: number;
  computer: number;
  shield: number;
  /** Damage per die, one entry per cannon. */
  cannons: number[];
  /** Damage per die, one entry per missile die. */
  missiles: number[];
  repair: number;
  jump: boolean;
  energy: number;
}

/** A ship with nothing on it. */
export const NO_STATS: ShipStats = { initiative: 0, move: 0, hull: 0, computer: 0, shield: 0, cannons: [], missiles: [], repair: 0, jump: false, energy: 0 };

export function statsOf(parts: (string | null)[], base: { initiative: number; energy: number; computer?: number }): ShipStats {
  const stats: ShipStats = { ...NO_STATS, initiative: base.initiative, computer: base.computer ?? 0, cannons: [], missiles: [], energy: base.energy };
  for (const id of parts) {
    if (!id) continue;
    const p = PARTS[id];
    if (!p) continue;
    stats.initiative += p.initiative ?? 0;
    stats.move += p.move ?? 0;
    stats.hull += p.hull ?? 0;
    stats.computer += p.computer ?? 0;
    stats.shield += p.shield ?? 0;
    stats.repair += p.repair ?? 0;
    stats.energy += p.energy;
    if (p.jump) stats.jump = true;
    for (let i = 0; i < (p.dice ?? 1); i++) {
      if (p.cannon) stats.cannons.push(p.cannon);
      if (p.missile) stats.missiles.push(p.missile);
    }
  }
  return stats;
}

type Builder = { species?: SpeciesId } | undefined;

/** A ship class as this player's species builds it. */
export function hullOf(type: ShipType, by?: Builder): { slots: number; initiative: number; energy: number; computer: number } {
  const c = SHIP_CLASSES[type];
  const own = by ? speciesOf(by).hulls[type] : undefined;
  return { slots: own?.slots ?? c.slots, initiative: own?.initiative ?? c.baseInitiative, energy: own?.energy ?? c.baseEnergy, computer: own?.computer ?? 0 };
}

/** The designs a species starts with. */
export function startingBlueprints(by?: Builder): Blueprints {
  const own = by ? speciesOf(by).hulls : {};
  return Object.fromEntries(SHIP_TYPES.map((t) => [t, [...(own[t]?.blueprint ?? STARTING_BLUEPRINTS[t])]])) as Blueprints;
}

export function blueprintStats(type: ShipType, blueprint: Blueprint, by?: Builder): ShipStats {
  const stats = statsOf(blueprint, hullOf(type, by));
  // In older games the Quantum Computer also quickened the ship.
  if (by && speciesOf(by).edition === 1) stats.initiative += blueprint.filter((id) => id === 'quantum').length;
  return stats;
}

/** Why a blueprint can't be used, or null if it's fine. */
export function blueprintProblem(type: ShipType, blueprint: Blueprint, techs: readonly string[], ancientParts: readonly string[] = [], by?: Builder): string | null {
  const c = SHIP_CLASSES[type];
  const { slots } = hullOf(type, by);
  // One space outside the grid, only for parts that go there.
  if (blueprint.length < slots || blueprint.length > slots + 1) return `${c.name} has ${slots} slots.`;
  for (const [i, id] of blueprint.entries()) {
    if (id === null) continue;
    const p = PARTS[id];
    if (!p) return 'Unknown ship part.';
    if (!!p.external !== i >= slots) return p.external ? `${p.name} goes outside the slots.` : `${c.name} has ${slots} slots.`;
    if (p.tech && !techs.includes(p.tech)) return `${p.name} needs research first.`;
    if (p.ancient && !ancientParts.includes(p.id)) return `${p.name} has to be found on a discovery tile.`;
    if (type === 'starbase' && p.move) return 'Starbases can\'t have a drive.';
  }
  const s = blueprintStats(type, blueprint, by);
  if (s.energy < 0) return `${c.name} needs ${-s.energy} more energy: add a core or remove parts.`;
  if (s.move <= 0 && type !== 'starbase') return `${c.name} needs a drive.`;
  return null;
}

/** Each ancient part can be fitted once per copy found, across all your designs. */
export function ancientPartsProblem(blueprints: Blueprints, ancientParts: readonly string[]): string | null {
  const used = new Map<string, number>();
  for (const t of SHIP_TYPES) for (const id of blueprints[t]) if (id && PARTS[id]?.ancient) used.set(id, (used.get(id) ?? 0) + 1);
  for (const [id, n] of used) {
    const owned = ancientParts.filter((x) => x === id).length;
    if (n > owned) return `You found ${owned} ${PARTS[id]!.name}${owned === 1 ? '' : 's'}: it fits on ${owned === 1 ? 'one design' : `${owned} designs`}.`;
  }
  return null;
}

// ---- Non-player ships ----------------------------------------------------------------

export const NPC_KINDS = ['ancient', 'guardian', 'gcds'] as const;
export type NpcKind = (typeof NPC_KINDS)[number];

export const NPC_STATS: Record<NpcKind, ShipStats & { name: string; bounty: number }> = {
  ancient: { name: 'Ancient', initiative: 2, move: 0, hull: 1, computer: 1, shield: 0, cannons: [1, 1], missiles: [], repair: 0, jump: false, energy: 0, bounty: 1 },
  guardian: { name: 'Guardian', initiative: 3, move: 0, hull: 2, computer: 2, shield: 0, cannons: [1, 1, 1], missiles: [], repair: 0, jump: false, energy: 0, bounty: 2 },
  gcds: { name: 'Center Defense', initiative: 0, move: 0, hull: 7, computer: 2, shield: 0, cannons: [1, 1, 1, 1], missiles: [], repair: 0, jump: false, energy: 0, bounty: 3 },
};

/** Older games keep the weaker Center Defense they started with. */
export function npcStats(kind: NpcKind, edition: 1 | 2 = 2): (typeof NPC_STATS)[NpcKind] {
  return kind === 'gcds' && edition === 1 ? { ...NPC_STATS.gcds, computer: 1 } : NPC_STATS[kind];
}

export function isNpc(owner: string): owner is NpcKind {
  return (NPC_KINDS as readonly string[]).includes(owner);
}
