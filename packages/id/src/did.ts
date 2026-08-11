import { z } from "zod";
import { decodeCoseKeyMap } from "./cose-cbor.js";
import { concatBytes, multibaseBase58btcDecode, multibaseBase58btcEncode, varintEncode } from "./encoding.js";
import { IdVerificationError } from "./errors.js";

/**
 * COSE key type identifiers (RFC 9053 section 7).
 * Passkeys in practice only ever produce EC2 (P-256/ES256) or OKP (Ed25519/EdDSA) keys.
 */
const COSE_KTY = {
  OKP: 1,
  EC2: 2,
} as const;

/** COSE elliptic curve identifiers (RFC 9053 section 7.1). */
const COSE_CRV = {
  P256: 1,
  ED25519: 6,
} as const;

/** COSE map keys shared by EC2 and OKP key structures. */
const COSE_KEY_LABEL = {
  KTY: 1,
  ALG: 3,
  CRV: -1,
  X: -2,
  Y: -3,
} as const;

/**
 * Multicodec codes (https://github.com/multiformats/multicodec/blob/master/table.csv)
 * for the raw public key formats did:key uses.
 */
const MULTICODEC_P256_PUB = 0x1200;
const MULTICODEC_ED25519_PUB = 0xed;

const P256_MULTICODEC_PREFIX = varintEncode(MULTICODEC_P256_PUB);
const ED25519_MULTICODEC_PREFIX = varintEncode(MULTICODEC_ED25519_PUB);

const P256_RAW_KEY_LENGTH = 33; // SEC1 compressed point: 1-byte parity + 32-byte x
const ED25519_RAW_KEY_LENGTH = 32; // raw public key
const P256_COORDINATE_LENGTH = 32;

const cosePublicKeyInputSchema = z.instanceof(Uint8Array).refine((bytes) => bytes.length > 0, {
  message: "COSE public key bytes must not be empty",
});

/**
 * Compress an uncompressed SEC1 EC point (x, y) into the 33-byte compressed
 * form did:key's P-256 multicodec expects: a single parity-indicating byte
 * (0x02 for even y, 0x03 for odd y) followed by the 32-byte x-coordinate.
 *
 * This is pure byte-level bookkeeping, not elliptic curve math — no curve
 * arithmetic is required to compress a point given both coordinates.
 */
function compressP256Point(x: Uint8Array, y: Uint8Array): Uint8Array {
  const lastYByte = y[y.length - 1];
  if (lastYByte === undefined) {
    throw new IdVerificationError("COSE EC2 key has an empty y-coordinate", "MALFORMED_COSE_KEY");
  }
  const parityByte = lastYByte % 2 === 0 ? 0x02 : 0x03;
  return concatBytes(new Uint8Array([parityByte]), x);
}

function deriveP256Did(cose: Map<number, number | Uint8Array>): string {
  const crv = cose.get(COSE_KEY_LABEL.CRV);
  const x = cose.get(COSE_KEY_LABEL.X);
  const y = cose.get(COSE_KEY_LABEL.Y);

  if (crv !== COSE_CRV.P256) {
    throw new IdVerificationError(
      `Unsupported EC2 curve identifier: ${String(crv)} (only P-256 is supported)`,
      "UNSUPPORTED_COSE_KEY",
    );
  }
  if (!(x instanceof Uint8Array) || !(y instanceof Uint8Array)) {
    throw new IdVerificationError("COSE EC2 key is missing x/y coordinates", "MALFORMED_COSE_KEY");
  }
  if (x.length !== P256_COORDINATE_LENGTH || y.length !== P256_COORDINATE_LENGTH) {
    throw new IdVerificationError(
      `COSE EC2 P-256 coordinates must be ${P256_COORDINATE_LENGTH} bytes each`,
      "MALFORMED_COSE_KEY",
    );
  }

  const rawKey = compressP256Point(x, y);
  const multicodecKey = concatBytes(P256_MULTICODEC_PREFIX, rawKey);
  return `did:key:${multibaseBase58btcEncode(multicodecKey)}`;
}

function deriveEd25519Did(cose: Map<number, number | Uint8Array>): string {
  const crv = cose.get(COSE_KEY_LABEL.CRV);
  const x = cose.get(COSE_KEY_LABEL.X);

  if (crv !== COSE_CRV.ED25519) {
    throw new IdVerificationError(
      `Unsupported OKP curve identifier: ${String(crv)} (only Ed25519 is supported)`,
      "UNSUPPORTED_COSE_KEY",
    );
  }
  if (!(x instanceof Uint8Array)) {
    throw new IdVerificationError("COSE OKP key is missing its public key (x)", "MALFORMED_COSE_KEY");
  }
  if (x.length !== ED25519_RAW_KEY_LENGTH) {
    throw new IdVerificationError(
      `COSE OKP Ed25519 public key must be ${ED25519_RAW_KEY_LENGTH} bytes`,
      "MALFORMED_COSE_KEY",
    );
  }

  const multicodecKey = concatBytes(ED25519_MULTICODEC_PREFIX, x);
  return `did:key:${multibaseBase58btcEncode(multicodecKey)}`;
}

/**
 * Derive a stable `did:key:z...` identifier from a COSE-encoded public key,
 * such as the `credentialPublicKey` returned by `@simplewebauthn/server`'s
 * attestation verification result.
 *
 * Supports the two COSE key types passkey authenticators produce in
 * practice: EC2 P-256 (ES256, alg -7) and OKP Ed25519 (EdDSA, alg -8).
 * The derivation is pure and deterministic: the same public key bytes
 * always produce the same DID, and no private key material is ever
 * involved.
 *
 * @throws {IdVerificationError} if the bytes aren't a valid COSE_Key, or
 * describe a key type/curve this package doesn't support.
 */
export function deriveDidFromCosePublicKey(cosePublicKeyBytes: Uint8Array): string {
  const parseResult = cosePublicKeyInputSchema.safeParse(cosePublicKeyBytes);
  if (!parseResult.success) {
    throw new IdVerificationError(
      `Invalid COSE public key input: ${parseResult.error.message}`,
      "INVALID_INPUT",
    );
  }

  let cose: Map<number, number | Uint8Array>;
  try {
    cose = decodeCoseKeyMap(parseResult.data);
  } catch (cause) {
    throw new IdVerificationError("Failed to decode COSE public key bytes as a COSE_Key map", "MALFORMED_COSE_KEY", {
      cause,
    });
  }

  const kty = cose.get(COSE_KEY_LABEL.KTY);
  switch (kty) {
    case COSE_KTY.EC2:
      return deriveP256Did(cose);
    case COSE_KTY.OKP:
      return deriveEd25519Did(cose);
    default:
      throw new IdVerificationError(
        `Unsupported COSE key type: ${String(kty)} (only EC2/P-256 and OKP/Ed25519 are supported)`,
        "UNSUPPORTED_COSE_KEY",
      );
  }
}

const DID_KEY_SHAPE_PATTERN = /^did:key:z[1-9A-HJ-NP-Za-km-z]+$/;

/**
 * Structurally validate a `did:key` string produced by this package: it
 * must have the `did:key:z...` shape, decode as valid base58btc, and carry
 * a multicodec prefix + key length this package recognizes (P-256
 * compressed point or raw Ed25519 key).
 *
 * This never throws — it is a predicate, not an assertion.
 */
export function isValidDid(did: string): boolean {
  if (typeof did !== "string" || !DID_KEY_SHAPE_PATTERN.test(did)) {
    return false;
  }

  const multibaseValue = did.slice("did:key:".length);

  let decoded: Uint8Array;
  try {
    decoded = multibaseBase58btcDecode(multibaseValue);
  } catch {
    return false;
  }

  if (startsWith(decoded, ED25519_MULTICODEC_PREFIX)) {
    return decoded.length === ED25519_MULTICODEC_PREFIX.length + ED25519_RAW_KEY_LENGTH;
  }
  if (startsWith(decoded, P256_MULTICODEC_PREFIX)) {
    return decoded.length === P256_MULTICODEC_PREFIX.length + P256_RAW_KEY_LENGTH;
  }
  return false;
}

function startsWith(bytes: Uint8Array, prefix: Uint8Array): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}
