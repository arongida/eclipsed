/**
 * Discovery tiles: face-down rewards waiting on some sectors. The explorer takes one from an
 * unguarded sector right away; on a guarded sector it goes to whoever controls it once the
 * guards are beaten. Each tile is used for its reward, or kept face down for 2 VP.
 * Our own list and numbers.
 */

export type DiscoveryReward =
  | { kind: 'resource'; resource: 'money' | 'science' | 'materials'; amount: number }
  | { kind: 'tech' }
  | { kind: 'cruiser' }
  | { kind: 'part'; part: string }
  | { kind: 'structure'; structure: 'orbital' | 'monolith' };

export interface DiscoveryDef {
  id: string;
  name: string;
  text: string;
  reward: DiscoveryReward;
  copies: number;
}

export const DISCOVERY_VP = 2;

const D = (d: DiscoveryDef) => d;

export const DISCOVERIES: Record<string, DiscoveryDef> = Object.fromEntries(
  [
    D({ id: 'cache-money', name: 'Trade Cache', text: '+7 money', reward: { kind: 'resource', resource: 'money', amount: 7 }, copies: 3 }),
    D({ id: 'cache-science', name: 'Data Archive', text: '+5 science', reward: { kind: 'resource', resource: 'science', amount: 5 }, copies: 3 }),
    D({ id: 'cache-materials', name: 'Ore Hoard', text: '+6 materials', reward: { kind: 'resource', resource: 'materials', amount: 6 }, copies: 3 }),
    D({ id: 'ancient-tech', name: 'Ancient Library', text: 'Free tech: the cheapest one on the market you do not have', reward: { kind: 'tech' }, copies: 3 }),
    D({ id: 'derelict', name: 'Derelict Cruiser', text: 'A free Cruiser in this sector (or your home)', reward: { kind: 'cruiser' }, copies: 2 }),
    D({ id: 'axion', name: 'Axion Computer', text: 'Ship part: +3 to hit, no energy', reward: { kind: 'part', part: 'axion' }, copies: 1 }),
    D({ id: 'hypergrid', name: 'Hypergrid Core', text: 'Ship part: +11 energy', reward: { kind: 'part', part: 'hypergrid' }, copies: 1 }),
    D({ id: 'shard-hull', name: 'Shard Hull', text: 'Ship part: +3 hull, no energy', reward: { kind: 'part', part: 'shard-hull' }, copies: 1 }),
    D({ id: 'conifold', name: 'Conifold Field', text: 'Ship part: shield −3', reward: { kind: 'part', part: 'conifold' }, copies: 1 }),
    D({ id: 'orbital', name: 'Ancient Orbital', text: 'An Orbital in this sector: one more population square', reward: { kind: 'structure', structure: 'orbital' }, copies: 2 }),
    D({ id: 'monolith', name: 'Ancient Monolith', text: 'A Monolith in this sector: 3 VP at the end', reward: { kind: 'structure', structure: 'monolith' }, copies: 2 }),
  ].map((d) => [d.id, d]),
);

export function allDiscoveryTiles(): string[] {
  return Object.values(DISCOVERIES).flatMap((d) => Array.from({ length: d.copies }, () => d.id));
}

/** Structures: built with the matching tech, or found. */
export const STRUCTURES = {
  orbital: { name: 'Orbital', cost: 4, tech: 'orbital-tech' },
  monolith: { name: 'Monolith', cost: 10, tech: 'monolith-tech' },
} as const;
export type StructureKind = keyof typeof STRUCTURES;
export const MONOLITH_VP = 3;
