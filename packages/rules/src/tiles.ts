import type { NpcKind } from './ships.js';
import type { Planet, Resource, Ring } from './types.js';

/**
 * Sector tiles. What is on them follows Eclipse: Second Dawn: the inner rings are
 * better connected, the outer ring is sparse.
 *
 * Compact spec per tile: [id, vp, wormholes, planets]
 * - wormholes: six 0/1 flags in HEX_DIRECTIONS order (E, NE, NW, W, SW, SE) before rotation
 * - planets: m = money, s = science, x = materials, w = wild; uppercase = advanced
 * - extras (optional): A = Ancient, G = Guardian, C = Center Defense (they must be beaten to take the sector);
 *   d = a discovery tile; r = a relic, which pays out with the Relic Key tech.
 */
type Spec = readonly [id: string, vp: number, wormholes: string, planets: string, guards?: string];

export interface TileDef {
  id: string;
  ring: Ring | 'home' | 'center';
  vp: number;
  wormholes: boolean[];
  planets: Omit<Planet, 'cube'>[];
  /** Non-player ships that start on this tile. */
  guards: NpcKind[];
  discovery: boolean;
  relic: boolean;
}

const RING_1: Spec[] = [
  ['i1', 2, '011111', 'mxX', 'Ad'],
  ['i2', 2, '101101', 'ss'],
  ['i3', 2, '111011', 'ms'],
  ['i4', 2, '110110', 'msMS', 'AAd'],
  ['i5', 2, '110111', 'msX', 'Ad'],
  ['i6', 2, '111100', 'sx'],
  ['i7', 3, '111101', 'mSX', 'r'],
  ['i8', 2, '110110', 'swM', 'Ad'],
  ['i9', 4, '011111', 'mx', 'AAdr'],
  ['i10', 2, '101110', 'MW', 'd'],
];

const RING_2: Spec[] = [
  ['m1', 1, '010101', 'mx'],
  ['m2', 2, '010101', 'sS', 'r'],
  ['m3', 2, '110101', 'sxM', 'AAd'],
  ['m4', 2, '110101', 'wMX', 'Adr'],
  ['m5', 1, '001110', 'mMS', 'r'],
  ['m6', 1, '011101', 'x', 'd'],
  ['m7', 2, '110100', '', 'd'],
  ['m8', 2, '101101', '', 'd'],
  ['m9', 1, '110101', 'ms'],
  ['m10', 1, '100101', 'mx'],
  ['m11', 1, '111100', 'mwX', 'Ad'],
  ['m12', 2, '111011', 'sXW', 'Ad'],
];

const RING_3: Spec[] = [
  ['o1', 2, '101100', 'msX', 'AAdr'],
  ['o2', 2, '100110', 'xMS', 'Adr'],
  ['o3', 2, '000101', 'wMS', 'Adr'],
  ['o4', 2, '100100', 'xM'],
  ['o5', 1, '110100', 'sx', 'Ad'],
  ['o6', 1, '010100', 'mx'],
  ['o7', 2, '101100', 'mS'],
  ['o8', 2, '001101', 'sX'],
  ['o9', 2, '100101', 'mS'],
  ['o10', 1, '100100', 'sx'],
  ['o11', 1, '101100', 'x', 'd'],
  ['o12', 1, '110100', 'x', 'd'],
  ['o13', 1, '100100', 'w', 'd'],
  ['o14', 1, '001110', 'w', 'd'],
  ['o15', 1, '100101', '', 'd'],
  ['o16', 1, '110100', '', 'd'],
  ['o17', 2, '000110', 'mM'],
  ['o18', 1, '001100', 'wX'],
];

/** Placed face up where nobody lives, each with a Guardian. */
const GUARDED: Spec[] = [
  ['g1', 2, '110110', 'msX', 'Gdr'],
  ['g2', 2, '110110', 'mxS', 'Gdr'],
  ['g3', 2, '110110', 'mxX', 'Gdr'],
  ['g4', 2, '110110', 'msS', 'Gdr'],
];

const HOMES: Spec[] = [
  ['home-terran', 3, '110110', 'msxMS', 'r'],
  ['home-vael', 3, '110110', 'msMS', 'r'],
  ['home-hydrel', 3, '110110', 'mSX', 'r'],
  ['home-sylvan', 3, '110110', 'sx', 'r'],
  ['home-draco', 3, '110110', 'msX', 'r'],
  ['home-mechanon', 3, '110110', 'msMX', 'r'],
  ['home-kharr', 3, '110110', 'sxMX', 'r'],
];

const CENTER: Spec = ['core', 4, '111111', 'mmsxSX', 'Cdr'];

// The first tile set, for games started with it.
const CLASSIC_RING_1: Spec[] = [
  ['101', 4, '111011', 'msX', 'G'],
  ['102', 3, '110111', 'sxM', 'd'],
  ['103', 3, '101111', 'mwS'],
  ['104', 4, '111101', 'xxS', 'G'],
  ['105', 3, '011111', 'msx'],
  ['106', 3, '111110', 'smW', 'd'],
  ['107', 4, '110111', 'wX', 'G'],
  ['108', 3, '111011', 'mmS'],
];

const CLASSIC_RING_2: Spec[] = [
  ['201', 2, '101101', 'ms'],
  ['202', 3, '110110', 'xS', 'A'],
  ['203', 2, '011011', 'sx'],
  ['204', 2, '111001', 'mX', 'd'],
  ['205', 3, '100111', 'w', 'AA'],
  ['206', 2, '110101', 'mx'],
  ['207', 2, '101011', 'sM', 'd'],
  ['208', 3, '011101', 'wm', 'A'],
  ['209', 2, '111010', 'x', 'd'],
  ['210', 2, '010111', 'ms'],
  ['211', 3, '101110', 'sW', 'A'],
];

const CLASSIC_RING_3: Spec[] = [
  ['301', 1, '100101', 'm'],
  ['302', 2, '101100', 's', 'A'],
  ['303', 1, '110100', 'x'],
  ['304', 1, '011010', 'mS'],
  ['305', 2, '100110', '', 'd'],
  ['306', 1, '101010', 'sx'],
  ['307', 1, '010101', 'M'],
  ['308', 2, '110010', 'w', 'A'],
  ['309', 1, '001101', 'ms'],
  ['310', 1, '100011', 'X'],
  ['311', 2, '011100', 'm', 'd'],
  ['312', 1, '101001', 's'],
  ['313', 1, '110001', 'xm'],
  ['314', 2, '010110', '', 'A'],
  ['315', 1, '001011', 'w'],
  ['316', 1, '100101', 'sS'],
  ['317', 2, '111000', 'x', 'd'],
  ['318', 1, '010011', 'mx'],
];

const CLASSIC_HOME: Spec = ['home', 3, '111111', 'msxM'];
const CLASSIC_CENTER: Spec = ['center', 4, '111111', 'wsm', 'C'];

const PLANET_CODES: Record<string, Resource | 'wild'> = { m: 'money', s: 'science', x: 'materials', w: 'wild' };

function build(spec: Spec, ring: TileDef['ring']): TileDef {
  const [id, vp, wormholes, planets, guards = ''] = spec;
  return {
    id,
    ring,
    vp,
    wormholes: [...wormholes].map((c) => c === '1'),
    planets: [...planets].map((c) => ({
      type: PLANET_CODES[c.toLowerCase()] ?? 'wild',
      advanced: c !== c.toLowerCase(),
    })),
    guards: [...guards].filter((c) => c !== 'd' && c !== 'r').map((c): NpcKind => (c === 'G' ? 'guardian' : c === 'C' ? 'gcds' : 'ancient')),
    // In the first tile set every marked tile held a discovery.
    discovery: /^\d|^center$/.test(id) ? guards.length > 0 : guards.includes('d'),
    relic: guards.includes('r'),
  };
}

export const TILES: Record<string, TileDef> = Object.fromEntries(
  [
    ...RING_1.map((s) => build(s, 1)),
    ...RING_2.map((s) => build(s, 2)),
    ...RING_3.map((s) => build(s, 3)),
    ...GUARDED.map((s) => build(s, 2)),
    ...HOMES.map((s) => build(s, 'home')),
    build(CENTER, 'center'),
    ...CLASSIC_RING_1.map((s) => build(s, 1)),
    ...CLASSIC_RING_2.map((s) => build(s, 2)),
    ...CLASSIC_RING_3.map((s) => build(s, 3)),
    build(CLASSIC_HOME, 'home'),
    build(CLASSIC_CENTER, 'center'),
  ].map((t) => [t.id, t]),
);

export const RING_TILE_IDS: Record<Ring, string[]> = {
  1: RING_1.map((s) => s[0]),
  2: RING_2.map((s) => s[0]),
  3: RING_3.map((s) => s[0]),
};

/** Outer sectors in play, by player count: the rest stay in the box. */
export const OUTER_SECTORS: Record<number, number> = { 2: 5, 3: 8, 4: 14 };
export const GUARDED_TILE_IDS = GUARDED.map((s) => s[0]);

export function tile(id: string): TileDef {
  const t = TILES[id];
  if (!t) throw new Error(`Unknown tile ${id}`);
  return t;
}

/** Wormholes after turning the tile `rotation` steps clockwise. */
export function rotatedWormholes(tileId: string, rotation: number): boolean[] {
  const w = tile(tileId).wormholes;
  return w.map((_, d) => w[(((d - rotation) % 6) + 6) % 6] as boolean);
}
