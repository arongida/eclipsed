import nodemailer from 'nodemailer';
import * as webpush from 'web-push';
import type { PushSubscriptionData } from '../store.js';

/** Posts to a Discord channel through a webhook the game's host set up. */
export interface DiscordChannel {
  post(webhookUrl: string, content: string, mentionUserIds: string[]): Promise<void>;
}

export interface EmailChannel {
  send(to: string, subject: string, text: string): Promise<void>;
}

export type PushResult = 'sent' | 'gone';

export interface PushChannel {
  readonly publicKey: string;
  send(subscription: PushSubscriptionData, payload: { title: string; body: string; url: string }): Promise<PushResult>;
}

export const DISCORD_WEBHOOK_PATTERN =
  /^https:\/\/(?:(?:ptb|canary)\.)?(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/;

export function discordWebhook(fetchImpl: typeof fetch = fetch): DiscordChannel {
  return {
    async post(webhookUrl, content, mentionUserIds) {
      if (!DISCORD_WEBHOOK_PATTERN.test(webhookUrl)) throw new Error('Not a Discord webhook URL.');
      const res = await fetchImpl(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: content.slice(0, 2000),
          username: 'Eclipsed',
          // Only ping the people we mean to: never @everyone, whatever a player names themselves.
          allowed_mentions: { parse: [], users: mentionUserIds },
        }),
      });
      if (!res.ok) throw new Error(`Discord answered ${res.status}: ${await res.text()}`);
    },
  };
}

/** SMTP_URL works with any provider, e.g. smtps://USER:PASSWORD@smtp.resend.com:465 */
export function smtpEmail(smtpUrl: string, from: string): EmailChannel {
  const transport = nodemailer.createTransport(smtpUrl);
  return {
    async send(to, subject, text) {
      await transport.sendMail({ from, to, subject, text });
    },
  };
}

export function webPush(publicKey: string, privateKey: string, subject: string): PushChannel {
  webpush.setVapidDetails(subject, publicKey, privateKey);
  return {
    publicKey,
    async send(subscription, payload) {
      try {
        await webpush.sendNotification(subscription, JSON.stringify(payload), { TTL: 60 * 60 * 24 * 3 });
        return 'sent';
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        // The browser unsubscribed or the subscription expired.
        if (status === 404 || status === 410) return 'gone';
        throw err;
      }
    },
  };
}
