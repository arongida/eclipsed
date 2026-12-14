import type { Planet, Resource, Ring } from './types.js';

/**
 * Sector tiles. This is our own tile set, in the spirit of Eclipse: inner rings
 * are richer and better connected, the outer ring is sparse.
 *
 * Compact spec per tile: [id, vp, wormholes, planets]
 * - wormholes: six 0/1 flags in HEX_DIRECTIONS order (E, NE, NW, W, SW, SE) before rotation
 * - planets: m = money, s = science, x = materials, w = wild; uppercase = advanced
 */
type Spec = readonly [id: string, vp: number, wormholes: string, planets: string];

export interface TileDef {
  id: string;
  ring: Ring | 'home' | 'center';
  vp: number;
  wormholes: boolean[];
  planets: Omit<Planet, 'cube'>[];
}

const RING_1: Spec[] = [
  ['101', 4, '111011', 'msX'],
  ['102', 3, '110111', 'sxM'],
  ['103', 3, '101111', 'mwS'],
  ['104', 4, '111101', 'xxS'],
  ['105', 3, '011111', 'msx'],
  ['106', 3, '111110', 'smW'],
  ['107', 4, '110111', 'wX'],
  ['108', 3, '111011', 'mmS'],
];

const RING_2: Spec[] = [
  ['201', 2, '101101', 'ms'],
  ['202', 3, '110110', 'xS'],
  ['203', 2, '011011', 'sx'],
  ['204', 2, '111001', 'mX'],
  ['205', 3, '100111', 'w'],
  ['206', 2, '110101', 'mx'],
  ['207', 2, '101011', 'sM'],
  ['208', 3, '011101', 'wm'],
  ['209', 2, '111010', 'x'],
  ['210', 2, '010111', 'ms'],
  ['211', 3, '101110', 'sW'],
];

const RING_3: Spec[] = [
  ['301', 1, '100101', 'm'],
  ['302', 2, '101100', 's'],
  ['303', 1, '110100', 'x'],
  ['304', 1, '011010', 'mS'],
  ['305', 2, '100110', ''],
  ['306', 1, '101010', 'sx'],
  ['307', 1, '010101', 'M'],
  ['308', 2, '110010', 'w'],
  ['309', 1, '001101', 'ms'],
  ['310', 1, '100011', 'X'],
  ['311', 2, '011100', 'm'],
  ['312', 1, '101001', 's'],
  ['313', 1, '110001', 'xm'],
  ['314', 2, '010110', ''],
  ['315', 1, '001011', 'w'],
  ['316', 1, '100101', 'sS'],
  ['317', 2, '111000', 'x'],
  ['318', 1, '010011', 'mx'],
];

const HOME: Spec = ['home', 3, '111111', 'msxM'];
const CENTER: Spec = ['center', 4, '111111', ''];

const PLANET_CODES: Record<string, Resource | 'wild'> = { m: 'money', s: 'science', x: 'materials', w: 'wild' };

function build(spec: Spec, ring: TileDef['ring']): TileDef {
  const [id, vp, wormholes, planets] = spec;
  return {
    id,
    ring,
    vp,
    wormholes: [...wormholes].map((c) => c === '1'),
    planets: [...planets].map((c) => ({
      type: PLANET_CODES[c.toLowerCase()] ?? 'wild',
      advanced: c !== c.toLowerCase(),
    })),
  };
}

export const TILES: Record<string, TileDef> = Object.fromEntries(
  [
    ...RING_1.map((s) => build(s, 1)),
    ...RING_2.map((s) => build(s, 2)),
    ...RING_3.map((s) => build(s, 3)),
    build(HOME, 'home'),
    build(CENTER, 'center'),
  ].map((t) => [t.id, t]),
);

export const RING_TILE_IDS: Record<Ring, string[]> = {
  1: RING_1.map((s) => s[0]),
  2: RING_2.map((s) => s[0]),
  3: RING_3.map((s) => s[0]),
};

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
