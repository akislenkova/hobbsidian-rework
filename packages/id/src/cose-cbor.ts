/**
 * A deliberately minimal CBOR decoder, scoped to exactly what a COSE_Key
 * map looks like (RFC 9053 / RFC 8152 section 7). A COSE_Key is always a
 * single top-level CBOR map whose keys are small integers and whose values
 * are either small integers or byte strings — there is no nesting, no
 * arrays, no text strings, no floats. We only implement that subset.
 *
 * We hand-roll this instead of depending on a general-purpose CBOR library
 * so the decoder's behavior is fully auditable and can't be tricked into
 * doing more than "read a flat map of ints/bytes" — no indefinite-length
 * items, no tags, no recursion.
 */

const MAJOR_TYPE_UNSIGNED_INT = 0;
const MAJOR_TYPE_NEGATIVE_INT = 1;
const MAJOR_TYPE_BYTE_STRING = 2;
const MAJOR_TYPE_MAP = 5;

class CborCursor {
  constructor(
    private readonly bytes: Uint8Array,
    private offset = 0,
  ) {}

  get position(): number {
    return this.offset;
  }

  get remaining(): number {
    return this.bytes.length - this.offset;
  }

  readByte(): number {
    if (this.offset >= this.bytes.length) {
      throw new RangeError("CBOR: unexpected end of input");
    }
    const byte = this.bytes[this.offset];
    if (byte === undefined) {
      throw new RangeError("CBOR: unexpected end of input");
    }
    this.offset += 1;
    return byte;
  }

  readBytes(length: number): Uint8Array {
    if (length < 0 || this.offset + length > this.bytes.length) {
      throw new RangeError("CBOR: unexpected end of input while reading byte string");
    }
    const slice = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return slice;
  }
}

/** Reads the "additional info" length/count that follows a CBOR major-type byte. */
function readLength(cursor: CborCursor, additionalInfo: number): number {
  if (additionalInfo <= 23) return additionalInfo;
  if (additionalInfo === 24) return cursor.readByte();
  if (additionalInfo === 25) {
    const hi = cursor.readByte();
    const lo = cursor.readByte();
    return (hi << 8) | lo;
  }
  if (additionalInfo === 26) {
    const b3 = cursor.readByte();
    const b2 = cursor.readByte();
    const b1 = cursor.readByte();
    const b0 = cursor.readByte();
    return ((b3 << 24) | (b2 << 16) | (b1 << 8) | b0) >>> 0;
  }
  throw new RangeError(
    `CBOR: unsupported length encoding (additional info ${additionalInfo}); COSE_Key values are expected to be small`,
  );
}

/** Reads one CBOR data item, restricted to unsigned int / negative int / byte string / map. */
function readItem(cursor: CborCursor): number | Uint8Array | Map<number, number | Uint8Array> {
  const head = cursor.readByte();
  const majorType = head >> 5;
  const additionalInfo = head & 0x1f;

  switch (majorType) {
    case MAJOR_TYPE_UNSIGNED_INT: {
      return readLength(cursor, additionalInfo);
    }
    case MAJOR_TYPE_NEGATIVE_INT: {
      const n = readLength(cursor, additionalInfo);
      return -1 - n;
    }
    case MAJOR_TYPE_BYTE_STRING: {
      const length = readLength(cursor, additionalInfo);
      return new Uint8Array(cursor.readBytes(length));
    }
    case MAJOR_TYPE_MAP: {
      const count = readLength(cursor, additionalInfo);
      const map = new Map<number, number | Uint8Array>();
      for (let i = 0; i < count; i += 1) {
        const key = readItem(cursor);
        const value = readItem(cursor);
        if (typeof key !== "number") {
          throw new RangeError("CBOR: COSE_Key map keys must be integers");
        }
        if (typeof value !== "number" && !(value instanceof Uint8Array)) {
          throw new RangeError("CBOR: COSE_Key map values must be integers or byte strings");
        }
        map.set(key, value);
      }
      return map;
    }
    default:
      throw new RangeError(
        `CBOR: unsupported major type ${majorType} in COSE_Key (only maps, ints, and byte strings are supported)`,
      );
  }
}

/**
 * Decode a COSE_Key CBOR map into a plain `Map<number, number | Uint8Array>`.
 * Throws `RangeError` if the bytes are not a single flat map of ints/byte strings.
 */
export function decodeCoseKeyMap(bytes: Uint8Array): Map<number, number | Uint8Array> {
  const cursor = new CborCursor(bytes);
  const item = readItem(cursor);
  if (!(item instanceof Map)) {
    throw new RangeError("CBOR: expected a COSE_Key map at the top level");
  }
  if (cursor.remaining !== 0) {
    throw new RangeError("CBOR: trailing bytes after COSE_Key map");
  }
  return item;
}
