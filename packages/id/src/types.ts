/**
 * The durable, storable record of a registered passkey.
 *
 * Deliberately public-key-only: there is no field here, anywhere in this
 * package, or in any type this package exports, that could hold private
 * key material. `@kya-os/id` is a verifier — it derives DIDs from public
 * keys and checks signatures against them, full stop.
 */
export interface PasskeyIdentity {
  /** The did:key derived from this passkey's public key via `deriveDidFromCosePublicKey`. */
  did: string;
  /** Base64URL-encoded WebAuthn credential ID, as returned by the authenticator. */
  credentialId: string;
  /**
   * The credential's public key, as COSE_Key-encoded bytes — the same bytes
   * returned by `@simplewebauthn/server`'s registration verification
   * (`registrationInfo.credential.publicKey`) and the same bytes that were
   * passed to `deriveDidFromCosePublicKey` to produce `did`.
   */
  publicKey: Uint8Array;
  /** The last known signature counter reported by the authenticator. */
  counter: number;
  /** Optional transport hints (e.g. "internal", "hybrid", "usb") reported at registration time. */
  transports?: string[];
}
