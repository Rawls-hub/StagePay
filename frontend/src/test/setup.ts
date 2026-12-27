/**
 * In the jsdom environment, the Node `TextEncoder` returns a Uint8Array from
 * the Node realm. The Stellar SDK XDR writer checks `instanceof Uint8Array`
 * against the jsdom realm and rejects those bytes. Wrap TextEncoder so its
 * output uses the active test realm's Uint8Array.
 */
if (typeof globalThis.TextEncoder === "function") {
  const OriginalTextEncoder = globalThis.TextEncoder;
  const probe = new OriginalTextEncoder().encode("a");
  if (!(probe instanceof Uint8Array)) {
    class RealmTextEncoder {
      readonly encoding = "utf-8";

      encode(input = ""): Uint8Array {
        const encoded = new OriginalTextEncoder().encode(input);
        const result = new Uint8Array(encoded.length);
        result.set(encoded);
        return result;
      }

      encodeInto(
        source: string,
        destination: Uint8Array,
      ): { read: number; written: number } {
        const encoded = this.encode(source);
        const written = Math.min(encoded.length, destination.length);
        destination.set(encoded.subarray(0, written));
        return { read: written, written };
      }
    }
    globalThis.TextEncoder =
      RealmTextEncoder as unknown as typeof TextEncoder;
  }
}

export {};
