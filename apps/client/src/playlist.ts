/** Background tracks in `public/music`, rendered by `tools/music/generate.py`. */
export const TRACKS = ['quiet-reaches', 'first-light', 'long-watch'] as const;
export type Track = (typeof TRACKS)[number];

/** A new shuffled round of tracks that never starts with the one just played. */
export function shuffled(last: Track | null, random: () => number = Math.random): Track[] {
  const order: Track[] = [...TRACKS];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  if (order[0] === last) order.push(order.shift()!);
  return order;
}
