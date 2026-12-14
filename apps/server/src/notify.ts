import { activePlayer, type GameState } from '@eclipsed/rules';

/**
 * Tells a player it is their turn. Roadmap step 2 adds Discord, email and
 * browser push; for now the server only logs who should be pinged.
 */
export interface TurnNotifier {
  turnStarted(state: GameState): Promise<void>;
}

export const logNotifier: TurnNotifier = {
  async turnStarted(state) {
    const p = activePlayer(state);
    if (p) console.log(`[notify] game ${state.id}: it's ${p.name}'s turn (round ${state.round})`);
  },
};
