import {
  StrKey,
  nativeToScVal,
  xdr,
  type rpc,
} from "@stellar/stellar-sdk";

import type {
  AgreementId,
  Amount,
  Bytes32,
  StellarAddress,
  Timestamp,
} from "@/types/agreement";

import { getStellarConfig } from "@/lib/stellar-config";
import {
  InvalidAgreementIdError,
  parseAgreementId,
} from "./agreements";
import {
  submitContractCall,
  type ConnectedWallet,
  type FreighterSignTransaction,
  type TransactionResult,
} from "./transactions";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CreateAgreementMilestoneInput = {
  amount: Amount;
  deliverableHash: Bytes32;
  deadline: Timestamp;
};

export type CreateAgreementInput = {
  client: StellarAddress;
  freelancer: StellarAddress;
  resolver: StellarAddress;
  totalAmount: Amount;
  milestones: readonly CreateAgreementMilestoneInput[];
};

export type CreateAgreementOptions = {
  onTransactionSubmitted?: (hash: string) => void | Promise<void>;
  server?: rpc.Server;
  signTransaction?: FreighterSignTransaction;
  pollTimeoutMs?: number;
  pollIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type CreateAgreementResult =
  | (Extract<TransactionResult, { status: "confirmed" }> & {
      agreementId?: AgreementId;
    })
  | Extract<TransactionResult, { status: "failed" }>
  | Extract<TransactionResult, { status: "pending" }>;

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const I128_MAX = BigInt("170141183460469231731687303715884105727");
const U64_MAX = BigInt("18446744073709551615");
const MAX_MILESTONES = 20;
const MIN_MILESTONES = 1;
const BYTES32_HEX_LENGTH = 64;
const MILESTONE_KEY_SPEC = {
  amount: ["symbol", "i128"] as ["symbol", "i128"],
  deliverable_hash: ["symbol", "bytes"] as ["symbol", "bytes"],
  deadline: ["symbol", "u64"] as ["symbol", "u64"],
};

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class CreateAgreementValidationError extends InvalidAgreementIdError {
  readonly field?: string;

  constructor(message: string, field?: string) {
    super(message);
    this.name = "CreateAgreementValidationError";
    this.field = field;
  }
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function isPositiveDecimalString(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    /^\d+$/.test(value)
  );
}

function isPositiveI128Decimal(value: unknown): value is string {
  if (!isPositiveDecimalString(value)) {
    return false;
  }
  try {
    const amount = BigInt(value);
    return amount > BigInt(0) && amount <= I128_MAX;
  } catch {
    return false;
  }
}

function isPositiveU64Decimal(value: unknown): value is string {
  if (!isPositiveDecimalString(value)) {
    return false;
  }
  try {
    const timestamp = BigInt(value);
    return timestamp > BigInt(0) && timestamp <= U64_MAX;
  } catch {
    return false;
  }
}

function isBytes32Hex(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length === BYTES32_HEX_LENGTH &&
    /^[0-9a-fA-F]+$/.test(value)
  );
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(BYTES32_HEX_LENGTH / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function validateAddress(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || !StrKey.isValidEd25519PublicKey(value)) {
    throw new CreateAgreementValidationError(
      `${field} must be a valid Stellar account address.`,
      field,
    );
  }
}

export function validateCreateAgreementInput(
  input: CreateAgreementInput,
  wallet: ConnectedWallet,
): void {
  if (!input || typeof input !== "object") {
    throw new CreateAgreementValidationError("Create Agreement input is required.");
  }

  validateAddress(input.client, "client");
  validateAddress(input.freelancer, "freelancer");
  validateAddress(input.resolver, "resolver");

  if (input.client === input.freelancer) {
    throw new CreateAgreementValidationError(
      "client and freelancer must be different addresses.",
      "freelancer",
    );
  }
  if (input.client === input.resolver) {
    throw new CreateAgreementValidationError(
      "client and resolver must be different addresses.",
      "resolver",
    );
  }
  if (input.freelancer === input.resolver) {
    throw new CreateAgreementValidationError(
      "freelancer and resolver must be different addresses.",
      "resolver",
    );
  }

  if (typeof wallet?.address !== "string" || !StrKey.isValidEd25519PublicKey(wallet.address)) {
    throw new CreateAgreementValidationError(
      "A connected wallet address is required.",
      "wallet",
    );
  }
  if (wallet.address !== input.client) {
    throw new CreateAgreementValidationError(
      "The connected wallet address must match the client address.",
      "wallet",
    );
  }

  if (!isPositiveI128Decimal(input.totalAmount)) {
    throw new CreateAgreementValidationError(
      "totalAmount must be a positive i128 decimal string.",
      "totalAmount",
    );
  }

  if (!Array.isArray(input.milestones)) {
    throw new CreateAgreementValidationError(
      "milestones must be an array.",
      "milestones",
    );
  }
  if (
    input.milestones.length < MIN_MILESTONES ||
    input.milestones.length > MAX_MILESTONES
  ) {
    throw new CreateAgreementValidationError(
      `milestones must contain between ${MIN_MILESTONES} and ${MAX_MILESTONES} items.`,
      "milestones",
    );
  }

  let milestoneSum = BigInt(0);
  for (let index = 0; index < input.milestones.length; index += 1) {
    const milestone = input.milestones[index];
    const field = `milestones[${index}]`;

    if (!milestone || typeof milestone !== "object") {
      throw new CreateAgreementValidationError(
        `${field} must be an object.`,
        field,
      );
    }
    if (!isPositiveI128Decimal(milestone.amount)) {
      throw new CreateAgreementValidationError(
        `${field}.amount must be a positive i128 decimal string.`,
        `${field}.amount`,
      );
    }
    if (!isBytes32Hex(milestone.deliverableHash)) {
      throw new CreateAgreementValidationError(
        `${field}.deliverableHash must be exactly 64 hexadecimal characters.`,
        `${field}.deliverableHash`,
      );
    }
    if (!isPositiveU64Decimal(milestone.deadline)) {
      throw new CreateAgreementValidationError(
        `${field}.deadline must be a positive Unix timestamp in seconds.`,
        `${field}.deadline`,
      );
    }

    milestoneSum += BigInt(milestone.amount);
    if (milestoneSum > I128_MAX) {
      throw new CreateAgreementValidationError(
        "The sum of milestone amounts exceeds the i128 range.",
        "milestones",
      );
    }
  }

  if (milestoneSum !== BigInt(input.totalAmount)) {
    throw new CreateAgreementValidationError(
      "The sum of milestone amounts must equal totalAmount.",
      "milestones",
    );
  }
}

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

export function encodeCreateAgreementArgs(input: CreateAgreementInput): xdr.ScVal[] {
  const milestoneScVals = input.milestones.map((milestone) =>
    nativeToScVal(
      {
        amount: BigInt(milestone.amount),
        deliverable_hash: hexToBytes(milestone.deliverableHash),
        deadline: BigInt(milestone.deadline),
      },
      { type: MILESTONE_KEY_SPEC },
    ),
  );

  return [
    nativeToScVal(input.client, { type: "address" }),
    nativeToScVal(input.freelancer, { type: "address" }),
    nativeToScVal(input.resolver, { type: "address" }),
    nativeToScVal(BigInt(input.totalAmount), { type: "i128" }),
    nativeToScVal(milestoneScVals, {}),
  ];
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export async function createAgreement(
  input: CreateAgreementInput,
  wallet: ConnectedWallet,
  options: CreateAgreementOptions = {},
): Promise<CreateAgreementResult> {
  validateCreateAgreementInput(input, wallet);

  let configPassphrase: string;
  try {
    configPassphrase = getStellarConfig().networkPassphrase;
  } catch {
    throw new CreateAgreementValidationError(
      "Stellar configuration could not be loaded.",
      "config",
    );
  }

  if (wallet.networkPassphrase !== configPassphrase) {
    throw new CreateAgreementValidationError(
      "The connected wallet is not on the configured Stellar network. Switch Freighter to Stellar Testnet and try again.",
      "wallet",
    );
  }

  const args = encodeCreateAgreementArgs(input);

  const result = await submitContractCall({
    onTransactionSubmitted: options.onTransactionSubmitted,
    functionName: "create_agreement",
    args,
    wallet,
    server: options.server,
    signTransaction: options.signTransaction,
    pollTimeoutMs: options.pollTimeoutMs,
    pollIntervalMs: options.pollIntervalMs,
    now: options.now,
    sleep: options.sleep,
  });

  if (result.status !== "confirmed") {
    return result;
  }

  const rawReturnValue = result.returnValue;
  let rawId: string;
  if (typeof rawReturnValue === "bigint") {
    rawId = rawReturnValue.toString();
  } else if (typeof rawReturnValue === "number") {
    rawId = String(rawReturnValue);
  } else if (typeof rawReturnValue === "string") {
    rawId = rawReturnValue;
  } else {
    throw new CreateAgreementValidationError(
      "The contract did not return a valid agreement ID.",
      "returnValue",
    );
  }

  let agreementId: AgreementId;
  try {
    agreementId = parseAgreementId(rawId);
  } catch {
    throw new CreateAgreementValidationError(
      "The contract did not return a valid agreement ID.",
      "returnValue",
    );
  }

  return {
    ...result,
    agreementId,
  };
}