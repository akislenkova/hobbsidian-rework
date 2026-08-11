import { randomBytes } from "node:crypto";

/**
 * In-memory, single-instance challenge store for the DID-authenticated
 * agent API (src/app/api/agents/*). Same tradeoff already made for Better
 * Auth's default rate-limit storage: fine for a self-hosted single
 * container, doesn't survive a restart or scale across instances. If this
 * app ever runs as more than one instance, this needs to move to
 * Postgres or Redis.
 */
const CHALLENGE_TTL_MS = 60_000;

const challenges = new Map<string, number>(); // challenge -> expiresAt (ms epoch)

function cleanupExpired(now: number): void {
  for (const [challenge, expiresAt] of challenges) {
    if (expiresAt <= now) challenges.delete(challenge);
  }
}

export function issueChallenge(): { challenge: string; expiresAt: number } {
  const now = Date.now();
  cleanupExpired(now);
  const challenge = randomBytes(32).toString("base64url");
  const expiresAt = now + CHALLENGE_TTL_MS;
  challenges.set(challenge, expiresAt);
  return { challenge, expiresAt };
}

/**
 * Consumes a challenge: valid only once, only within its TTL. Always
 * deletes it if present, whether or not it was still valid — a challenge
 * must never be usable twice regardless of outcome.
 */
export function consumeChallenge(challenge: string): boolean {
  const now = Date.now();
  cleanupExpired(now);
  const expiresAt = challenges.get(challenge);
  if (expiresAt === undefined) return false;
  challenges.delete(challenge);
  return expiresAt > now;
}
