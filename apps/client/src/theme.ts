import type { PlayerColor, Resource } from '@eclipsed/rules';

export const PLAYER_COLORS: Record<PlayerColor, number> = {
  red: 0xe0524f,
  blue: 0x4f8fe0,
  green: 0x5fc46a,
  yellow: 0xe8c547,
};

/** Resource colours in the spirit of the board game: orange money, pink science, brown materials. */
export const RESOURCE_COLORS: Record<Resource | 'wild', number> = {
  money: 0xf0a03c,
  science: 0xe86fa8,
  materials: 0xa8724a,
  wild: 0xd8deea,
};

export const RESOURCE_CSS: Record<Resource, string> = {
  money: '#f0a03c',
  science: '#e86fa8',
  materials: '#c08a5e',
};

export const RESOURCE_SHORT: Record<Resource, string> = { money: 'money', science: 'science', materials: 'materials' };

export const INK = '#d8deea';
export const MUTED = '#8b97b0';
export const ACCENT = '#e8c547';
export const DANGER = '#ff8a80';
export const FONT = 'system-ui, sans-serif';

export const SECTOR_FILL = 0x101a30;
export const CENTER_FILL = 0x2a2440;
export const EDGE = 0x2a3550;
export const WORMHOLE = 0xcfd8ea;

export const css = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
