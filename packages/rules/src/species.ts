/**
 * Species: each player leads one, with its own starting position and a few rule changes.
 * Names and descriptions are our own; the numbers follow Eclipse: Second Dawn. Everything
 * a species changes is a field here, so the rules read it in one place.
 */
import { CLASSIC_SPECIES } from './classic-species.js';
import { PLAIN, SPECIES_IDS, type LobbySpeciesId, type SpeciesDef, type SpeciesId } from './species-def.js';

export * from './species-def.js';

const BASE: Omit<SpeciesDef, 'id' | 'name' | 'tagline' | 'traits' | 'homeTile'> = {
  edition: 2,
  discs: 13,
  colonyShips: 3,
  tradeRate: 3,
  storage: { money: 2, science: 3, materials: 4 },
  startTechs: [],
  startShips: ['interceptor'],
  activations: { explore: 1, influence: 2, research: 1, upgrade: 2, build: 2, move: 2 },
  shipDiscount: 0,
  reputationSlots: 4,
  reputationBonus: 0,
  advancedWithoutTech: false,
  ancientAllies: false,
  ...PLAIN,
};

type Own = Pick<SpeciesDef, 'name' | 'tagline' | 'traits'> & Partial<Omit<SpeciesDef, 'activations'>> & { activations?: Partial<SpeciesDef['activations']> };
const S = (id: LobbySpeciesId, d: Own): SpeciesDef => ({ ...BASE, homeTile: `home-${id}`, ...d, id, activations: { ...BASE.activations, ...d.activations } });

const CURRENT: Record<LobbySpeciesId, SpeciesDef> = {
  terran: S('terran', {
    name: 'Terran Union',
    tagline: 'Flexible traders with quick fleets: a good first pick.',
    traits: ['Trade 2:1 instead of 3:1.', 'Move 3 ships per action; everyone else moves 2.', 'Start with Starbases.', '1 ambassador space and 4 reputation spaces.'],
    tradeRate: 2,
    activations: { move: 3 },
    storage: { money: 3, science: 3, materials: 4 },
    startTechs: ['starbase-tech'],
    ambassadorSlots: 1,
  }),
  vael: S('vael', {
    name: 'Vael Concord',
    tagline: 'An old, rich power with few hands left to run it.',
    traits: ['Start with 26 money and 3 techs: Plasma Cannon, Deflector and Warp Drive.', 'Start with 2 reputation tiles.', 'Every ship has 1 extra energy.', 'Only 11 influence discs, so upkeep starts higher.'],
    storage: { money: 26, science: 2, materials: 4 },
    discs: 11,
    startTechs: ['plasma', 'deflector', 'warp-drive'],
    startReputation: 2,
    hulls: { interceptor: { energy: 1 }, cruiser: { energy: 1 }, dreadnought: { energy: 1 } },
  }),
  hydrel: S('hydrel', {
    name: 'Hydrel Archive',
    tagline: 'Scholars racing up the tech tracks.',
    traits: ['Research up to 2 techs per action.', 'Start with Advanced Labs and an advanced science planet already settled.', '1 ambassador space and 3 reputation spaces.'],
    activations: { research: 2 },
    storage: { money: 2, science: 6, materials: 2 },
    startTechs: ['advanced-labs'],
    startAdvanced: 'science',
    ambassadorSlots: 1,
    reputationSlots: 3,
  }),
  sylvan: S('sylvan', {
    name: 'Sylvan Bloom',
    tagline: 'Growers who spread everywhere and wilt under fire.',
    traits: [
      'Explore 2 sectors per action; 4 colony ships.',
      '+1 VP for every sector you control at the end.',
      'Ships have +1 to hit and 2 extra energy, but one slot less and no initiative of their own.',
      'Enemy ships alone in your sector wipe out its population without rolling.',
      '1 ambassador space and 3 reputation spaces.',
    ],
    activations: { explore: 2 },
    colonyShips: 4,
    storage: { money: 2, science: 3, materials: 4 },
    startTechs: ['starbase-tech'],
    vpPerSector: 1,
    fragile: true,
    ambassadorSlots: 1,
    reputationSlots: 3,
    hulls: {
      interceptor: { slots: 3, initiative: 0, energy: 2, computer: 1, blueprint: ['laser', 'fission', 'ion-drive'] },
      cruiser: { slots: 5, initiative: 0, energy: 2, computer: 1, blueprint: ['laser', 'plating', 'fission', 'ion-drive', null] },
      dreadnought: { slots: 7, initiative: 0, energy: 2, computer: 1, blueprint: ['laser', 'laser', 'plating', 'plating', 'fission', 'ion-drive', null] },
      starbase: { slots: 4, initiative: 2, energy: 5, computer: 1, blueprint: ['laser', 'plating', 'plating', 'targeting'] },
    },
  }),
  draco: S('draco', {
    name: 'Draco Remnant',
    tagline: 'Heirs of the Ancients, welcome where others must fight.',
    traits: [
      'Turn over 2 sectors when you explore and pick one.',
      'Ancients never fight you, pin you or keep you out, but you can\'t take the discoveries they guard.',
      '+1 VP for every Ancient left on the map at the end.',
      'Start with Warp Drive.',
    ],
    storage: { money: 2, science: 4, materials: 3 },
    startTechs: ['warp-drive'],
    ancientAllies: true,
    exploreChoices: 2,
    vpPerAncient: 1,
  }),
  mechanon: S('mechanon', {
    name: 'Mechanon Forge',
    tagline: 'Machine shipwrights with fleets on demand.',
    traits: ['Upgrade places 3 parts and Build makes 3 things.', 'Ships and Orbitals cost 1 material less, Monoliths 2 less.', 'Start with Quantum Computer.'],
    activations: { upgrade: 3, build: 3 },
    storage: { money: 3, science: 3, materials: 4 },
    startTechs: ['quantum'],
    shipDiscount: 1,
    structureCosts: { orbital: 3, monolith: 8 },
  }),
  kharr: S('kharr', {
    name: 'Kharr Dominion',
    tagline: 'A warrior caste that lives for glory.',
    traits: ['Start with a Cruiser instead of an Interceptor.', 'Start with Neutron Bombs and Deflector, with a Deflector on every ship.', 'Ships have +1 initiative and extra energy.', '5 reputation spaces.', 'Trade 4:1.'],
    startShips: ['cruiser'],
    startTechs: ['neutron-bombs', 'deflector'],
    storage: { money: 3, science: 3, materials: 4 },
    tradeRate: 4,
    reputationSlots: 5,
    hulls: {
      interceptor: { initiative: 3, energy: 1, blueprint: ['laser', 'fission', 'ion-drive', 'deflector'] },
      cruiser: { initiative: 2, energy: 2, blueprint: ['laser', 'plating', 'targeting', 'fission', 'ion-drive', 'deflector'] },
      dreadnought: { initiative: 1, energy: 3, blueprint: ['laser', 'laser', 'plating', 'plating', 'targeting', 'fission', 'ion-drive', 'deflector'] },
      starbase: { initiative: 5, blueprint: ['laser', 'plating', 'plating', 'targeting', 'deflector'] },
    },
  }),
};

export const SPECIES: Record<SpeciesId, SpeciesDef> = { ...CLASSIC_SPECIES, ...CURRENT };

export function speciesOf(p: { species?: SpeciesId } | undefined): SpeciesDef {
  return SPECIES[p?.species ?? 'terran'] ?? SPECIES.terran;
}

export function isSpecies(x: unknown): x is LobbySpeciesId {
  return typeof x === 'string' && (SPECIES_IDS as readonly string[]).includes(x);
}
