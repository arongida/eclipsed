import { notifyFromEnv, type NotifyConfig } from './notify/fromEnv.js';
import type { Notifier } from './notify/notifier.js';
import { storeFromEnv, type GameStore } from './store.js';

const store = storeFromEnv();
const notify = notifyFromEnv(store);

/** Shared services, set once at startup. Swappable in tests. */
export const services: {
  store: GameStore;
  notifier: Notifier;
  notify: Omit<NotifyConfig, 'notifier'>;
} = {
  store,
  notifier: notify.notifier,
  notify,
};
