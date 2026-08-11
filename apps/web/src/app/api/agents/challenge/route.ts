import { issueChallenge } from "@/lib/agent-auth/challenge-store";
import { isRateLimited, clientIdentifier } from "@/lib/rate-limit";

const appUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const rpID = new URL(appUrl).hostname;

/**
 * Issues a one-time-use challenge for the DID-authenticated agent API. Not
 * bound to a specific DID up front — WebAuthn-style challenges don't need
 * to be, since the assertion itself proves possession of the specific
 * credential the caller then claims. See src/lib/agent-auth/challenge-store.ts.
 *
 * Also returns the exact rpId/origin values the agent must embed in its
 * assertion's clientDataJSON/authenticatorData — these must match what
 * src/lib/agent-auth/verify-agent-request.ts checks against exactly, so
 * agents should read them from here rather than hardcode them.
 */
export async function POST(request: Request) {
  if (isRateLimited(`agents:challenge:${clientIdentifier(request)}`, { windowMs: 60_000, max: 30 })) {
    return Response.json({ error: "Too many requests. Try again later." }, { status: 429 });
  }

  const { challenge, expiresAt } = issueChallenge();
  return Response.json({ challenge, expiresAt, rpId: rpID, origin: appUrl });
}
