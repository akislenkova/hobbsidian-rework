import { verifyAuthenticationResponse } from "@simplewebauthn/server";
import type { AuthenticationResponseJSON, WebAuthnCredential } from "@simplewebauthn/server";
import { z } from "zod";
import { isValidDid } from "./did.js";
import { IdVerificationError } from "./errors.js";
import type { PasskeyIdentity } from "./types.js";

/**
 * Loose-but-real structural validation of a WebAuthn AuthenticationResponseJSON.
 * We don't attempt to re-validate everything the underlying library already
 * validates (that's its job); this just guards against obviously wrong
 * shapes reaching it, so failures surface as a clear `IdVerificationError`
 * instead of a confusing crash inside a dependency.
 */
const authenticatorAssertionResponseSchema = z
  .object({
    clientDataJSON: z.string().min(1),
    authenticatorData: z.string().min(1),
    signature: z.string().min(1),
    userHandle: z.string().optional(),
  })
  .passthrough();

const authenticationResponseJsonSchema = z
  .object({
    id: z.string().min(1),
    rawId: z.string().min(1),
    type: z.literal("public-key"),
    response: authenticatorAssertionResponseSchema,
    clientExtensionResults: z.record(z.string(), z.unknown()).optional(),
    authenticatorAttachment: z.string().optional(),
  })
  .passthrough();

const passkeyIdentitySchema = z.object({
  did: z.string().refine(isValidDid, { message: "identity.did is not a valid did:key value" }),
  credentialId: z.string().min(1),
  publicKey: z.instanceof(Uint8Array).refine((bytes) => bytes.length > 0, {
    message: "identity.publicKey must not be empty",
  }),
  counter: z.number().int().nonnegative(),
  transports: z.array(z.string()).optional(),
});

const verifyPasskeyAssertionParamsSchema = z.object({
  identity: passkeyIdentitySchema,
  expectedChallenge: z.string().min(1),
  expectedOrigin: z.string().min(1),
  expectedRPID: z.string().min(1),
  response: authenticationResponseJsonSchema,
});

export interface VerifyPasskeyAssertionParams {
  /** The stored identity record this assertion claims to authenticate as. */
  identity: PasskeyIdentity;
  /** The base64url challenge issued for this authentication ceremony. */
  expectedChallenge: string;
  /** The origin the ceremony is expected to have occurred on. */
  expectedOrigin: string;
  /** The RP ID the ceremony is expected to have occurred on. */
  expectedRPID: string;
  /** The AuthenticationResponseJSON returned by the browser's `navigator.credentials.get()` call. */
  response: AuthenticationResponseJSON;
}

export interface VerifyPasskeyAssertionResult {
  /** Whether the assertion's signature verified against the stored identity's public key. */
  verified: boolean;
  /**
   * The signature counter to persist for this identity going forward.
   * Equal to `identity.counter` when `verified` is `false` (nothing to update).
   */
  newCounter: number;
}

/**
 * Returns true if advancing an authenticator's reported signature counter
 * from `previousCounter` to `nextCounter` is consistent with WebAuthn Level 2
 * guidance: the counter must strictly increase, UNLESS the authenticator
 * doesn't implement counters at all, in which case both values are always 0.
 *
 * A same-or-lower nonzero counter is the textbook signal of a cloned
 * authenticator (the clone and the original both incrementing from the same
 * baseline), so that case must be rejected.
 */
function isCounterAdvanceValid(previousCounter: number, nextCounter: number): boolean {
  if (previousCounter === 0 && nextCounter === 0) {
    return true;
  }
  return nextCounter > previousCounter;
}

/**
 * Verify a WebAuthn authentication assertion against a stored `PasskeyIdentity`.
 *
 * This is a thin, security-hardened wrapper around
 * `@simplewebauthn/server`'s `verifyAuthenticationResponse` — it does not
 * reimplement any cryptography. It adds:
 *
 * - zod validation of all inputs (throws `IdVerificationError` with code
 *   `INVALID_INPUT` on malformed input — a programmer error, not a failed login).
 * - An explicit, defense-in-depth signature-counter monotonicity check
 *   (throws `IdVerificationError` with code `REPLAY_DETECTED` if violated),
 *   on top of whatever the underlying library already enforces.
 *
 * A routine failed signature (wrong key, tampered assertion, expired
 * challenge, etc.) is NOT an error: it resolves to `{ verified: false,
 * newCounter: identity.counter }`. Only programmer errors and detected
 * replay/cloning attempts throw.
 */
export async function verifyPasskeyAssertion(
  params: VerifyPasskeyAssertionParams,
): Promise<VerifyPasskeyAssertionResult> {
  const parseResult = verifyPasskeyAssertionParamsSchema.safeParse(params);
  if (!parseResult.success) {
    throw new IdVerificationError(`Invalid verifyPasskeyAssertion input: ${parseResult.error.message}`, "INVALID_INPUT");
  }
  const { identity, expectedChallenge, expectedOrigin, expectedRPID, response } = parseResult.data;

  const credential: WebAuthnCredential = {
    id: identity.credentialId,
    publicKey: identity.publicKey,
    counter: identity.counter,
  };
  if (identity.transports !== undefined) {
    credential.transports = identity.transports as NonNullable<WebAuthnCredential["transports"]>;
  }

  let verification: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
  try {
    verification = await verifyAuthenticationResponse({
      response: response as AuthenticationResponseJSON,
      expectedChallenge,
      expectedOrigin,
      expectedRPID,
      credential,
    });
  } catch (cause) {
    // @simplewebauthn/server itself detects a non-advancing signature
    // counter and throws for it (see its internal cloned-authenticator
    // check). Surface that as our typed replay error rather than a bare
    // library exception. Any other throw here reflects a malformed
    // response/options combination rather than a routine failed signature,
    // so it's likewise a programmer error, not a `{ verified: false }` case.
    const message = cause instanceof Error ? cause.message : String(cause);
    if (/counter/i.test(message)) {
      throw new IdVerificationError(
        `Replay detected: authenticator signature counter did not advance (${message})`,
        "REPLAY_DETECTED",
        { cause },
      );
    }
    throw new IdVerificationError(`WebAuthn assertion verification failed: ${message}`, "VERIFICATION_FAILED", {
      cause,
    });
  }

  if (!verification.verified) {
    return { verified: false, newCounter: identity.counter };
  }

  const newCounter = verification.authenticationInfo.newCounter;

  // Defense in depth: enforce monotonicity ourselves too, independent of
  // whatever the underlying library version does internally.
  if (!isCounterAdvanceValid(identity.counter, newCounter)) {
    throw new IdVerificationError(
      `Replay detected: signature counter did not advance (stored=${identity.counter}, received=${newCounter})`,
      "REPLAY_DETECTED",
    );
  }

  return { verified: true, newCounter };
}
