/**
 * Machine-readable error codes surfaced by this package.
 *
 * These are intentionally narrow: `@kya-os/id` is a verifier-only package,
 * so almost every failure mode is either "the caller passed something
 * malformed" (programmer error) or "a cloned/rolled-back authenticator was
 * detected" (a genuine security event). Neither of those should be
 * swallowed into a plain `boolean`.
 */
export type IdErrorCode =
  | "INVALID_INPUT"
  | "UNSUPPORTED_COSE_KEY"
  | "MALFORMED_COSE_KEY"
  | "INVALID_DID"
  | "REPLAY_DETECTED"
  | "VERIFICATION_FAILED";

/**
 * Typed error thrown by `@kya-os/id` for programmer errors, malformed
 * inputs, and detected replay/cloning attempts.
 *
 * This is deliberately NOT thrown for an ordinary failed signature check
 * during `verifyPasskeyAssertion` — that case resolves the promise with
 * `{ verified: false }` instead, since a failed assertion is an expected,
 * routine outcome of authentication rather than an exceptional one.
 */
export class IdVerificationError extends Error {
  public readonly code: IdErrorCode;

  constructor(message: string, code: IdErrorCode, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "IdVerificationError";
    this.code = code;
    Object.setPrototypeOf(this, IdVerificationError.prototype);
  }
}
