import {
  StrKey,
  nativeToScVal,
  scValToNative,
  xdr,
  type rpc,
} from "@stellar/stellar-sdk";

import type {
  Accounting,
  Agreement,
  AgreementId,
  AgreementStatus,
  Dispute,
  Milestone,
  MilestoneStatus,
} from "@/types/agreement";

import { parseAgreementId } from "./agreements";
import {
  SorobanDecodingError,
  SorobanSimulationError,
  simulateContractCall,
} from "./soroban";

const NOT_FOUND_ERROR_CODE = 21;

const U32_MAX = 4_294_967_295;
const U64_MAX = BigInt("18446744073709551615");
const I128_MAX = BigInt("170141183460469231731687303715884105727");
const I128_MIN = BigInt("-170141183460469231731687303715884105728");

const AGREEMENT_FIELDS = [
  "id",
  "client",
  "freelancer",
  "resolver",
  "total_amount",
  "total_deposited",
  "released_total",
  "refunded_total",
  "terminal_amount_total",
  "status",
  "milestone_count",
  "terminal_count",
  "open_disputes",
  "scope_count",
  "pending_scope_id",
  "cancel_requester",
  "created_at",
  "accepted_at",
] as const;

const MILESTONE_FIELDS = [
  "amount",
  "deliverable_hash",
  "deadline",
  "status",
  "submission_hash",
  "submitted_at",
  "revision_count",
  "feedback_hash",
  "revision_requested_at",
] as const;

const DISPUTE_FIELDS = [
  "opener",
  "reason_hash",
  "opened_at",
  "resolved",
  "client_amount",
  "freelancer_amount",
  "resolved_at",
] as const;

const ACCOUNTING_FIELDS = [
  "total_amount",
  "total_deposited",
  "released_total",
  "refunded_total",
  "escrow_balance",
  "contract_token_balance",
  "outstanding_obligations",
] as const;

const AGREEMENT_STATUSES: readonly AgreementStatus[] = [
  "Created",
  "Accepted",
  "Active",
  "Completed",
  "Cancelled",
];

const MILESTONE_STATUSES: readonly MilestoneStatus[] = [
  "Pending",
  "Submitted",
  "RevisionRequested",
  "Disputed",
  "Released",
  "Refunded",
  "Split",
];

// ---------------------------------------------------------------------------
// Errors and result types
// ---------------------------------------------------------------------------

export class AgreementReadDecodingError extends Error {
  readonly cause?: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "AgreementReadDecodingError";
    this.cause = cause;
  }
}

export type AgreementReadResult<T> =
  | { status: "found"; value: T }
  | { status: "not_found"; id: AgreementId };

// ---------------------------------------------------------------------------
// ScVal decoding helpers
// ---------------------------------------------------------------------------

function fail(message: string, cause?: unknown): never {
  throw new AgreementReadDecodingError(message, cause);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readSymbol(scVal: xdr.ScVal, label: string): string {
  if (!xdr.ScVal.is(scVal) || scVal.type !== "scvSymbol") {
    fail(`${label} must be a symbol ScVal.`);
  }
  let value: unknown;
  try {
    value = scValToNative(scVal);
  } catch (error) {
    return fail(`Could not decode ${label}.`, error);
  }
  if (typeof value !== "string" || value.length === 0) {
    fail(`${label} is not a valid symbol.`);
  }
  return value;
}

function readEnum<T extends string>(
  scVal: xdr.ScVal,
  label: string,
  allowed: readonly T[],
): T {
  if (!xdr.ScVal.is(scVal) || scVal.type !== "scvVec") {
    fail(`${label} must be a union vector ScVal.`);
  }
  const rawItems: unknown[] = scVal.vec === null ? [] : scVal.vec;
  if (!Array.isArray(rawItems)) {
    fail(`${label} contains an invalid union vector.`);
  }
  if (rawItems.length !== 1) {
    fail(`${label} union vector must contain exactly one element.`);
  }
  const variant = rawItems[0];
  if (!xdr.ScVal.is(variant) || variant.type !== "scvSymbol") {
    fail(`${label} union variant must be a symbol ScVal.`);
  }
  const value = readSymbol(variant, `${label} union variant`);
  const match = allowed.find((item) => item === value);
  if (match === undefined) {
    fail(`${label} has unknown enum variant "${value}".`);
  }
  return match;
}

function readU64(scVal: xdr.ScVal, label: string): bigint {
  if (!xdr.ScVal.is(scVal) || scVal.type !== "scvU64") {
    fail(`${label} must be a u64 ScVal.`);
  }
  const value = scVal.u64;
  if (typeof value !== "bigint" || value < BigInt(0) || value > U64_MAX) {
    fail(`${label} is outside the u64 range.`);
  }
  return value;
}

function readU64String(scVal: xdr.ScVal, label: string): string {
  return readU64(scVal, label).toString();
}

function readU32(scVal: xdr.ScVal, label: string): number {
  if (!xdr.ScVal.is(scVal) || scVal.type !== "scvU32") {
    fail(`${label} must be a u32 ScVal.`);
  }
  const value = scVal.u32;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > U32_MAX
  ) {
    fail(`${label} is outside the u32 range.`);
  }
  return value;
}

function readI128(scVal: xdr.ScVal, label: string): bigint {
  if (!xdr.ScVal.is(scVal) || scVal.type !== "scvI128") {
    fail(`${label} must be an i128 ScVal.`);
  }
  let value: unknown;
  try {
    value = scValToNative(scVal);
  } catch (error) {
    return fail(`Could not decode ${label}.`, error);
  }
  if (
    typeof value !== "bigint" ||
    value < I128_MIN ||
    value > I128_MAX
  ) {
    fail(`${label} is outside the i128 range.`);
  }
  return value;
}

function readAmount(
  scVal: xdr.ScVal,
  label: string,
  requirement: "positive" | "non_negative",
): string {
  const value = readI128(scVal, label);
  if (requirement === "positive" && value <= BigInt(0)) {
    fail(`${label} must be a positive i128 amount.`);
  }
  if (requirement === "non_negative" && value < BigInt(0)) {
    fail(`${label} must be a non-negative i128 amount.`);
  }
  return value.toString();
}

function readAddress(scVal: xdr.ScVal, label: string): string {
  if (!xdr.ScVal.is(scVal) || scVal.type !== "scvAddress") {
    fail(`${label} must be an address ScVal.`);
  }
  let value: unknown;
  try {
    value = scValToNative(scVal);
  } catch (error) {
    return fail(`Could not decode ${label}.`, error);
  }
  if (typeof value !== "string" || !StrKey.isValidEd25519PublicKey(value)) {
    fail(`${label} is not a valid Stellar account address.`);
  }
  return value;
}

function readBytes32(scVal: xdr.ScVal, label: string): string {
  if (!xdr.ScVal.is(scVal) || scVal.type !== "scvBytes") {
    fail(`${label} must be a bytes ScVal.`);
  }
  let value: unknown;
  try {
    value = scValToNative(scVal);
  } catch (error) {
    return fail(`Could not decode ${label}.`, error);
  }
  if (!(value instanceof Uint8Array) || value.length !== 32) {
    fail(`${label} must contain exactly 32 bytes.`);
  }
  return Array.from(value, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function readOption<T>(
  scVal: xdr.ScVal,
  label: string,
  reader: (value: xdr.ScVal, label: string) => T,
): T | null {
  if (!xdr.ScVal.is(scVal)) {
    fail(`${label} must be a valid ScVal.`);
  }
  if (scVal.type === "scvVoid") {
    return null;
  }
  return reader(scVal, label);
}

function readStruct(
  scVal: xdr.ScVal,
  label: string,
  expectedFields: readonly string[],
): Map<string, xdr.ScVal> {
  if (!xdr.ScVal.is(scVal) || scVal.type !== "scvMap") {
    fail(`${label} must be a map ScVal.`);
  }
  const rawEntries: unknown[] = scVal.map === null ? [] : scVal.map;
  if (!Array.isArray(rawEntries)) {
    fail(`${label} contains an invalid map.`);
  }

  const allowed = new Set(expectedFields);
  const fields = new Map<string, xdr.ScVal>();

  for (const rawEntry of rawEntries) {
    if (!isRecord(rawEntry)) {
      fail(`${label} contains a malformed map entry.`);
    }
    const key = rawEntry.key;
    const val = rawEntry.val;
    if (!xdr.ScVal.is(key) || !xdr.ScVal.is(val)) {
      fail(`${label} contains a malformed map entry.`);
    }
    if (key.type !== "scvSymbol") {
      fail(`${label} field keys must be symbols.`);
    }
    const name = readSymbol(key, `${label} field key`);
    if (!allowed.has(name)) {
      fail(`${label} has unexpected field "${name}".`);
    }
    if (fields.has(name)) {
      fail(`${label} has duplicate field "${name}".`);
    }
    fields.set(name, val);
  }

  for (const name of expectedFields) {
    if (!fields.has(name)) {
      fail(`${label} is missing required field "${name}".`);
    }
  }

  return fields;
}

// ---------------------------------------------------------------------------
// Contract value decoding
// ---------------------------------------------------------------------------

function decodeAgreement(
  retval: xdr.ScVal,
  expectedId: AgreementId,
): Agreement {
  const label = "Agreement";
  const fields = readStruct(retval, label, AGREEMENT_FIELDS);
  const field = (name: string): xdr.ScVal => {
    const value = fields.get(name);
    if (value === undefined) {
      return fail(`${label} is missing required field "${name}".`);
    }
    return value;
  };
  const fieldLabel = (name: string): string => `${label}.${name}`;

  const id = readU64String(field("id"), fieldLabel("id"));
  if (id !== expectedId) {
    fail(
      `${fieldLabel("id")} (${id}) does not match the requested agreement ID (${expectedId}).`,
    );
  }

  return {
    id,
    client: readAddress(field("client"), fieldLabel("client")),
    freelancer: readAddress(field("freelancer"), fieldLabel("freelancer")),
    resolver: readAddress(field("resolver"), fieldLabel("resolver")),
    totalAmount: readAmount(
      field("total_amount"),
      fieldLabel("total_amount"),
      "positive",
    ),
    totalDeposited: readAmount(
      field("total_deposited"),
      fieldLabel("total_deposited"),
      "non_negative",
    ),
    releasedTotal: readAmount(
      field("released_total"),
      fieldLabel("released_total"),
      "non_negative",
    ),
    refundedTotal: readAmount(
      field("refunded_total"),
      fieldLabel("refunded_total"),
      "non_negative",
    ),
    terminalAmountTotal: readAmount(
      field("terminal_amount_total"),
      fieldLabel("terminal_amount_total"),
      "non_negative",
    ),
    status: readEnum(
      field("status"),
      fieldLabel("status"),
      AGREEMENT_STATUSES,
    ),
    milestoneCount: readU32(
      field("milestone_count"),
      fieldLabel("milestone_count"),
    ),
    terminalCount: readU32(
      field("terminal_count"),
      fieldLabel("terminal_count"),
    ),
    openDisputes: readU32(
      field("open_disputes"),
      fieldLabel("open_disputes"),
    ),
    scopeCount: readU32(field("scope_count"), fieldLabel("scope_count")),
    pendingScopeId: readOption(
      field("pending_scope_id"),
      fieldLabel("pending_scope_id"),
      readU32,
    ),
    cancelRequester: readOption(
      field("cancel_requester"),
      fieldLabel("cancel_requester"),
      readAddress,
    ),
    createdAt: readU64String(field("created_at"), fieldLabel("created_at")),
    acceptedAt: readU64String(field("accepted_at"), fieldLabel("accepted_at")),
  };
}

function decodeMilestone(scVal: xdr.ScVal, label: string): Milestone {
  const fields = readStruct(scVal, label, MILESTONE_FIELDS);
  const field = (name: string): xdr.ScVal => {
    const value = fields.get(name);
    if (value === undefined) {
      return fail(`${label} is missing required field "${name}".`);
    }
    return value;
  };
  const fieldLabel = (name: string): string => `${label}.${name}`;

  return {
    amount: readAmount(
      field("amount"),
      fieldLabel("amount"),
      "positive",
    ),
    deliverableHash: readBytes32(
      field("deliverable_hash"),
      fieldLabel("deliverable_hash"),
    ),
    deadline: readU64String(field("deadline"), fieldLabel("deadline")),
    status: readEnum(
      field("status"),
      fieldLabel("status"),
      MILESTONE_STATUSES,
    ),
    submissionHash: readOption(
      field("submission_hash"),
      fieldLabel("submission_hash"),
      readBytes32,
    ),
    submittedAt: readU64String(
      field("submitted_at"),
      fieldLabel("submitted_at"),
    ),
    revisionCount: readU32(
      field("revision_count"),
      fieldLabel("revision_count"),
    ),
    feedbackHash: readOption(
      field("feedback_hash"),
      fieldLabel("feedback_hash"),
      readBytes32,
    ),
    revisionRequestedAt: readU64String(
      field("revision_requested_at"),
      fieldLabel("revision_requested_at"),
    ),
  };
}

function decodeAccounting(retval: xdr.ScVal): Accounting {
  const label = "Accounting";
  const fields = readStruct(retval, label, ACCOUNTING_FIELDS);
  const field = (name: string): xdr.ScVal => {
    const value = fields.get(name);
    if (value === undefined) {
      return fail(`${label} is missing required field "${name}".`);
    }
    return value;
  };
  const fieldLabel = (name: string): string => `${label}.${name}`;

  return {
    totalAmount: readAmount(
      field("total_amount"),
      fieldLabel("total_amount"),
      "positive",
    ),
    totalDeposited: readAmount(
      field("total_deposited"),
      fieldLabel("total_deposited"),
      "non_negative",
    ),
    releasedTotal: readAmount(
      field("released_total"),
      fieldLabel("released_total"),
      "non_negative",
    ),
    refundedTotal: readAmount(
      field("refunded_total"),
      fieldLabel("refunded_total"),
      "non_negative",
    ),
    escrowBalance: readAmount(
      field("escrow_balance"),
      fieldLabel("escrow_balance"),
      "non_negative",
    ),
    contractTokenBalance: readAmount(
      field("contract_token_balance"),
      fieldLabel("contract_token_balance"),
      "non_negative",
    ),
    outstandingObligations: readAmount(
      field("outstanding_obligations"),
      fieldLabel("outstanding_obligations"),
      "non_negative",
    ),
  };
}

function decodeDispute(scVal: xdr.ScVal, label: string): Dispute {
  const fields = readStruct(scVal, label, DISPUTE_FIELDS);
  const field = (name: string): xdr.ScVal => {
    const value = fields.get(name);
    if (value === undefined) {
      return fail(`${label} is missing required field "${name}".`);
    }
    return value;
  };
  const fieldLabel = (name: string): string => `${label}.${name}`;

  const resolvedValue = field("resolved");
  if (!xdr.ScVal.is(resolvedValue) || resolvedValue.type !== "scvBool") {
    fail(`${fieldLabel("resolved")} must be a bool ScVal.`);
  }

  return {
    opener: readAddress(field("opener"), fieldLabel("opener")),
    reasonHash: readBytes32(
      field("reason_hash"),
      fieldLabel("reason_hash"),
    ),
    openedAt: readU64String(field("opened_at"), fieldLabel("opened_at")),
    resolved: resolvedValue.b === true,
    clientAmount: readAmount(
      field("client_amount"),
      fieldLabel("client_amount"),
      "non_negative",
    ),
    freelancerAmount: readAmount(
      field("freelancer_amount"),
      fieldLabel("freelancer_amount"),
      "non_negative",
    ),
    resolvedAt: readU64String(field("resolved_at"), fieldLabel("resolved_at")),
  };
}

function decodeMilestones(retval: xdr.ScVal): Milestone[] {
  if (!xdr.ScVal.is(retval) || retval.type !== "scvVec") {
    fail("get_milestones return value must be a vector ScVal.");
  }
  const rawItems: unknown[] = retval.vec === null ? [] : retval.vec;
  if (!Array.isArray(rawItems)) {
    fail("get_milestones return value contains an invalid vector.");
  }
  return rawItems.map((item, index) => {
    const label = `Milestone[${index}]`;
    if (!xdr.ScVal.is(item)) {
      fail(`${label} must be a valid ScVal.`);
    }
    return decodeMilestone(item, label);
  });
}

// ---------------------------------------------------------------------------
// Read-only contract calls
// ---------------------------------------------------------------------------

function contractErrorCode(message: string): number | null {
  const match = /Error\(Contract,\s*#(\d+)\)/.exec(message);
  if (!match) {
    return null;
  }
  const code = Number(match[1]);
  return Number.isSafeInteger(code) ? code : null;
}

type ReadFunctionName =
  | "get_agreement"
  | "get_milestones"
  | "get_accounting"
  | "get_dispute";

async function simulateRead(
  functionName: ReadFunctionName,
  id: AgreementId,
  server?: rpc.Server,
  index?: number,
): Promise<{ retval: xdr.ScVal } | null> {
  try {
    const args = [nativeToScVal(BigInt(id), { type: "u64" })];
    if (index !== undefined) {
      args.push(nativeToScVal(index, { type: "u32" }));
    }
    return await simulateContractCall(
      {
        functionName,
        args,
      },
      server,
    );
  } catch (error) {
    if (
      error instanceof SorobanSimulationError &&
      contractErrorCode(error.message) === NOT_FOUND_ERROR_CODE
    ) {
      return null;
    }
    // `simulateContractCall` sets `cause` only when converting the returned
    // ScVal fails. Malformed RPC response envelopes throw without a cause.
    if (error instanceof SorobanDecodingError && error.cause !== undefined) {
      throw new AgreementReadDecodingError(
        `Could not decode the ${functionName} return value.`,
        error,
      );
    }
    throw error;
  }
}

/**
 * Read and validate one agreement with a read-only `get_agreement`
 * simulation. Contract NotFound returns `{ status: "not_found" }`.
 * Invalid IDs throw before any RPC call. RPC failures throw
 * `SorobanRpcError`, other contract errors throw `SorobanSimulationError`,
 * and malformed return data throws `AgreementReadDecodingError`.
 */
export async function getAgreement(
  rawId: string,
  server?: rpc.Server,
): Promise<AgreementReadResult<Agreement>> {
  const id = parseAgreementId(rawId);
  const simulation = await simulateRead("get_agreement", id, server);
  if (simulation === null) {
    return { status: "not_found", id };
  }
  return {
    status: "found",
    value: decodeAgreement(simulation.retval, id),
  };
}

/**
 * Read and validate the milestone list with a read-only `get_milestones`
 * simulation. Contract NotFound returns `{ status: "not_found" }`.
 * Invalid IDs throw before any RPC call. RPC failures throw
 * `SorobanRpcError`, other contract errors throw `SorobanSimulationError`,
 * and malformed return data throws `AgreementReadDecodingError`.
 */
export async function getMilestones(
  rawId: string,
  server?: rpc.Server,
): Promise<AgreementReadResult<Milestone[]>> {
  const id = parseAgreementId(rawId);
  const simulation = await simulateRead("get_milestones", id, server);
  if (simulation === null) {
    return { status: "not_found", id };
  }
  return {
    status: "found",
    value: decodeMilestones(simulation.retval),
  };
}

/**
 * Read and validate per-agreement accounting with a read-only
 * `get_accounting` simulation. Contract NotFound returns `{ status: "not_found" }`.
 */
export async function getAccounting(
  rawId: string,
  server?: rpc.Server,
): Promise<AgreementReadResult<Accounting>> {
  const id = parseAgreementId(rawId);
  const simulation = await simulateRead("get_accounting", id, server);
  if (simulation === null) {
    return { status: "not_found", id };
  }
  return {
    status: "found",
    value: decodeAccounting(simulation.retval),
  };
}

/**
 * Read and validate one milestone dispute with `get_dispute(id, index)`.
 * Contract NotFound returns `{ status: "not_found" }`.
 */
export async function getDispute(
  rawId: string,
  rawIndex: number,
  server?: rpc.Server,
): Promise<AgreementReadResult<Dispute>> {
  const id = parseAgreementId(rawId);
  if (
    typeof rawIndex !== "number" ||
    !Number.isInteger(rawIndex) ||
    rawIndex < 0 ||
    rawIndex > 4_294_967_295
  ) {
    throw new AgreementReadDecodingError(
      "Milestone index must be an unsigned 32-bit integer.",
    );
  }
  const simulation = await simulateRead("get_dispute", id, server, rawIndex);
  if (simulation === null) {
    return { status: "not_found", id };
  }
  return {
    status: "found",
    value: decodeDispute(simulation.retval, `Dispute(${id}, ${rawIndex})`),
  };
}
