import { nativeToScVal, xdr } from "@stellar/stellar-sdk";

import { U32_MAX } from "@/lib/contract-rules";
import type { AgreementId } from "@/types/agreement";

import { parseAgreementId } from "./agreements";

/** True for an unsigned 32-bit milestone index. */
export function isValidMilestoneIndex(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= U32_MAX
  );
}

/** Encode `(id: u64, index: u32)` arguments used by milestone actions. */
export function encodeMilestoneIndexArgs(
  id: AgreementId,
  index: number,
): xdr.ScVal[] {
  const parsedId = parseAgreementId(id);
  if (!isValidMilestoneIndex(index)) {
    throw new RangeError(
      "Milestone index must be an unsigned 32-bit integer.",
    );
  }
  return [
    nativeToScVal(BigInt(parsedId), { type: "u64" }),
    nativeToScVal(index, { type: "u32" }),
  ];
}
