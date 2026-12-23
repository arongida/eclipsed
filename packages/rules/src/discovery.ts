/**
 * Discovery tiles: face-down rewards waiting on some sectors. The explorer takes one from an
 * unguarded sector right away; on a guarded sector it goes to whoever controls it once the
 * guards are beaten. Each tile is used for its reward, or kept face down for 2 VP.
 * Our own names; the rewards follow Eclipse: Second Dawn.
 */

import { speciesOf, type SpeciesId } from './species.js';

export type DiscoveryReward =
  | { kind: 'resource'; resource: 'money' | 'science' | 'materials'; amount: number }
  | { kind: 'supplies'; money: number; science: number; materials: number }
  | { kind: 'tech' }
  | { kind: 'cruiser' }
  | { kind: 'part'; part: string }
  | { kind: 'structure'; structure: 'orbital' | 'monolith'; materials?: number };

export interface DiscoveryDef {
  id: string;
  name: string;
  text: string;
  reward: DiscoveryReward;
  copies: number;
  /** Copies in games started before the rules matched Second Dawn. */
  classic?: number;
}

export const DISCOVERY_VP = 2;

const D = (d: DiscoveryDef) => d;

export const DISCOVERIES: Record<string, DiscoveryDef> = Object.fromEntries(
  [
    D({ id: 'cache-money', name: 'Trade Cache', text: '+7 money', reward: { kind: 'resource', resource: 'money', amount: 7 }, copies: 0, classic: 3 }),
    D({ id: 'cache-science', name: 'Data Archive', text: '+5 science', reward: { kind: 'resource', resource: 'science', amount: 5 }, copies: 3, classic: 3 }),
    D({ id: 'cache-materials', name: 'Ore Hoard', text: '+6 materials', reward: { kind: 'resource', resource: 'materials', amount: 6 }, copies: 3, classic: 3 }),
    D({ id: 'ancient-tech', name: 'Ancient Library', text: 'Free tech: the cheapest one on the market you do not have', reward: { kind: 'tech' }, copies: 3, classic: 3 }),
    D({ id: 'derelict', name: 'Derelict Cruiser', text: 'A free Cruiser in this sector (or your home)', reward: { kind: 'cruiser' }, copies: 3, classic: 2 }),
    D({ id: 'axion', name: 'Axion Computer', text: 'Ship part: +3 to hit, no energy', reward: { kind: 'part', part: 'axion' }, copies: 0, classic: 1 }),
    D({ id: 'hypergrid', name: 'Hypergrid Core', text: 'Ship part: +11 energy', reward: { kind: 'part', part: 'hypergrid' }, copies: 1, classic: 1 }),
    D({ id: 'shard-hull', name: 'Shard Hull', text: 'Ship part: +3 hull, no energy', reward: { kind: 'part', part: 'shard-hull' }, copies: 1, classic: 1 }),
    D({ id: 'conifold', name: 'Conifold Field', text: 'Ship part: shield −3', reward: { kind: 'part', part: 'conifold' }, copies: 0, classic: 1 }),
    D({ id: 'orbital', name: 'Ancient Orbital', text: 'An Orbital in this sector: one more population square', reward: { kind: 'structure', structure: 'orbital' }, copies: 0, classic: 2 }),
    D({ id: 'monolith', name: 'Ancient Monolith', text: 'A Monolith in this sector: 3 VP at the end', reward: { kind: 'structure', structure: 'monolith' }, copies: 1, classic: 2 }),
    D({ id: 'cache-credits', name: 'Trade Cache', text: '+8 money', reward: { kind: 'resource', resource: 'money', amount: 8 }, copies: 3 }),
    D({ id: 'supplies', name: 'Supply Drop', text: '+3 money, +2 science, +2 materials', reward: { kind: 'supplies', money: 3, science: 2, materials: 2 }, copies: 2 }),
    D({ id: 'orbital-kit', name: 'Ancient Orbital', text: 'An Orbital in this sector, and +2 materials', reward: { kind: 'structure', structure: 'orbital', materials: 2 }, copies: 2 }),
    D({ id: 'foresight', name: 'Foresight Computer', text: 'Ship part: +2 to hit and +1 initiative, no energy', reward: { kind: 'part', part: 'foresight' }, copies: 1 }),
    D({ id: 'graviton-lance', name: 'Graviton Lance', text: 'Ship part: a cannon dealing 3 damage for 1 energy', reward: { kind: 'part', part: 'graviton-lance' }, copies: 1 }),
    D({ id: 'pulse-laser', name: 'Pulse Laser', text: 'Ship part: a 1-damage cannon with +3 initiative, no energy', reward: { kind: 'part', part: 'pulse-laser' }, copies: 1 }),
    D({ id: 'laser-turret', name: 'Laser Turret', text: 'Ship part: 2 dice of 1 damage, no energy', reward: { kind: 'part', part: 'laser-turret' }, copies: 1 }),
    D({ id: 'plasma-turret', name: 'Plasma Turret', text: 'Ship part: 2 dice of 2 damage for 3 energy', reward: { kind: 'part', part: 'plasma-turret' }, copies: 1 }),
    D({ id: 'laser-missile', name: 'Laser Missiles', text: 'Ship part: 3 missiles of 1 damage, no energy', reward: { kind: 'part', part: 'laser-missile' }, copies: 1 }),
    D({ id: 'graviton-missile', name: 'Graviton Missile', text: 'Ship part: a missile of 3 damage, +1 initiative, no energy', reward: { kind: 'part', part: 'graviton-missile' }, copies: 1 }),
    D({ id: 'disruptor-missile', name: 'Disruptor Missile', text: 'Ship part: a missile of 4 damage, no energy', reward: { kind: 'part', part: 'disruptor-missile' }, copies: 1 }),
    D({ id: 'fold-drive', name: 'Fold Drive', text: 'Ship part: move 4, +2 initiative', reward: { kind: 'part', part: 'fold-drive' }, copies: 1 }),
    D({ id: 'blink-drive', name: 'Blink Drive', text: 'Ship part: move 1; once per move, no wormhole needed', reward: { kind: 'part', part: 'blink-drive' }, copies: 1 }),
    D({ id: 'dynamo-drive', name: 'Dynamo Drive', text: 'Ship part: move 2 and +2 energy', reward: { kind: 'part', part: 'dynamo-drive' }, copies: 1 }),
    D({ id: 'flux-field', name: 'Flux Field', text: 'Ship part: shield −3, +1 initiative', reward: { kind: 'part', part: 'flux-field' }, copies: 1 }),
    D({ id: 'mirror-field', name: 'Mirror Field', text: 'Ship part: shield −2 and +2 energy', reward: { kind: 'part', part: 'mirror-field' }, copies: 1 }),
    D({ id: 'living-field', name: 'Living Field', text: 'Ship part: shield −1, +1 initiative, mends 1 damage every round', reward: { kind: 'part', part: 'living-field' }, copies: 1 }),
    D({ id: 'pocket-star', name: 'Pocket Star', text: 'Ship part: +2 energy and +1 initiative, outside the slots', reward: { kind: 'part', part: 'pocket-star' }, copies: 1 }),
  ].map((d) => [d.id, d]),
);

export function allDiscoveryTiles(edition: 1 | 2 = 2): string[] {
  return Object.values(DISCOVERIES).flatMap((d) => Array.from({ length: edition === 1 ? (d.classic ?? 0) : d.copies }, () => d.id));
}

/** Structures: built with the matching tech, or found. */
export const STRUCTURES = {
  orbital: { name: 'Orbital', cost: 4, tech: 'orbital-tech' },
  monolith: { name: 'Monolith', cost: 10, tech: 'monolith-tech' },
} as const;
export type StructureKind = keyof typeof STRUCTURES;

export function structureCost(p: { species?: SpeciesId }, kind: StructureKind): number {
  return speciesOf(p).structureCosts[kind];
}
export const MONOLITH_VP = 3;
