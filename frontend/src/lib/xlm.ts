/** One XLM is 10,000,000 stroops. */
export const STROOPS_PER_XLM = BigInt("10000000");

/**
 * Convert a decimal XLM string to an exact stroop integer string.
 * Returns null for invalid input, negative values or more than 7 decimals.
 */
export function xlmToStroops(value: string): string | null {
  const trimmed = value.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return null;
  }

  const [wholePart, fractionPart = ""] = trimmed.split(".");
  if (fractionPart.length > 7) {
    return null;
  }

  const paddedFraction = fractionPart.padEnd(7, "0");
  const combined = `${wholePart}${paddedFraction}`.replace(/^0+(?=\d)/, "");

  try {
    return BigInt(combined === "" ? "0" : combined).toString();
  } catch {
    return null;
  }
}

/**
 * Convert a non-negative stroop integer string to an exact decimal XLM string
 * without grouping or a currency symbol. Returns null for invalid input.
 */
export function stroopsToXlm(stroops: string): string | null {
  if (typeof stroops !== "string" || !/^\d+$/.test(stroops)) {
    return null;
  }

  let value: bigint;
  try {
    value = BigInt(stroops);
  } catch {
    return null;
  }

  const whole = value / STROOPS_PER_XLM;
  const fraction = (value % STROOPS_PER_XLM)
    .toString()
    .padStart(7, "0")
    .replace(/0+$/, "");

  return fraction.length > 0 ? `${whole}.${fraction}` : whole.toString();
}
