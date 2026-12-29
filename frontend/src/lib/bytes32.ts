const BYTES32_HEX_LENGTH = 64;

/** True when the value is exactly 64 hexadecimal characters. */
export function isBytes32Hex(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length === BYTES32_HEX_LENGTH &&
    /^[0-9a-fA-F]+$/.test(value)
  );
}

/** Convert a validated 64-character hex string into 32 bytes. */
export function hexToBytes32(hex: string): Uint8Array {
  if (!isBytes32Hex(hex)) {
    throw new RangeError("Value must be exactly 64 hexadecimal characters.");
  }
  const bytes = new Uint8Array(32);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}
