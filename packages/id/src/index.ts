/**
 * @kya-os/id — verifier-only, passkey-bound DIDs.
 *
 * This package NEVER generates, holds, or uses a private key. It only:
 *   1. Derives a stable `did:key` identifier from a passkey's public key
 *      (`deriveDidFromCosePublicKey`), and
 *   2. Verifies WebAuthn authentication assertions against a stored public
 *      key/DID (`verifyPasskeyAssertion`), delegating all cryptographic
 *      verification to `@simplewebauthn/server`.
 *
 * The actual WebAuthn ceremonies (`navigator.credentials.create()` /
 * `.get()`) happen in the browser, driven by application code — this
 * package is the server-side verifier that sits behind them.
 */

export { deriveDidFromCosePublicKey, isValidDid } from "./did.js";
export { IdVerificationError, type IdErrorCode } from "./errors.js";
export type { PasskeyIdentity } from "./types.js";
export {
  verifyPasskeyAssertion,
  type VerifyPasskeyAssertionParams,
  type VerifyPasskeyAssertionResult,
} from "./verify.js";
