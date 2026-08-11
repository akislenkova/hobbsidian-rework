import { z } from "zod";
import { deriveDidFromCosePublicKey } from "@kya-os/id";
import { getDb } from "@/db";
import { agent } from "@/db/schema";
import { isRateLimited, clientIdentifier } from "@/lib/rate-limit";

/**
 * Unauthenticated, self-service agent registration — analogous to MCP's own
 * unauthenticated dynamic client registration (see oauthProvider's
 * allowUnauthenticatedClientRegistration in src/lib/auth.ts). An agent
 * generates its own keypair locally, derives its DID via @kya-os/id, and
 * registers here so a human can later grant it per-file access. No private
 * key ever crosses this boundary — only the public key and a
 * self-chosen credential id.
 */
const registerSchema = z.object({
  did: z.string().min(1).max(500),
  // Base64-encoded COSE_Key public key bytes.
  publicKey: z.string().min(1).max(2000),
  // Agent-chosen stable identifier, reused on every future assertion.
  credentialId: z.string().min(1).max(500),
  label: z.string().trim().min(1).max(200).optional(),
});

export async function POST(request: Request) {
  if (isRateLimited(`agents:register:${clientIdentifier(request)}`, { windowMs: 60_000, max: 5 })) {
    return Response.json({ error: "Too many registration attempts. Try again later." }, { status: 429 });
  }

  const body: unknown = await request.json().catch(() => null);
  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid request body" }, { status: 400 });
  }
  const { did, publicKey, credentialId, label } = parsed.data;

  let publicKeyBytes: Uint8Array;
  try {
    publicKeyBytes = new Uint8Array(Buffer.from(publicKey, "base64"));
  } catch {
    return Response.json({ error: "publicKey must be valid base64" }, { status: 400 });
  }

  // Never trust a client-asserted DID — always derive it from the actual
  // public key bytes and require an exact match. This is the whole reason
  // did:key is verifiable in the first place.
  let derivedDid: string;
  try {
    derivedDid = deriveDidFromCosePublicKey(publicKeyBytes);
  } catch {
    return Response.json({ error: "publicKey is not a valid COSE_Key (P-256 or Ed25519)" }, { status: 400 });
  }
  if (derivedDid !== did) {
    return Response.json({ error: "did does not match the DID derived from publicKey" }, { status: 400 });
  }

  const db = getDb();
  try {
    await db
      .insert(agent)
      .values({
        did,
        credentialId,
        publicKey,
        label: label ?? "Unnamed agent",
      })
      .onConflictDoNothing({ target: agent.did });
  } catch (err) {
    // Unique constraint on credentialId — a different DID tried to reuse
    // a credential id that's already registered.
    console.error("[agents/register] insert failed:", err);
    return Response.json({ error: "credentialId is already registered to a different agent" }, { status: 409 });
  }

  return Response.json({ did }, { status: 201 });
}
