/**
 * Technologies. Three categories, like the board game's tracks: each tech you own in a
 * category makes the next one in it cheaper, and a long track is worth VP at the end.
 * The market is shared: tiles are drawn from a hidden bag at the start and each round,
 * and a researched tile leaves the market.
 */

export const TECH_CATEGORIES = ['military', 'grid', 'nano'] as const;
/** Rare techs: one copy each, a fixed price, and no track (so no discount and no track VP). */
export type TechCategory = (typeof TECH_CATEGORIES)[number] | 'rare';

export interface Tech {
  id: string;
  name: string;
  category: TechCategory;
  cost: number;
  /** Cheapest it can get with discounts. */
  minCost: number;
  /** What it does, for players. */
  text: string;
}

const T = (t: Tech) => t;

export const TECHS: Record<string, Tech> = Object.fromEntries(
  [
    T({ id: 'plasma', name: 'Plasma Cannon', category: 'military', cost: 6, minCost: 4, text: 'Ship part: cannon dealing 2 damage.' }),
    T({ id: 'disruptor', name: 'Disruptor Cannon', category: 'military', cost: 14, minCost: 7, text: 'Ship part: cannon dealing 4 damage.' }),
    T({ id: 'quantum', name: 'Quantum Computer', category: 'military', cost: 8, minCost: 5, text: 'Ship part: +2 to hit, +1 initiative.' }),
    T({ id: 'advanced-mining', name: 'Advanced Mining', category: 'military', cost: 10, minCost: 6, text: 'Settle advanced materials planets.' }),
    T({ id: 'deflector', name: 'Deflector', category: 'grid', cost: 2, minCost: 2, text: 'Ship part: shield −1 to enemy hits.' }),
    T({ id: 'aegis', name: 'Aegis Shield', category: 'grid', cost: 8, minCost: 5, text: 'Ship part: shield −2 to enemy hits.' }),
    T({ id: 'fusion', name: 'Fusion Core', category: 'grid', cost: 4, minCost: 3, text: 'Ship part: +6 energy.' }),
    T({ id: 'advanced-economy', name: 'Advanced Economy', category: 'grid', cost: 10, minCost: 6, text: 'Settle advanced money planets.' }),
    T({ id: 'composite', name: 'Composite Hull', category: 'nano', cost: 6, minCost: 4, text: 'Ship part: +2 hull.' }),
    T({ id: 'warp-drive', name: 'Warp Drive', category: 'nano', cost: 6, minCost: 4, text: 'Ship part: move 2, +2 initiative.' }),
    T({ id: 'advanced-labs', name: 'Advanced Labs', category: 'nano', cost: 10, minCost: 6, text: 'Settle advanced science planets.' }),
    T({ id: 'orbital-yards', name: 'Orbital Yards', category: 'nano', cost: 5, minCost: 3, text: 'Ships cost 1 material less to build.' }),
    T({ id: 'orbital-tech', name: 'Orbitals', category: 'grid', cost: 6, minCost: 4, text: 'Build Orbitals (4 materials): one more population square for money or science.' }),
    T({ id: 'monolith-tech', name: 'Monoliths', category: 'nano', cost: 10, minCost: 6, text: 'Build Monoliths (10 materials): 3 VP each at the end.' }),
    // Rare techs: one of each in the bag.
    T({ id: 'phase-cloak', name: 'Phase Cloak', category: 'rare', cost: 7, minCost: 7, text: 'It takes 2 enemy ships to pin each of yours.' }),
    T({ id: 'neutron-bombs', name: 'Neutron Bombs', category: 'rare', cost: 6, minCost: 6, text: 'Your ships wipe out all enemy population in a sector they hold alone.' }),
    T({ id: 'quantum-grid', name: 'Quantum Grid', category: 'rare', cost: 12, minCost: 12, text: '2 more influence discs on your track: lower upkeep and more actions.' }),
    T({ id: 'metasynthesis', name: 'Metasynthesis', category: 'rare', cost: 9, minCost: 9, text: 'Settle advanced planets of every kind.' }),
    T({ id: 'sentient-hull', name: 'Sentient Hull', category: 'rare', cost: 7, minCost: 7, text: 'Ship part: +1 hull and +1 to hit, no energy.' }),
    T({ id: 'xeno-archive', name: 'Xeno Archive', category: 'rare', cost: 6, minCost: 6, text: 'Draw a discovery tile at once.' }),
  ].map((t) => [t.id, t]),
);

/** Copies of each tech in the bag. */
export const TECH_COPIES = 3;
/** Tiles in the market at the start, and drawn each round after that, by player count. */
export const TECH_START_DRAW: Record<number, number> = { 2: 10, 3: 12, 4: 14 };
export const TECH_ROUND_DRAW: Record<number, number> = { 2: 4, 3: 5, 4: 6 };

/** Discount by number of techs already owned in the category. */
export const TECH_DISCOUNT = [0, 1, 2, 3, 4, 6, 8] as const;
/** VP at game end by number of techs in one category. */
export const TECH_TRACK_VP = [0, 0, 0, 0, 1, 2, 3, 5] as const;

/** Which tech lets you settle advanced planets of each type. */
export const ADVANCED_PLANET_TECH = { money: 'advanced-economy', science: 'advanced-labs', materials: 'advanced-mining' } as const;

export function techCost(techId: string, owned: readonly string[]): number {
  const t = TECHS[techId];
  if (!t) return Infinity;
  if (t.category === 'rare') return t.cost;
  const inCategory = owned.filter((id) => TECHS[id]?.category === t.category).length;
  const discount = TECH_DISCOUNT[Math.min(inCategory, TECH_DISCOUNT.length - 1)] ?? 0;
  return Math.max(t.minCost, t.cost - discount);
}

export function techVp(owned: readonly string[]): number {
  let vp = 0;
  for (const c of TECH_CATEGORIES) {
    const n = owned.filter((id) => TECHS[id]?.category === c).length;
    vp += TECH_TRACK_VP[Math.min(n, TECH_TRACK_VP.length - 1)] ?? 0;
  }
  return vp;
}

export const RARE_TECHS = Object.values(TECHS).filter((t) => t.category === 'rare').map((t) => t.id);

export function allTechTiles(): string[] {
  return Object.keys(TECHS).flatMap((id) => Array.from({ length: TECHS[id]!.category === 'rare' ? 1 : TECH_COPIES }, () => id));
}
