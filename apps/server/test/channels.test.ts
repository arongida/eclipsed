/**
 * The real email and push channels, against local stand-ins for an SMTP
 * server and a browser push service.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { SMTPServer } from 'smtp-server';
import * as webpushLib from 'web-push';
import { smtpEmail, webPush } from '../src/notify/channels.js';

test('email goes out over SMTP', async () => {
  const received: string[] = [];
  const smtp = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS'],
    onData(stream, _session, done) {
      let data = '';
      stream.on('data', (c: Buffer) => (data += c.toString()));
      stream.on('end', () => {
        received.push(data);
        done();
      });
    },
  });
  await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));
  const port = (smtp.server.address() as AddressInfo).port;
  try {
    const email = smtpEmail(`smtp://127.0.0.1:${port}?ignoreTLS=true`, 'Eclipsed <turns@eclipsed.example>');
    await email.send('bob@example.com', 'Your turn in Eclipsed', 'It is your turn.');
    assert.equal(received.length, 1);
    assert.match(received[0]!, /Subject: Your turn in Eclipsed/);
    assert.match(received[0]!, /It is your turn\./);
  } finally {
    await new Promise<void>((r) => smtp.close(r));
  }
});

test('push is encrypted and sent; a 410 means the subscription is gone', async () => {
  const hits: { auth?: string; encoding?: string; bytes: number }[] = [];
  let status = 201;
  // Push services only speak HTTPS: stand one up with a throwaway self-signed certificate.
  const dir = mkdtempSync(join(tmpdir(), 'eclipsed-tls-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
    '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  const tls = { key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) };
  const pushService = createServer(tls, (req, res) => {
    let bytes = 0;
    req.on('data', (c: Buffer) => (bytes += c.length));
    req.on('end', () => {
      hits.push({ auth: req.headers.authorization, encoding: req.headers['content-encoding'] as string, bytes });
      res.writeHead(status).end();
    });
  });
  await new Promise<void>((r) => pushService.listen(0, '127.0.0.1', r));
  const port = (pushService.address() as AddressInfo).port;
  try {
    const keys = webpushLib.generateVAPIDKeys();
    const channel = webPush(keys.publicKey, keys.privateKey, 'mailto:test@eclipsed.example');
    const browser = createECDH('prime256v1');
    browser.generateKeys();
    const sub = {
      endpoint: `https://127.0.0.1:${port}/push/abc`,
      keys: { p256dh: browser.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') },
    };
    assert.equal(await channel.send(sub, { title: 'Your turn', body: 'Round 1', url: 'https://x' }), 'sent');
    assert.match(hits[0]!.auth ?? '', /^vapid t=/);
    assert.equal(hits[0]!.encoding, 'aes128gcm');
    assert.ok(hits[0]!.bytes > 0);

    status = 410;
    assert.equal(await channel.send(sub, { title: 'x', body: 'y', url: 'z' }), 'gone');
  } finally {
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    await new Promise<void>((r) => pushService.close(() => r()));
  }
});
