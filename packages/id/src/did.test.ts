import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { deriveDidFromCosePublicKey, isValidDid } from "./did.js";
import { multibaseBase58btcDecode } from "./encoding.js";
import { IdVerificationError } from "./errors.js";
import { encodeCoseKeyMap } from "./test-utils/cose-encode.js";

/** did:key's raw byte layout is multicodec-prefix + raw key. Decode it back for exact assertions. */
function decodeDidKeyBytes(did: string): Uint8Array {
  return multibaseBase58btcDecode(did.slice("did:key:".length));
}

const COSE_KTY = { OKP: 1, EC2: 2 } as const;
const COSE_ALG = { ES256: -7, EDDSA: -8 } as const;
const COSE_CRV = { P256: 1, ED25519: 6 } as const;
const COSE_LABEL = { KTY: 1, ALG: 3, CRV: -1, X: -2, Y: -3 } as const;

function base64urlToBytes(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, "base64url"));
}

/** Generate a real P-256 keypair and hand-encode its public key as a COSE_Key (EC2/ES256). */
function generateP256CosePublicKey(): Uint8Array {
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  return encodeCoseKeyMap([
    [COSE_LABEL.KTY, COSE_KTY.EC2],
    [COSE_LABEL.ALG, COSE_ALG.ES256],
    [COSE_LABEL.CRV, COSE_CRV.P256],
    [COSE_LABEL.X, base64urlToBytes(jwk.x)],
    [COSE_LABEL.Y, base64urlToBytes(jwk.y)],
  ]);
}

/** Generate a real Ed25519 keypair and hand-encode its public key as a COSE_Key (OKP/EdDSA). */
function generateEd25519CosePublicKey(): Uint8Array {
  const { publicKey } = generateKeyPairSync("ed25519");
  const jwk = publicKey.export({ format: "jwk" }) as { x: string };
  return encodeCoseKeyMap([
    [COSE_LABEL.KTY, COSE_KTY.OKP],
    [COSE_LABEL.ALG, COSE_ALG.EDDSA],
    [COSE_LABEL.CRV, COSE_CRV.ED25519],
    [COSE_LABEL.X, base64urlToBytes(jwk.x)],
  ]);
}

describe("deriveDidFromCosePublicKey", () => {
  it("derives a well-formed did:key for a P-256 (EC2/ES256) COSE key", () => {
    const cose = generateP256CosePublicKey();
    const did = deriveDidFromCosePublicKey(cose);

    expect(did).toMatch(/^did:key:z[1-9A-HJ-NP-Za-km-z]+$/);
    expect(isValidDid(did)).toBe(true);

    // Decode back to raw bytes and check the exact multicodec prefix (0x80, 0x24 = p256-pub)
    // and total length (2-byte prefix + 33-byte compressed SEC1 point).
    const decoded = decodeDidKeyBytes(did);
    expect(Array.from(decoded.slice(0, 2))).toEqual([0x80, 0x24]);
    expect(decoded.length).toBe(2 + 33);
    // Compressed point parity byte must be 0x02 or 0x03.
    expect([0x02, 0x03]).toContain(decoded[2]);
  });

  it("derives a well-formed did:key for an Ed25519 (OKP/EdDSA) COSE key", () => {
    const cose = generateEd25519CosePublicKey();
    const did = deriveDidFromCosePublicKey(cose);

    expect(did).toMatch(/^did:key:z[1-9A-HJ-NP-Za-km-z]+$/);
    expect(isValidDid(did)).toBe(true);

    // Decode back to raw bytes and check the exact multicodec prefix (0xed, 0x01 = ed25519-pub)
    // and total length (2-byte prefix + 32-byte raw public key).
    const decoded = decodeDidKeyBytes(did);
    expect(Array.from(decoded.slice(0, 2))).toEqual([0xed, 0x01]);
    expect(decoded.length).toBe(2 + 32);
  });

  it("is deterministic: the same COSE bytes always produce the same DID", () => {
    const cose = generateP256CosePublicKey();
    expect(deriveDidFromCosePublicKey(cose)).toBe(deriveDidFromCosePublicKey(cose));

    const ed25519Cose = generateEd25519CosePublicKey();
    expect(deriveDidFromCosePublicKey(ed25519Cose)).toBe(deriveDidFromCosePublicKey(ed25519Cose));
  });

  it("produces different DIDs for different keypairs", () => {
    const didA = deriveDidFromCosePublicKey(generateP256CosePublicKey());
    const didB = deriveDidFromCosePublicKey(generateP256CosePublicKey());
    expect(didA).not.toBe(didB);
  });

  it("throws IdVerificationError for an unsupported COSE key type", () => {
    const cose = encodeCoseKeyMap([
      [COSE_LABEL.KTY, 4], // symmetric key type, not supported
      [COSE_LABEL.ALG, 5],
    ]);
    expect(() => deriveDidFromCosePublicKey(cose)).toThrow(IdVerificationError);
    try {
      deriveDidFromCosePublicKey(cose);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(IdVerificationError);
      expect((error as InstanceType<typeof IdVerificationError>).code).toBe("UNSUPPORTED_COSE_KEY");
    }
  });

  it("throws IdVerificationError for an unsupported curve on an EC2 key", () => {
    const cose = encodeCoseKeyMap([
      [COSE_LABEL.KTY, COSE_KTY.EC2],
      [COSE_LABEL.CRV, 2], // P-384, not supported
      [COSE_LABEL.X, new Uint8Array(32)],
      [COSE_LABEL.Y, new Uint8Array(32)],
    ]);
    expect(() => deriveDidFromCosePublicKey(cose)).toThrow(IdVerificationError);
  });

  it("throws IdVerificationError for malformed (non-CBOR) bytes", () => {
    const garbage = new Uint8Array([0xff, 0xff, 0xff, 0xff]);
    expect(() => deriveDidFromCosePublicKey(garbage)).toThrow(IdVerificationError);
  });

  it("throws IdVerificationError for empty input", () => {
    expect(() => deriveDidFromCosePublicKey(new Uint8Array(0))).toThrow(IdVerificationError);
  });
});

describe("isValidDid", () => {
  it("accepts DIDs this package derives", () => {
    expect(isValidDid(deriveDidFromCosePublicKey(generateP256CosePublicKey()))).toBe(true);
    expect(isValidDid(deriveDidFromCosePublicKey(generateEd25519CosePublicKey()))).toBe(true);
  });

  it("rejects non-did:key strings", () => {
    expect(isValidDid("not-a-did")).toBe(false);
    expect(isValidDid("did:web:example.com")).toBe(false);
    expect(isValidDid("")).toBe(false);
  });

  it("rejects did:key strings with invalid base58 characters", () => {
    // '0', 'O', 'I', 'l' are excluded from the base58btc alphabet.
    expect(isValidDid("did:key:z0OIl")).toBe(false);
  });

  it("rejects a well-formed-looking did:key with an unrecognized multicodec prefix", () => {
    // Valid base58btc, but decodes to bytes that don't start with a known prefix/length.
    expect(isValidDid("did:key:z1111111111111111111111111")).toBe(false);
  });

  it("never throws, even on adversarial input", () => {
    expect(() => isValidDid("did:key:z" + "1".repeat(10000))).not.toThrow();
    expect(() => isValidDid("did:key:")).not.toThrow();
  });
});
