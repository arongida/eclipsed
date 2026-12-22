import { HEX_DIRECTIONS, hexDistance, hexEquals, type Hex } from './hex.js';
import { rotatedWormholes } from './tiles.js';
import { speciesOf } from './species.js';
import { MAP_RADIUS, type GameState, type Player, type Ring, type Sector, type Ship } from './types.js';

type Board = Pick<GameState, 'sectors'> & { ships?: Ship[]; players?: (Pick<Player, 'id' | 'species'> & Partial<Pick<Player, 'techs'>>)[] };

/** Two sides that won't fight: the same owner, or Ancients and a species allied with them. */
export function friendly(board: { players?: Pick<Player, 'id' | 'species'>[] }, a: string, b: string): boolean {
  if (a === b) return true;
  const allied = (p: string, q: string) => q === 'ancient' && speciesOf(board.players?.find((x) => x.id === p)).ancientAllies;
  return allied(a, b) || allied(b, a);
}

const ORIGIN: Hex = { q: 0, r: 0 };

export function sectorAt(board: Pick<GameState, 'sectors'>, h: Hex): Sector | undefined {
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

/** Sectors reachable in one step through a wormhole connection. */
export function connectedNeighbors(board: Pick<GameState, 'sectors'>, s: Sector): Sector[] {
  const out: Sector[] = [];
  for (const dir of HEX_DIRECTIONS) {
    const n = sectorAt(board, { q: s.q + dir.q, r: s.r + dir.r });
    if (n && wormholeConnected(s, n)) out.push(n);
  }
  return out;
}

export function controlledBy(board: Pick<GameState, 'sectors'>, playerId: string): Sector[] {
  return board.sectors.filter((s) => s.owner === playerId);
}

export function shipsAt(board: Board, h: Hex): Ship[] {
  return (board.ships ?? []).filter((s) => s.q === h.q && s.r === h.r);
}

/** Ships in the sector that aren't yours: other players' and non-player ships. */
export function hostileShipsAt(board: Board, h: Hex, playerId: string): Ship[] {
  return shipsAt(board, h).filter((s) => !friendly(board, playerId, s.owner));
}

/**
 * Ships of yours in this sector that are free to leave. Each hostile ship pins one of
 * yours; only the ones beyond that can move away.
 */
export function unpinnedCount(board: Board, h: Hex, playerId: string): number {
  const mine = shipsAt(board, h).filter((s) => s.owner === playerId).length;
  // Each enemy ship pins one of yours; with Phase Cloak it takes two of them.
  const cloaked = board.players?.find((p) => p.id === playerId)?.techs?.includes('phase-cloak');
  const pinned = Math.floor(hostileShipsAt(board, h, playerId).length / (cloaked ? 2 : 1));
  return Math.max(0, mine - pinned);
}

/** You reach out from a sector you control, or one with an unpinned ship of yours. */
export function hasPresence(board: Board, s: Sector, playerId: string): boolean {
  return s.owner === playerId || unpinnedCount(board, s, playerId) > 0;
}

export function presenceSectors(board: Board, playerId: string): Sector[] {
  return board.sectors.filter((s) => hasPresence(board, s, playerId));
}

/**
 * Empty zones you can explore: next to a sector where you have presence and whose
 * wormhole faces the zone. A new tile can be turned to match, but your sector can't,
 * so a zone with no wormhole of yours facing it could never be connected.
 */
export function explorableZones(board: Board, playerId: string): Hex[] {
  const seen = new Set<string>();
  const out: Hex[] = [];
  for (const s of presenceSectors(board, playerId)) {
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

/** Rotations of `tileId` at `zone` that connect a wormhole to a sector where `playerId` has presence. */
export function validRotations(board: Board, playerId: string, zone: Hex, tileId: string): number[] {
  const out: number[] = [];
  for (let rotation = 0; rotation < 6; rotation++) {
    const w = rotatedWormholes(tileId, rotation);
    const ok = HEX_DIRECTIONS.some((dir, d) => {
      const n = sectorAt(board, { q: zone.q + dir.q, r: zone.r + dir.r });
      return !!n && hasPresence(board, n, playerId) && w[d] && n.wormholes[(d + 3) % 6];
    });
    if (ok) out.push(rotation);
  }
  return out;
}

/**
 * Uncontrolled sectors you could move an influence disc to: no hostile ships there, and
 * either holding a ship of yours, or connected by a wormhole to a sector where you have presence.
 */
export function influenceTargets(board: Board, playerId: string): Sector[] {
  const presence = presenceSectors(board, playerId);
  return board.sectors.filter((s) => {
    if (s.owner !== null || hostileShipsAt(board, s, playerId).length > 0) return false;
    if (shipsAt(board, s).some((x) => x.owner === playerId)) return true;
    return presence.some((m) => wormholeConnected(m, s));
  });
}

/**
 * Where one ship could end a move of up to `steps` jumps through wormholes. Entering a
 * sector with hostile ships ends the move there; nothing can pass through it.
 */
export function reachableSectors(board: Board, from: Hex, playerId: string, steps: number): Sector[] {
  const start = sectorAt(board, from);
  if (!start || steps <= 0) return [];
  const best = new Map<string, number>([[`${start.q},${start.r}`, 0]]);
  const out: Sector[] = [];
  let frontier: Sector[] = [start];
  for (let d = 1; d <= steps; d++) {
    const next: Sector[] = [];
    for (const s of frontier) {
      for (const n of connectedNeighbors(board, s)) {
        const key = `${n.q},${n.r}`;
        if (best.has(key)) continue;
        best.set(key, d);
        out.push(n);
        if (hostileShipsAt(board, n, playerId).length === 0) next.push(n);
      }
    }
    frontier = next;
  }
  return out;
}

/** Shortest wormhole path for one ship from `from` to `to`, following the same stopping rules, or null. */
export function findPath(board: Board, from: Hex, to: Hex, playerId: string, steps: number): Hex[] | null {
  const start = sectorAt(board, from);
  if (!start) return null;
  const prev = new Map<string, string>();
  const key = (h: Hex) => `${h.q},${h.r}`;
  const seen = new Set([key(start)]);
  let frontier: Sector[] = [start];
  for (let d = 1; d <= steps && frontier.length; d++) {
    const next: Sector[] = [];
    for (const s of frontier) {
      for (const n of connectedNeighbors(board, s)) {
        if (seen.has(key(n))) continue;
        seen.add(key(n));
        prev.set(key(n), key(s));
        if (n.q === to.q && n.r === to.r) {
          const path: Hex[] = [];
          let k: string | undefined = key(n);
          while (k && k !== key(start)) {
            const [q, r] = k.split(',').map(Number) as [number, number];
            path.unshift({ q, r });
            k = prev.get(k);
          }
          return path;
        }
        if (hostileShipsAt(board, n, playerId).length === 0) next.push(n);
      }
    }
    frontier = next;
  }
  return null;
}
