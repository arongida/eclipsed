import { logNotifier, type TurnNotifier } from './notify.js';
import { storeFromEnv, type GameStore } from './store.js';

/** Shared services, set once at startup. Swappable in tests. */
export const services: { store: GameStore; notifier: TurnNotifier } = {
  store: storeFromEnv(),
  notifier: logNotifier,
};
