import type { GameStore } from '../store.js';
import { discordWebhook, smtpEmail, webPush, type DiscordChannel, type EmailChannel, type PushChannel } from './channels.js';
import { createNotifier, type Notifier } from './notifier.js';

export interface NotifyConfig {
  notifier: Notifier;
  /** What the client may offer, for GET /api/notify/config. */
  available: { discord: boolean; email: boolean; push: boolean };
  publicUrl: string;
  discord: DiscordChannel;
  email?: EmailChannel;
  push?: PushChannel;
}

/**
 * Each channel switches on when its settings are present:
 * - Discord: always available; each game's host pastes a webhook URL.
 * - Email: SMTP_URL and EMAIL_FROM.
 * - Browser push: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT (`npm run vapid -w @eclipsed/server`).
 * PUBLIC_URL is the address players open, used for links in messages.
 */
export function notifyFromEnv(store: GameStore, env = process.env): NotifyConfig {
  const publicUrl = (env.PUBLIC_URL ?? 'http://localhost:5173').replace(/\/$/, '');
  const email = env.SMTP_URL && env.EMAIL_FROM ? smtpEmail(env.SMTP_URL, env.EMAIL_FROM) : undefined;
  const push =
    env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT
      ? webPush(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.VAPID_SUBJECT)
      : undefined;
  const discord = discordWebhook();
  const available = { discord: true, email: !!email, push: !!push };
  console.log(
    `[notify] discord: on, email: ${available.email ? 'on' : 'off (set SMTP_URL and EMAIL_FROM)'}, push: ${available.push ? 'on' : 'off (set VAPID_* keys)'}`,
  );
  return { notifier: createNotifier({ store, publicUrl, discord, email, push }), available, publicUrl, discord, email, push };
}
