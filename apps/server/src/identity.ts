import { createHash } from 'node:crypto';

/**
 * Each browser keeps a random secret token. Other players only ever see a hash
 * of it (the public player id), so seeing someone's id in the game is not
 * enough to play as them. Real accounts can replace this later.
 */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

export function isValidToken(token: unknown): token is string {
  return typeof token === 'string' && TOKEN_PATTERN.test(token);
}

export function publicIdFromToken(token: string): string {
  return createHash('sha256').update(`eclipsed:${token}`).digest('base64url').slice(0, 20);
}

/** Reads `Authorization: Bearer <token>` and returns the public id, or null. */
export function playerIdFromHeader(header: string | undefined): string | null {
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
  return isValidToken(token) ? publicIdFromToken(token) : null;
}
