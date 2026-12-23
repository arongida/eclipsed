import { HEX_DIRECTIONS, hexDistance, hexEquals, type Hex } from './hex.js';
import { rotatedWormholes } from './tiles.js';
import { speciesOf } from './species.js';
import { MAP_RADIUS, type GameState, type Player, type Ring, type Sector, type Ship } from './types.js';

/** Reaching across an edge: a wormhole on both sides, or on either one with the Gate Engine. */
export function gateLinked(board: Board, a: Sector, b: Sector, playerId: string): boolean {
  if (wormholeConnected(a, b)) return true;
  const d = directionTo(a, b);
  return d >= 0 && hasGates(board, playerId) && (!!a.wormholes[d] || !!b.wormholes[(d + 3) % 6]);
}

function hasGates(board: Board, playerId: string): boolean {
  return !!board.players?.find((p) => p.id === playerId)?.techs?.includes('wormhole-generator');
}

/** Sectors one jump away for this player's ships and discs. */
export function neighborsFor(board: Board, s: Sector, playerId: string): Sector[] {
  return HEX_DIRECTIONS.map((d) => sectorAt(board, { q: s.q + d.q, r: s.r + d.r })).filter((n): n is Sector => !!n && gateLinked(board, s, n, playerId));
}

type Board = Pick<GameState, 'sectors'> & { edition?: 1 | 2; ships?: Ship[]; players?: (Pick<Player, 'id' | 'species'> & Partial<Pick<Player, 'techs'>>)[] };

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
  // Nothing slips away from the Center Defense.
  if (board.edition !== 1 && hostileShipsAt(board, h, playerId).some((x) => x.owner === 'gcds')) return 0;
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
  const gates = hasGates(board, playerId);
  for (const s of presenceSectors(board, playerId)) {
    HEX_DIRECTIONS.forEach((dir, d) => {
      if (!s.wormholes[d] && !gates) return;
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
  const gates = hasGates(board, playerId);
  for (let rotation = 0; rotation < 6; rotation++) {
    const w = rotatedWormholes(tileId, rotation);
    const ok = HEX_DIRECTIONS.some((dir, d) => {
      const n = sectorAt(board, { q: zone.q + dir.q, r: zone.r + dir.r });
      return !!n && hasPresence(board, n, playerId) && (gates ? w[d] || n.wormholes[(d + 3) % 6] : w[d] && n.wormholes[(d + 3) % 6]);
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
    return presence.some((m) => gateLinked(board, m, s, playerId));
  });
}

/**
 * Every way one ship could go: the shortest path to each sector within `steps` jumps.
 * Entering a sector with hostile ships ends the move there; nothing can pass through it.
 * With `jump` (a Blink Drive), one of the steps may cross an edge without a wormhole.
 */
function paths(board: Board, from: Hex, playerId: string, steps: number, jump: boolean): Map<string, Hex[]> {
  const out = new Map<string, Hex[]>();
  const start = sectorAt(board, from);
  if (!start) return out;
  const key = (h: Hex) => `${h.q},${h.r}`;
  const seen = new Set([`${key(start)},0`]);
  let frontier: { at: Sector; path: Hex[]; jumped: boolean }[] = [{ at: start, path: [], jumped: !jump }];
  for (let d = 1; d <= steps && frontier.length; d++) {
    const next: typeof frontier = [];
    for (const f of frontier) {
      const visit = (n: Sector, jumped: boolean) => {
        const k = `${key(n)},${jumped && jump ? 1 : 0}`;
        if (seen.has(k) || (n.q === start.q && n.r === start.r)) return;
        seen.add(k);
        const path = [...f.path, { q: n.q, r: n.r }];
        if (!out.has(key(n))) out.set(key(n), path);
        if (hostileShipsAt(board, n, playerId).length === 0) next.push({ at: n, path, jumped });
      };
      for (const n of neighborsFor(board, f.at, playerId)) visit(n, f.jumped);
      if (jump && !f.jumped) {
        for (const dir of HEX_DIRECTIONS) {
          const n = sectorAt(board, { q: f.at.q + dir.q, r: f.at.r + dir.r });
          if (n) visit(n, true);
        }
      }
    }
    frontier = next;
  }
  return out;
}

/** Where one ship could end a move of up to `steps` jumps. */
export function reachableSectors(board: Board, from: Hex, playerId: string, steps: number, jump = false): Sector[] {
  return [...paths(board, from, playerId, steps, jump).values()].map((p) => sectorAt(board, p[p.length - 1]!)!);
}

/** Shortest path for one ship from `from` to `to`, following the same stopping rules, or null. */
export function findPath(board: Board, from: Hex, to: Hex, playerId: string, steps: number, jump = false): Hex[] | null {
  return paths(board, from, playerId, steps, jump).get(`${to.q},${to.r}`) ?? null;
}
