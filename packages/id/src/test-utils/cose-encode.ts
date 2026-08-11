/**
 * Test-only CBOR encoder for building COSE_Key byte strings from scratch.
 *
 * This is intentionally independent from `../cose-cbor.ts` (the production
 * decoder) so that did:key derivation tests exercise a real
 * encode-then-decode round trip rather than a decoder testing itself.
 */

function encodeUnsigned(majorType: number, value: number): Uint8Array {
  const head = majorType << 5;
  if (value <= 23) {
    return new Uint8Array([head | value]);
  }
  if (value <= 0xff) {
    return new Uint8Array([head | 24, value]);
  }
  if (value <= 0xffff) {
    return new Uint8Array([head | 25, (value >> 8) & 0xff, value & 0xff]);
  }
  throw new RangeError(`test cose-encode: value ${value} too large for this test helper`);
}

function encodeInt(n: number): Uint8Array {
  return n >= 0 ? encodeUnsigned(0, n) : encodeUnsigned(1, -n - 1);
}

function encodeByteString(bytes: Uint8Array): Uint8Array {
  const header = encodeUnsigned(2, bytes.length);
  const out = new Uint8Array(header.length + bytes.length);
  out.set(header, 0);
  out.set(bytes, header.length);
  return out;
}

/** Encode a flat map of `{ intKey: number | Uint8Array }` as a CBOR map (COSE_Key shape). */
export function encodeCoseKeyMap(entries: Array<[number, number | Uint8Array]>): Uint8Array {
  const header = encodeUnsigned(5, entries.length);
  const parts: Uint8Array[] = [header];
  for (const [key, value] of entries) {
    parts.push(encodeInt(key));
    parts.push(value instanceof Uint8Array ? encodeByteString(value) : encodeInt(value));
  }
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
