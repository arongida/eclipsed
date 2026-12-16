import { HEX_DIRECTIONS, hexDistance, hexEquals, type Hex } from './hex.js';
import { rotatedWormholes } from './tiles.js';
import { MAP_RADIUS, type GameState, type Ring, type Sector } from './types.js';

type Board = Pick<GameState, 'sectors'>;

const ORIGIN: Hex = { q: 0, r: 0 };

export function sectorAt(board: Board, h: Hex): Sector | undefined {
  return board.sectors.find((s) => hexEquals(s, h));
}

export function ringOf(h: Hex): Ring {
  const d = hexDistance(h, ORIGIN);
  return d <= 1 ? 1 : d === 2 ? 2 : 3;
}

/** Index into HEX_DIRECTIONS of the step from `a` to its neighbour `b`, or -1. */
export function directionTo(a: Hex, b: Hex): number {
  return HEX_DIRECTIONS.findIndex((d) => a.q + d.q === b.q && a.r + d.r === b.r);
}

/** Two neighbouring sectors are connected when both have a wormhole on their shared edge. */
export function wormholeConnected(a: Sector, b: Sector): boolean {
  const d = directionTo(a, b);
  return d >= 0 && !!a.wormholes[d] && !!b.wormholes[(d + 3) % 6];
}

export function controlledBy(board: Board, playerId: string): Sector[] {
  return board.sectors.filter((s) => s.owner === playerId);
}

/**
 * Empty zones you can explore: next to a sector you control whose wormhole faces the zone.
 * A new tile can be turned to match, but your sector can't, so a zone with no wormhole
 * of yours facing it could never be connected: exploring it would always end in a discard.
 * (Ships will count too from step 4, and a Wormhole Generator tech could relax this.)
 */
export function explorableZones(board: Board, playerId: string): Hex[] {
  const seen = new Set<string>();
  const out: Hex[] = [];
  for (const s of controlledBy(board, playerId)) {
    HEX_DIRECTIONS.forEach((dir, d) => {
      if (!s.wormholes[d]) return;
      const n = { q: s.q + dir.q, r: s.r + dir.r };
      const key = `${n.q},${n.r}`;
      if (seen.has(key) || hexDistance(n, ORIGIN) > MAP_RADIUS || sectorAt(board, n)) return;
      seen.add(key);
      out.push(n);
    });
  }
  return out;
}

/** Rotations of `tileId` at `zone` that connect a wormhole to a sector `playerId` controls. */
export function validRotations(board: Board, playerId: string, zone: Hex, tileId: string): number[] {
  const out: number[] = [];
  for (let rotation = 0; rotation < 6; rotation++) {
    const w = rotatedWormholes(tileId, rotation);
    const ok = HEX_DIRECTIONS.some((dir, d) => {
      const n = sectorAt(board, { q: zone.q + dir.q, r: zone.r + dir.r });
      return !!n && n.owner === playerId && w[d] && n.wormholes[(d + 3) % 6];
    });
    if (ok) out.push(rotation);
  }
  return out;
}

/** Uncontrolled sectors you could move an influence disc to. */
export function influenceTargets(board: Board, playerId: string): Sector[] {
  const mine = controlledBy(board, playerId);
  return board.sectors.filter(
    (s) => s.owner === null && !s.guarded && mine.some((m) => wormholeConnected(m, s)),
  );
}
