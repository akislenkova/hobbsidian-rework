/**
 * Minimal, dependency-free implementations of the two encodings `did:key`
 * relies on: unsigned-varint (for multicodec prefixes) and base58btc (for
 * multibase, using the leading `z` sigil).
 *
 * We hand-roll these instead of pulling in `multiformats` because the
 * surface area we need is tiny (encode/decode a handful of bytes) and
 * keeping it in-package makes the did:key derivation fully auditable in one
 * place. Everything here is pure and offline.
 */

const BASE58BTC_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE58BTC_MULTIBASE_PREFIX = "z";

/** Encode an unsigned integer as an LEB128 unsigned-varint, per the multiformats spec. */
export function varintEncode(value: number): Uint8Array {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`varintEncode: value must be a non-negative safe integer, got ${value}`);
  }
  const bytes: number[] = [];
  let remaining = value;
  do {
    let byte = remaining & 0x7f;
    remaining >>>= 7;
    if (remaining !== 0) {
      byte |= 0x80;
    }
    bytes.push(byte);
  } while (remaining !== 0);
  return new Uint8Array(bytes);
}

/** Decode a single unsigned-varint from the start of `bytes`. Returns the value and bytes consumed. */
export function varintDecode(bytes: Uint8Array): { value: number; length: number } {
  let value = 0;
  let shift = 0;
  let length = 0;
  for (const byte of bytes) {
    length += 1;
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: value >>> 0, length };
    }
    shift += 7;
    if (shift > 28) {
      throw new RangeError("varintDecode: varint too large");
    }
  }
  throw new RangeError("varintDecode: truncated varint");
}

export function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** Encode bytes as base58btc, per https://github.com/multiformats/multibase (does not include the 'z' sigil). */
export function base58btcEncode(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";

  let value = 0n;
  for (const byte of bytes) {
    value = (value << 8n) | BigInt(byte);
  }

  let encoded = "";
  while (value > 0n) {
    const remainder = value % 58n;
    value /= 58n;
    encoded = BASE58BTC_ALPHABET[Number(remainder)] + encoded;
  }

  // Each leading zero byte becomes a leading '1' in base58.
  for (const byte of bytes) {
    if (byte !== 0) break;
    encoded = "1" + encoded;
  }

  return encoded;
}

/** Decode a base58btc string (without the 'z' sigil) back into bytes. Throws on invalid characters. */
export function base58btcDecode(input: string): Uint8Array {
  if (input.length === 0) return new Uint8Array(0);

  let value = 0n;
  for (const char of input) {
    const digit = BASE58BTC_ALPHABET.indexOf(char);
    if (digit === -1) {
      throw new RangeError(`base58btcDecode: invalid base58btc character '${char}'`);
    }
    value = value * 58n + BigInt(digit);
  }

  const bytes: number[] = [];
  while (value > 0n) {
    bytes.unshift(Number(value & 0xffn));
    value >>= 8n;
  }

  for (const char of input) {
    if (char !== "1") break;
    bytes.unshift(0);
  }

  return new Uint8Array(bytes);
}

/** Multibase-encode bytes using base58btc, prefixed with the 'z' sigil. */
export function multibaseBase58btcEncode(bytes: Uint8Array): string {
  return BASE58BTC_MULTIBASE_PREFIX + base58btcEncode(bytes);
}

/** Decode a multibase string that uses the base58btc ('z') sigil. Throws if the sigil is missing/wrong. */
export function multibaseBase58btcDecode(multibase: string): Uint8Array {
  if (!multibase.startsWith(BASE58BTC_MULTIBASE_PREFIX)) {
    throw new RangeError("multibaseBase58btcDecode: expected multibase string to start with 'z'");
  }
  return base58btcDecode(multibase.slice(1));
}
