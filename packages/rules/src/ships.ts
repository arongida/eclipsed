/**
 * Ship parts, ship types and blueprints. Our own names and numbers, in the spirit of Eclipse:
 * cannons roll dice, computers make hits easier, shields make them harder, hull soaks damage,
 * drives give movement and initiative, energy sources power everything.
 */

export const SHIP_TYPES = ['interceptor', 'cruiser', 'dreadnought'] as const;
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
  /** Damage per die; a cannon rolls one die per engagement round. */
  cannon?: number;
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
    P({ id: 'quantum', name: 'Quantum Computer', energy: -1, computer: 2, initiative: 1, tech: 'quantum' }),
    P({ id: 'deflector', name: 'Deflector', energy: 0, shield: 1, tech: 'deflector' }),
    P({ id: 'aegis', name: 'Aegis Shield', energy: -1, shield: 2, tech: 'aegis' }),
    P({ id: 'composite', name: 'Composite Hull', energy: 0, hull: 2, tech: 'composite' }),
    P({ id: 'fusion', name: 'Fusion Core', energy: 6, tech: 'fusion' }),
    P({ id: 'warp-drive', name: 'Warp Drive', energy: -2, move: 2, initiative: 2, tech: 'warp-drive' }),
    P({ id: 'sentient-hull', name: 'Sentient Hull', energy: 0, hull: 1, computer: 1, tech: 'sentient-hull' }),
    // Found on discovery tiles.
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
};

export type Blueprint = (string | null)[];
export type Blueprints = Record<ShipType, Blueprint>;

export const STARTING_BLUEPRINTS: Blueprints = {
  interceptor: ['laser', 'fission', 'ion-drive', null],
  cruiser: ['laser', 'plating', 'targeting', 'fission', 'ion-drive', null],
  dreadnought: ['laser', 'laser', 'plating', 'plating', 'targeting', 'fission', 'ion-drive', null],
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
  energy: number;
}

export function statsOf(parts: (string | null)[], base: { initiative: number; energy: number }): ShipStats {
  const stats: ShipStats = { initiative: base.initiative, move: 0, hull: 0, computer: 0, shield: 0, cannons: [], energy: base.energy };
  for (const id of parts) {
    if (!id) continue;
    const p = PARTS[id];
    if (!p) continue;
    stats.initiative += p.initiative ?? 0;
    stats.move += p.move ?? 0;
    stats.hull += p.hull ?? 0;
    stats.computer += p.computer ?? 0;
    stats.shield += p.shield ?? 0;
    stats.energy += p.energy;
    if (p.cannon) stats.cannons.push(p.cannon);
  }
  return stats;
}

export function blueprintStats(type: ShipType, blueprint: Blueprint): ShipStats {
  const c = SHIP_CLASSES[type];
  return statsOf(blueprint, { initiative: c.baseInitiative, energy: c.baseEnergy });
}

/** Why a blueprint can't be used, or null if it's fine. */
export function blueprintProblem(type: ShipType, blueprint: Blueprint, techs: readonly string[], ancientParts: readonly string[] = []): string | null {
  const c = SHIP_CLASSES[type];
  if (blueprint.length !== c.slots) return `${c.name} has ${c.slots} slots.`;
  for (const id of blueprint) {
    if (id === null) continue;
    const p = PARTS[id];
    if (!p) return 'Unknown ship part.';
    if (p.tech && !techs.includes(p.tech)) return `${p.name} needs research first.`;
    if (p.ancient && !ancientParts.includes(p.id)) return `${p.name} has to be found on a discovery tile.`;
  }
  const s = blueprintStats(type, blueprint);
  if (s.energy < 0) return `${c.name} needs ${-s.energy} more energy: add a core or remove parts.`;
  if (s.move <= 0) return `${c.name} needs a drive.`;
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
  ancient: { name: 'Ancient', initiative: 2, move: 0, hull: 1, computer: 1, shield: 0, cannons: [1, 1], energy: 0, bounty: 1 },
  guardian: { name: 'Guardian', initiative: 3, move: 0, hull: 2, computer: 2, shield: 0, cannons: [1, 1, 1], energy: 0, bounty: 2 },
  gcds: { name: 'Center Defense', initiative: 0, move: 0, hull: 7, computer: 1, shield: 0, cannons: [1, 1, 1, 1], energy: 0, bounty: 3 },
};

export function isNpc(owner: string): owner is NpcKind {
  return (NPC_KINDS as readonly string[]).includes(owner);
}
