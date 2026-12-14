import { api } from './net';

interface NotifyConfig {
  discord: boolean;
  email: boolean;
  push: boolean;
  pushPublicKey: string | null;
}

interface Me {
  playerId: string;
  email: string | null;
  discordUserId: string | null;
  pushDevices: number;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/**
 * The notification settings dialog (plain HTML over the game canvas).
 * Your own channels apply to every game you play from this browser;
 * the Discord channel webhook belongs to one game and only its host can set it.
 */
export class NotificationSettings {
  private gameId = '';
  private isHost = false;
  private config: NotifyConfig | null = null;

  constructor() {
    $('notify-close').addEventListener('click', () => this.close());
    $('notify-dialog').addEventListener('click', (e) => {
      if (e.target === $('notify-dialog')) this.close();
    });
    $('notify-form').addEventListener('submit', (e) => {
      e.preventDefault();
      void this.run(() => this.saveMe(), 'Saved.');
    });
    $('notify-test').addEventListener('click', () => void this.run(() => this.testMe()));
    $('push-toggle').addEventListener('click', () => void this.run(() => this.togglePush()));
    $('webhook-form').addEventListener('submit', (e) => {
      e.preventDefault();
      void this.run(() => this.saveWebhook(), 'Saved. Turns for this game will be posted in that channel.');
    });
    $('webhook-test').addEventListener('click', () =>
      void this.run(() => api(`/api/games/${this.gameId}/settings/test`, 'POST'), 'Test message posted.'),
    );
  }

  async open(gameId: string, isHost: boolean) {
    this.gameId = gameId;
    this.isHost = isHost;
    $('notify-dialog').classList.add('show');
    this.status('Loading…');
    try {
      const [config, me] = await Promise.all([api<NotifyConfig>('/api/notify/config'), api<Me>('/api/me')]);
      this.config = config;
      $<HTMLInputElement>('notify-email').value = me.email ?? '';
      $<HTMLInputElement>('notify-discord').value = me.discordUserId ?? '';
      $('email-off').hidden = config.email;
      $<HTMLInputElement>('notify-email').disabled = !config.email;
      await this.showPushState();
      $('webhook-section').hidden = !isHost;
      if (isHost) {
        const s = await api<{ discordWebhookSet: boolean }>(`/api/games/${gameId}/settings`);
        $<HTMLInputElement>('notify-webhook').placeholder = s.discordWebhookSet
          ? 'A webhook is set. Paste a new URL to replace it.'
          : 'https://discord.com/api/webhooks/…';
      }
      this.status('');
    } catch (err) {
      this.status(err instanceof Error ? err.message : String(err), true);
    }
  }

  close() {
    $('notify-dialog').classList.remove('show');
  }

  private async saveMe() {
    await api('/api/me', 'PUT', {
      email: $<HTMLInputElement>('notify-email').value,
      discordUserId: $<HTMLInputElement>('notify-discord').value,
    });
  }

  private async testMe() {
    await this.saveMe();
    const { results } = await api<{ results: Record<string, string> }>('/api/me/test', 'POST');
    const parts = Object.entries(results).map(([k, v]) => `${k}: ${v}`);
    this.status(parts.length ? parts.join(' · ') : 'Nothing to test yet: add an email or turn on browser notifications.');
  }

  private async saveWebhook() {
    const url = $<HTMLInputElement>('notify-webhook').value.trim();
    if (!url) return;
    await api(`/api/games/${this.gameId}/settings`, 'PUT', { discordWebhookUrl: url });
    $<HTMLInputElement>('notify-webhook').value = '';
    $<HTMLInputElement>('notify-webhook').placeholder = 'A webhook is set. Paste a new URL to replace it.';
  }

  // ---- Browser push ----------------------------------------------------------

  private pushSupported(): boolean {
    return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;
  }

  private async currentSubscription(): Promise<PushSubscription | null> {
    if (!this.pushSupported()) return null;
    const reg = await navigator.serviceWorker.getRegistration('/');
    return (await reg?.pushManager.getSubscription()) ?? null;
  }

  private async showPushState() {
    const button = $<HTMLButtonElement>('push-toggle');
    const note = $('push-note');
    if (!this.config?.push) {
      button.hidden = true;
      note.textContent = "Browser notifications aren't set up on this server yet.";
      return;
    }
    if (!this.pushSupported()) {
      button.hidden = true;
      note.textContent = window.isSecureContext
        ? "This browser can't receive push notifications. On iPhone, add the game to your home screen first."
        : 'Browser notifications need https (or localhost).';
      return;
    }
    const sub = await this.currentSubscription();
    button.hidden = false;
    button.textContent = sub ? 'Turn off for this browser' : 'Turn on for this browser';
    note.textContent = sub ? 'On for this browser.' : Notification.permission === 'denied' ? 'Blocked in your browser settings.' : '';
  }

  private async togglePush() {
    const existing = await this.currentSubscription();
    if (existing) {
      await api('/api/me/push', 'DELETE', { endpoint: existing.endpoint });
      await existing.unsubscribe();
    } else {
      if ((await Notification.requestPermission()) !== 'granted') {
        await this.showPushState();
        throw new Error('Notifications were not allowed.');
      }
      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToBytes(this.config!.pushPublicKey!),
      });
      await api('/api/me/push', 'POST', sub.toJSON());
    }
    await this.showPushState();
  }

  // ---- Helpers ------------------------------------------------------------

  private async run(fn: () => Promise<unknown>, done?: string) {
    this.status('Working…');
    try {
      await fn();
      if (done) this.status(done);
      else if ($('notify-status').textContent === 'Working…') this.status('');
    } catch (err) {
      this.status(err instanceof Error ? err.message : String(err), true);
    }
  }

  private status(text: string, isError = false) {
    const el = $('notify-status');
    el.textContent = text;
    el.classList.toggle('error', isError);
  }
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = (value + '='.repeat((4 - (value.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
