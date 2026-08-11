import { generateKeyPairSync } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const verifyAuthenticationResponseMock = vi.fn();

vi.mock("@simplewebauthn/server", () => ({
  verifyAuthenticationResponse: verifyAuthenticationResponseMock,
}));

// Imported after the mock is registered so `verify.ts` picks up the mocked module.
const { verifyPasskeyAssertion } = await import("./verify.js");
const { IdVerificationError } = await import("./errors.js");
const { deriveDidFromCosePublicKey } = await import("./did.js");
const { encodeCoseKeyMap } = await import("./test-utils/cose-encode.js");

// Self-derived (rather than a hardcoded/memorized string) so it's guaranteed valid.
function makeEd25519CoseKey(): Uint8Array {
  const { publicKey } = generateKeyPairSync("ed25519");
  const jwk = publicKey.export({ format: "jwk" }) as { x: string };
  return encodeCoseKeyMap([
    [1, 1], // kty: OKP
    [3, -8], // alg: EdDSA
    [-1, 6], // crv: Ed25519
    [-2, new Uint8Array(Buffer.from(jwk.x, "base64url"))],
  ]);
}

const VALID_ED25519_DID = deriveDidFromCosePublicKey(makeEd25519CoseKey());

function makeIdentity(counter: number) {
  return {
    did: VALID_ED25519_DID,
    credentialId: "credential-id-123",
    publicKey: new Uint8Array([1, 2, 3, 4]),
    counter,
    transports: ["internal"],
  };
}

function makeResponse() {
  return {
    id: "credential-id-123",
    rawId: "credential-id-123",
    type: "public-key" as const,
    response: {
      clientDataJSON: "eyJ0eXBlIjoid2ViYXV0aG4uZ2V0In0",
      authenticatorData: "AAAAAA",
      signature: "MEUCIQ",
    },
    clientExtensionResults: {},
  };
}

function baseParams(counter: number) {
  return {
    identity: makeIdentity(counter),
    expectedChallenge: "some-challenge",
    expectedOrigin: "https://example.com",
    expectedRPID: "example.com",
    response: makeResponse(),
  };
}

function mockAuthenticationInfo(overrides: { newCounter: number }) {
  return {
    credentialID: "credential-id-123",
    newCounter: overrides.newCounter,
    userVerified: true,
    credentialDeviceType: "singleDevice" as const,
    credentialBackedUp: false,
    origin: "https://example.com",
    rpID: "example.com",
  };
}

beforeEach(() => {
  verifyAuthenticationResponseMock.mockReset();
});

describe("verifyPasskeyAssertion", () => {
  it("returns { verified: true, newCounter } when the signature verifies and the counter advances", async () => {
    verifyAuthenticationResponseMock.mockResolvedValue({
      verified: true,
      authenticationInfo: mockAuthenticationInfo({ newCounter: 6 }),
    });

    const result = await verifyPasskeyAssertion(baseParams(5));

    expect(result).toEqual({ verified: true, newCounter: 6 });
    expect(verifyAuthenticationResponseMock).toHaveBeenCalledOnce();
  });

  it("returns { verified: false } for a normal failed signature, without throwing", async () => {
    verifyAuthenticationResponseMock.mockResolvedValue({
      verified: false,
      authenticationInfo: mockAuthenticationInfo({ newCounter: 0 }),
    });

    const result = await verifyPasskeyAssertion(baseParams(5));

    expect(result).toEqual({ verified: false, newCounter: 5 });
  });

  it("allows both counters to be 0 (authenticators that never report a counter)", async () => {
    verifyAuthenticationResponseMock.mockResolvedValue({
      verified: true,
      authenticationInfo: mockAuthenticationInfo({ newCounter: 0 }),
    });

    const result = await verifyPasskeyAssertion(baseParams(0));

    expect(result).toEqual({ verified: true, newCounter: 0 });
  });

  it("throws IdVerificationError (REPLAY_DETECTED) when the counter does not advance, even if the library reports verified:true", async () => {
    // Defense-in-depth: our own monotonicity check must catch this independent of the library.
    verifyAuthenticationResponseMock.mockResolvedValue({
      verified: true,
      authenticationInfo: mockAuthenticationInfo({ newCounter: 5 }),
    });

    await expect(verifyPasskeyAssertion(baseParams(5))).rejects.toMatchObject({
      name: "IdVerificationError",
      code: "REPLAY_DETECTED",
    });
  });

  it("throws IdVerificationError (REPLAY_DETECTED) when the counter regresses", async () => {
    verifyAuthenticationResponseMock.mockResolvedValue({
      verified: true,
      authenticationInfo: mockAuthenticationInfo({ newCounter: 3 }),
    });

    await expect(verifyPasskeyAssertion(baseParams(5))).rejects.toBeInstanceOf(IdVerificationError);
  });

  it("wraps the underlying library's own cloned-authenticator detection as REPLAY_DETECTED", async () => {
    verifyAuthenticationResponseMock.mockRejectedValue(
      new Error("Response counter value 3 was lower than expected 5"),
    );

    await expect(verifyPasskeyAssertion(baseParams(5))).rejects.toMatchObject({
      name: "IdVerificationError",
      code: "REPLAY_DETECTED",
    });
  });

  it("wraps other library-thrown errors as VERIFICATION_FAILED, not a silent false", async () => {
    verifyAuthenticationResponseMock.mockRejectedValue(new Error("Unexpected authenticator data flags"));

    await expect(verifyPasskeyAssertion(baseParams(5))).rejects.toMatchObject({
      name: "IdVerificationError",
      code: "VERIFICATION_FAILED",
    });
  });

  it("throws IdVerificationError (INVALID_INPUT) for an invalid did, without calling the verifier", async () => {
    const params = baseParams(5);
    params.identity.did = "not-a-valid-did";

    await expect(verifyPasskeyAssertion(params)).rejects.toMatchObject({
      name: "IdVerificationError",
      code: "INVALID_INPUT",
    });
    expect(verifyAuthenticationResponseMock).not.toHaveBeenCalled();
  });

  it("throws IdVerificationError (INVALID_INPUT) for a malformed response payload", async () => {
    const params = baseParams(5);
    // @ts-expect-error intentionally malformed for the test
    params.response = { id: "x" };

    await expect(verifyPasskeyAssertion(params)).rejects.toMatchObject({
      name: "IdVerificationError",
      code: "INVALID_INPUT",
    });
    expect(verifyAuthenticationResponseMock).not.toHaveBeenCalled();
  });

  it("throws IdVerificationError (INVALID_INPUT) for a negative counter", async () => {
    const params = baseParams(-1);

    await expect(verifyPasskeyAssertion(params)).rejects.toMatchObject({
      name: "IdVerificationError",
      code: "INVALID_INPUT",
    });
    expect(verifyAuthenticationResponseMock).not.toHaveBeenCalled();
  });
});
