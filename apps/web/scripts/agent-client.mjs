#!/usr/bin/env node
/**
 * Reference AI-agent client for Hobbsidian's DID-authenticated agent API
 * (src/app/api/agents/*).
 *
 * This is a REFERENCE IMPLEMENTATION, not a production SDK: it stores its
 * private key in plaintext on disk (see IDENTITY_FILE below), which is
 * fine for testing/demonstration but not how a real agent deployment
 * should manage key material. It deliberately lives outside @kya-os/id —
 * that package is verifier-only by design and must never contain signing
 * code — so this script is the "other half": it generates a keypair,
 * derives a did:key from the public half (using @kya-os/id itself, the
 * same way any consumer would), and constructs real WebAuthn-shaped
 * authentication assertions to prove possession of the private half. The
 * Hobbsidian server only ever sees the public key.
 *
 * Usage (from apps/web):
 *   node scripts/agent-client.mjs register [label]
 *   node scripts/agent-client.mjs list-files
 *   node scripts/agent-client.mjs read-file <fileId>
 *
 * Env vars:
 *   HOBBSIDIAN_URL       Base URL of the server (default http://localhost:3000)
 *   AGENT_IDENTITY_FILE  Where to persist the generated identity
 *                        (default ./.agent-identity.json, next to this script)
 */
import { generateKeyPairSync, sign as cryptoSign, randomBytes, createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const HOBBSIDIAN_URL = process.env.HOBBSIDIAN_URL ?? "http://localhost:3000";
const IDENTITY_FILE =
  process.env.AGENT_IDENTITY_FILE ?? path.join(path.dirname(fileURLToPath(import.meta.url)), ".agent-identity.json");

// ---------------------------------------------------------------------------
// COSE_Key encoding (minimal, EC2/P-256 only — mirrors what @kya-os/id's
// test suite uses to build test vectors, since passkeys and this reference
// client both need to produce the same COSE_Key shape).
// ---------------------------------------------------------------------------

function encodeUnsigned(majorType, value) {
  const head = majorType << 5;
  if (value <= 23) return Uint8Array.of(head | value);
  if (value <= 0xff) return Uint8Array.of(head | 24, value);
  throw new RangeError(`value ${value} too large for this minimal encoder`);
}

function encodeNegative(n) {
  return encodeUnsigned(1, -1 - n);
}

function encodeBytes(bytes) {
  const head = encodeUnsigned(2, bytes.length);
  return concatBytes(head, bytes);
}

function concatBytes(...chunks) {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** Encode a P-256 (x, y) public key point as a COSE_Key map (kty=EC2, alg=ES256, crv=P-256). */
function encodeCoseP256PublicKey(x, y) {
  const mapHeader = encodeUnsigned(5, 5); // 5 key-value pairs
  const entries = concatBytes(
    encodeUnsigned(0, 1),
    encodeUnsigned(0, 2), // kty: EC2
    encodeUnsigned(0, 3),
    encodeNegative(-7), // alg: ES256
    encodeNegative(-1),
    encodeUnsigned(0, 1), // crv: P-256
    encodeNegative(-2),
    encodeBytes(x),
    encodeNegative(-3),
    encodeBytes(y),
  );
  return concatBytes(mapHeader, entries);
}

// ---------------------------------------------------------------------------
// Identity: generate once, persist, reuse across invocations.
// ---------------------------------------------------------------------------

function generateIdentity(label) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = publicKey.export({ format: "jwk" });
  const x = Buffer.from(jwk.x, "base64url");
  const y = Buffer.from(jwk.y, "base64url");
  const coseKey = encodeCoseP256PublicKey(x, y);
  const credentialId = randomBytes(16).toString("base64url");
  const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" });

  return {
    label: label ?? "Reference agent",
    credentialId,
    publicKeyCoseBase64: Buffer.from(coseKey).toString("base64"),
    privateKeyPem,
    // Monotonically increasing across the identity's lifetime — see
    // nextCounter() below for why this is seconds-since-epoch, not 0.
  };
}

function loadIdentity() {
  if (!existsSync(IDENTITY_FILE)) {
    throw new Error(`No identity found at ${IDENTITY_FILE}. Run 'register' first.`);
  }
  return JSON.parse(readFileSync(IDENTITY_FILE, "utf-8"));
}

function saveIdentity(identity) {
  writeFileSync(IDENTITY_FILE, JSON.stringify(identity, null, 2));
}

/**
 * @kya-os/id's replay check rejects any non-advancing counter (except the
 * 0-to-0 case authenticators without counter support use), and the
 * counter is a 32-bit unsigned value (max ~4.29 billion).
 *
 * Two earlier approaches both failed: seconds-since-epoch (safely fits 32
 * bits until 2106) collided when two calls landed in the same second;
 * milliseconds-since-a-recent-epoch fixes the collision but overflows 32
 * bits in about 7 weeks, since ms-resolution needs ~31.5 billion counts
 * per year — nowhere near fitting.
 *
 * The actual fix: persist the last-used counter in the identity file and
 * always advance by at least 1 from either the persisted value or the
 * current wall-clock second, whichever is higher. This is strictly
 * monotonic across both rapid successive calls *and* process restarts,
 * while staying at seconds-resolution magnitude (~1.8 billion now) rather
 * than exploding into ms-resolution territory.
 */
function nextCounter(identity) {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const counter = Math.max(nowSeconds, (identity.lastCounter ?? 0) + 1);
  identity.lastCounter = counter;
  saveIdentity(identity);
  return counter;
}

// ---------------------------------------------------------------------------
// WebAuthn-shaped assertion construction. There's no real browser or
// authenticator hardware involved — this "soft" authenticator plays that
// role entirely in software, which is exactly what a verifier-only design
// like @kya-os/id supports: it only checks that an assertion is
// cryptographically valid, not where it came from.
// ---------------------------------------------------------------------------

function buildAssertion({ identity, challenge, origin, rpId }) {
  const clientData = {
    type: "webauthn.get",
    challenge,
    origin,
    crossOrigin: false,
  };
  const clientDataJSON = Buffer.from(JSON.stringify(clientData), "utf-8");

  const rpIdHash = createHash("sha256").update(rpId, "utf-8").digest();
  // 0x01 = user-present, 0x04 = user-verified. @simplewebauthn/server
  // requires UV by default; this "soft" authenticator has sole local
  // control of the private key, so asserting UV is an accurate claim
  // (analogous to a platform authenticator that verified its operator).
  const flags = Buffer.from([0x01 | 0x04]);
  const counter = nextCounter(identity);
  const counterBytes = Buffer.alloc(4);
  counterBytes.writeUInt32BE(counter, 0);
  const authenticatorData = Buffer.concat([rpIdHash, flags, counterBytes]);

  const clientDataHash = createHash("sha256").update(clientDataJSON).digest();
  const signatureBase = Buffer.concat([authenticatorData, clientDataHash]);

  const privateKey = identity.privateKeyPem;
  // Node's ECDSA signatures are DER-encoded by default, which is exactly
  // the format WebAuthn/COSE ES256 (alg -7) signatures use — no conversion
  // needed, unlike raw r||s signatures used in some other protocols.
  const signature = cryptoSign("sha256", signatureBase, privateKey);

  return {
    id: identity.credentialId,
    rawId: identity.credentialId,
    type: "public-key",
    response: {
      clientDataJSON: clientDataJSON.toString("base64url"),
      authenticatorData: authenticatorData.toString("base64url"),
      signature: signature.toString("base64url"),
    },
    clientExtensionResults: {},
  };
}

async function fetchChallenge() {
  const res = await fetch(`${HOBBSIDIAN_URL}/api/agents/challenge`, { method: "POST" });
  if (!res.ok) throw new Error(`challenge request failed: ${res.status} ${await res.text()}`);
  return res.json();
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

async function cmdRegister(label) {
  const identity = generateIdentity(label);
  saveIdentity(identity);

  // We don't have a real did:key derivation dependency-free here without
  // pulling in @kya-os/id, so derive it the same way the server will, to
  // sanity-check locally before sending — if this package resolves,
  // great; if this script is copied out of the monorepo, drop this import
  // and just trust the server's own derivation (it recomputes and
  // verifies server-side regardless, see src/app/api/agents/register).
  const { deriveDidFromCosePublicKey } = await import("@kya-os/id");
  const did = deriveDidFromCosePublicKey(new Uint8Array(Buffer.from(identity.publicKeyCoseBase64, "base64")));

  const res = await fetch(`${HOBBSIDIAN_URL}/api/agents/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      did,
      publicKey: identity.publicKeyCoseBase64,
      credentialId: identity.credentialId,
      label: identity.label,
    }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`registration failed: ${res.status} ${JSON.stringify(body)}`);

  console.log(`Registered agent DID:\n  ${did}\n`);
  console.log(`Identity saved to ${IDENTITY_FILE}`);
  console.log(`\nShare this DID with a Hobbsidian user so they can grant it access to a file:`);
  console.log(`  ${did}`);
}

async function authenticatedRequest(pathname, extraBody) {
  const identity = loadIdentity();
  const { deriveDidFromCosePublicKey } = await import("@kya-os/id");
  const did = deriveDidFromCosePublicKey(new Uint8Array(Buffer.from(identity.publicKeyCoseBase64, "base64")));

  const { challenge, origin, rpId } = await fetchChallenge();
  const assertion = buildAssertion({ identity, challenge, origin, rpId });

  const res = await fetch(`${HOBBSIDIAN_URL}${pathname}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ did, assertion, ...extraBody }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`${pathname} failed: ${res.status} ${JSON.stringify(body)}`);
  return body;
}

async function cmdListFiles() {
  const { files } = await authenticatedRequest("/api/agents/list-files", {});
  if (files.length === 0) {
    console.log("No files have been shared with this agent yet.");
    return;
  }
  for (const f of files) {
    console.log(`${f.id}  ${f.path}`);
  }
}

async function cmdReadFile(fileId) {
  if (!fileId) throw new Error("Usage: read-file <fileId>");
  const { path: filePath, content } = await authenticatedRequest("/api/agents/read-file", { fileId });
  console.log(`--- ${filePath} ---`);
  console.log(content);
}

const [, , command, ...args] = process.argv;

try {
  switch (command) {
    case "register":
      await cmdRegister(args[0]);
      break;
    case "list-files":
      await cmdListFiles();
      break;
    case "read-file":
      await cmdReadFile(args[0]);
      break;
    default:
      console.error("Usage: node agent-client.mjs <register [label] | list-files | read-file <fileId>>");
      process.exit(1);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
