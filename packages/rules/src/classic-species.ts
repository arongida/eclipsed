/**
 * The species as they were before the numbers matched Second Dawn. Games started back
 * then keep playing with these; nobody can pick them any more.
 */
import { PLAIN, type ClassicSpeciesId, type SpeciesDef } from './species-def.js';

const CLASSIC_BASE: Omit<SpeciesDef, 'id' | 'name' | 'tagline' | 'traits'> = {
  edition: 1,
  homeTile: 'home',
  discs: 13,
  colonyShips: 3,
  tradeRate: 3,
  storage: { money: 2, science: 3, materials: 3 },
  startTechs: [],
  startShips: [],
  activations: { explore: 1, influence: 2, research: 1, upgrade: 2, build: 2, move: 3 },
  shipDiscount: 0,
  reputationSlots: 4,
  reputationBonus: 0,
  advancedWithoutTech: false,
  ancientAllies: false,
  ...PLAIN,
};

const C = (d: Pick<SpeciesDef, 'id' | 'name' | 'tagline' | 'traits'> & Partial<SpeciesDef>): SpeciesDef => ({
  ...CLASSIC_BASE,
  ...d,
  activations: { ...CLASSIC_BASE.activations, ...d.activations },
});

export const CLASSIC_SPECIES: Record<ClassicSpeciesId, SpeciesDef> = {
  'classic-terran': C({
    id: 'classic-terran',
    name: 'Terran Union',
    tagline: 'Steady and flexible: no tricks, no weaknesses.',
    traits: ['The standard rules: a good first pick.'],
  }),
  'classic-vael': C({
    id: 'classic-vael',
    name: 'Vael Concord',
    tagline: 'Rich merchants who buy what they need.',
    traits: ['Trade 2:1 instead of 3:1.', 'Start with 14 money.', 'Only 11 influence discs.'],
    tradeRate: 2,
    storage: { money: 14, science: 3, materials: 3 },
    discs: 11,
  }),
  'classic-hydrel': C({
    id: 'classic-hydrel',
    name: 'Hydrel Archive',
    tagline: 'Scholars racing up the tech tracks.',
    traits: ['Research takes up to 2 techs per action.', 'Start with 8 science and Advanced Labs.', 'Start with 1 material.'],
    activations: { explore: 1, influence: 2, research: 2, upgrade: 2, build: 2, move: 3 },
    storage: { money: 2, science: 8, materials: 1 },
    startTechs: ['advanced-labs'],
  }),
  'classic-sylvan': C({
    id: 'classic-sylvan',
    name: 'Sylvan Bloom',
    tagline: 'Growers who fill every world they touch.',
    traits: ['4 colony ships.', 'Settle advanced planets without the tech.', 'Trade 4:1.'],
    colonyShips: 4,
    advancedWithoutTech: true,
    tradeRate: 4,
  }),
  'classic-draco': C({
    id: 'classic-draco',
    name: 'Draco Remnant',
    tagline: 'Heirs of the Ancients, welcome where others must fight.',
    traits: ['Ancients are your allies: they never fight you, pin you or keep you out, so you can take their sectors and discoveries.', 'Only 3 reputation slots.'],
    ancientAllies: true,
    reputationSlots: 3,
  }),
  'classic-mechanon': C({
    id: 'classic-mechanon',
    name: 'Mechanon Forge',
    tagline: 'Machine shipwrights with fleets on demand.',
    traits: ['Upgrade places 3 parts and Build makes 3 things.', 'Ships cost 1 material less.', 'Start with no money.'],
    activations: { explore: 1, influence: 2, research: 1, upgrade: 3, build: 3, move: 3 },
    shipDiscount: 1,
    storage: { money: 0, science: 3, materials: 3 },
  }),
  'classic-kharr': C({
    id: 'classic-kharr',
    name: 'Kharr Dominion',
    tagline: 'A warrior caste that lives for glory.',
    traits: ['Start with a Cruiser too, and Deflector researched.', 'Draw 1 extra reputation tile after every battle.', 'Start with no science.'],
    startShips: ['cruiser'],
    startTechs: ['deflector'],
    reputationBonus: 1,
    storage: { money: 2, science: 0, materials: 3 },
  }),
};

