import { z } from "zod";
import { eq } from "drizzle-orm";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { verifyPasskeyAssertion, type PasskeyIdentity } from "@kya-os/id";
import { getDb } from "@/db";
import { agent } from "@/db/schema";
import { consumeChallenge } from "./challenge-store";

const appUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const rpID = new URL(appUrl).hostname;

const authenticationResponseSchema = z
  .object({
    id: z.string().min(1),
    rawId: z.string().min(1),
    type: z.literal("public-key"),
    response: z
      .object({
        clientDataJSON: z.string().min(1),
        authenticatorData: z.string().min(1),
        signature: z.string().min(1),
        userHandle: z.string().optional(),
      })
      .passthrough(),
    clientExtensionResults: z.record(z.string(), z.unknown()).optional(),
    authenticatorAttachment: z.string().optional(),
  })
  .passthrough();

export const agentRequestSchema = z.object({
  did: z.string().min(1),
  assertion: authenticationResponseSchema,
});

export type AgentRequest = z.infer<typeof agentRequestSchema>;

export class AgentAuthError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

/**
 * Verifies a DID-authenticated agent request: the challenge embedded in
 * the assertion's clientDataJSON must be one this server actually issued
 * (and not already used), and the assertion's signature must verify
 * against the registered agent's stored public key. Persists the
 * authenticator's advanced counter on success (replay/clone protection for
 * the *next* request — see @kya-os/id's verifyPasskeyAssertion).
 *
 * Throws AgentAuthError (never returns false) so every route using this
 * can just let it propagate to a catch block that maps it to an HTTP
 * response — there's no legitimate "soft failure" case here, unlike
 * checkReadAccess's exists/allowed split, since failing to authenticate at
 * all isn't the same question as "does this authenticated identity have
 * permission."
 */
export async function authenticateAgentRequest(did: string, assertion: AgentRequest["assertion"]): Promise<void> {
  let clientData: { challenge?: unknown };
  try {
    clientData = JSON.parse(Buffer.from(assertion.response.clientDataJSON, "base64url").toString("utf-8"));
  } catch {
    throw new AgentAuthError("Malformed clientDataJSON", 400);
  }
  if (typeof clientData.challenge !== "string") {
    throw new AgentAuthError("clientDataJSON missing a challenge", 400);
  }
  const challenge = clientData.challenge;

  if (!consumeChallenge(challenge)) {
    throw new AgentAuthError("Invalid, expired, or already-used challenge", 401);
  }

  const db = getDb();
  // Row-locked transaction: without this, two concurrent requests for the
  // same DID could both read the same starting counter, both verify
  // successfully against it, and both write their own "advanced" counter —
  // a TOCTOU gap that would let one replayed/duplicated assertion slip
  // through the same replay protection this is supposed to enforce.
  // FOR UPDATE serializes them so the second one sees the first one's
  // already-advanced counter.
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(agent).where(eq(agent.did, did)).for("update").limit(1);
    if (!row) throw new AgentAuthError("Unknown agent DID", 401);

    const identity: PasskeyIdentity = {
      did: row.did,
      credentialId: row.credentialId,
      publicKey: new Uint8Array(Buffer.from(row.publicKey, "base64")),
      counter: row.counter,
    };

    let result;
    try {
      result = await verifyPasskeyAssertion({
        identity,
        expectedChallenge: challenge,
        expectedOrigin: appUrl,
        expectedRPID: rpID,
        response: assertion as AuthenticationResponseJSON,
      });
    } catch (err) {
      console.error("[agent-auth] verifyPasskeyAssertion threw:", err);
      throw new AgentAuthError("Assertion verification failed", 401);
    }

    if (!result.verified) {
      throw new AgentAuthError("Invalid signature", 401);
    }

    await tx.update(agent).set({ counter: result.newCounter }).where(eq(agent.did, did));
  });
}
