# @kya-os/id

Verifier-only, passkey-bound [`did:key`](https://w3c-ccg.github.io/did-method-key/) identifiers.

This package derives a stable decentralized identifier from a WebAuthn passkey's public key, and verifies WebAuthn authentication assertions against it. It **never generates, stores, or uses a private key** — it is a pure verifier that sits behind your application's WebAuthn ceremonies.

## Why

Passkeys already give you a public/private keypair per (user, relying party, authenticator) with hardware-backed private key custody. `@kya-os/id` turns the public half into a stable, self-certifying identifier (`did:key:z...`) you can use to name a human or an AI agent, without your server ever touching a private key or running its own PKI.

## Install

```bash
npm install @kya-os/id
```

Peer requirement: your app performs the actual WebAuthn ceremonies (`navigator.credentials.create()` / `.get()`) and registration verification (e.g. with [`@simplewebauthn/server`](https://simplewebauthn.dev/)) — this package picks up from the resulting COSE public key.

## Usage

### 1. Derive a DID at registration time

```ts
import { verifyRegistrationResponse } from "@simplewebauthn/server";
import { deriveDidFromCosePublicKey } from "@kya-os/id";

const { registrationInfo } = await verifyRegistrationResponse({
  response,
  expectedChallenge,
  expectedOrigin,
  expectedRPID,
});

const did = deriveDidFromCosePublicKey(registrationInfo.credential.publicKey);
// => "did:key:zDnaej4NHT7...' or "did:key:z6Mkf..." depending on algorithm

// Persist this alongside the credential:
const identity = {
  did,
  credentialId: registrationInfo.credential.id,
  publicKey: registrationInfo.credential.publicKey,
  counter: registrationInfo.credential.counter,
  transports: registrationInfo.credential.transports,
};
```

### 2. Verify an assertion at login time

```ts
import { verifyPasskeyAssertion } from "@kya-os/id";

const { verified, newCounter } = await verifyPasskeyAssertion({
  identity, // the PasskeyIdentity you stored above
  expectedChallenge,
  expectedOrigin,
  expectedRPID,
  response, // the browser's AuthenticationResponseJSON
});

if (verified) {
  // persist newCounter, authenticate as `identity.did`
}
```

### 3. Validate a DID string

```ts
import { isValidDid } from "@kya-os/id";

isValidDid("did:key:z6Mkf..."); // true — never throws
```

## Supported key types

Both COSE key types passkey authenticators produce in practice:

| Authenticator algorithm | COSE `kty`/`crv` | Multicodec |
| --- | --- | --- |
| ES256 (P-256) | EC2 / P-256 | `0x1200` (compressed SEC1 point) |
| EdDSA (Ed25519) | OKP / Ed25519 | `0xed` (raw public key) |

Any other key type throws `IdVerificationError` with code `UNSUPPORTED_COSE_KEY`.

## Security model

- **No private keys, anywhere.** No type or function in this package can hold or produce private key material. It only derives identifiers from, and verifies signatures against, public keys.
- **No cryptographic primitives reimplemented.** Signature verification is delegated entirely to `@simplewebauthn/server`; this package only adds input validation and replay-detection bookkeeping around it.
- **Hand-rolled CBOR/multibase, deliberately minimal.** COSE_Key parsing uses an in-package CBOR decoder scoped to exactly the flat-map-of-ints-and-byte-strings shape a COSE_Key is (RFC 9053) — no indefinite-length items, tags, or nesting are accepted, so it can't be coerced into parsing anything else. Base58btc/varint encoding is similarly hand-rolled to avoid pulling in a general-purpose multiformats dependency for a few dozen lines of logic.
- **Signature counter replay detection**, independent of whatever the underlying WebAuthn library enforces: a same-or-lower nonzero counter is rejected as a likely cloned authenticator.
  - **Known tradeoff**: some synced passkeys (e.g. iCloud Keychain, Google Password Manager) don't track per-device counters reliably and may report `0` on every assertion, or may transition from a nonzero counter to `0` after a sync event. This library treats `(previous > 0) → (next == 0)` as replay, which is the conservative/fail-closed choice — it will correctly catch cloned authenticators but can, in principle, false-positive on an inconsistent synced-passkey implementation. If you support such authenticators and hit this, treat it as a signal to weigh counter strictness against your own threat model, not as a bug in this package.
- All public API inputs are validated with `zod`; malformed input throws `IdVerificationError` rather than failing silently or crashing inside a dependency.
- No network calls, no `eval`, no dynamic `require` — this package is pure and fully offline.

## API

```ts
function deriveDidFromCosePublicKey(cosePublicKeyBytes: Uint8Array): string;
function isValidDid(did: string): boolean; // never throws

interface PasskeyIdentity {
  did: string;
  credentialId: string;
  publicKey: Uint8Array; // COSE_Key bytes
  counter: number;
  transports?: string[];
}

function verifyPasskeyAssertion(params: {
  identity: PasskeyIdentity;
  expectedChallenge: string;
  expectedOrigin: string;
  expectedRPID: string;
  response: AuthenticationResponseJSON; // from @simplewebauthn/server
}): Promise<{ verified: boolean; newCounter: number }>;

class IdVerificationError extends Error {
  code:
    | "INVALID_INPUT"
    | "UNSUPPORTED_COSE_KEY"
    | "MALFORMED_COSE_KEY"
    | "INVALID_DID"
    | "REPLAY_DETECTED"
    | "VERIFICATION_FAILED";
}
```

## Development

```bash
npm install
npm test        # vitest
npm run typecheck
npm run build    # tsup -> dist/
```

## License

MIT © Anna Kislenkova
