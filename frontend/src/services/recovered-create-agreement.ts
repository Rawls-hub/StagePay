import {
  Address,
  StrKey,
  Transaction,
  TransactionBuilder,
  scValToNative,
  xdr,
  type FeeBumpTransaction,
  type rpc,
} from "@stellar/stellar-sdk";

import type { AgreementId } from "@/types/agreement";
import {
  getStellarConfig,
  type StellarConfig,
} from "@/lib/stellar-config";

import { getAgreement, getMilestones } from "./agreement-reads";
import { InvalidAgreementIdError, parseAgreementId } from "./agreements";
import { getSorobanServer } from "./soroban";
import { ContractTransactionError } from "./transactions";

// ---------------------------------------------------------------------------
// Constants and types
// ---------------------------------------------------------------------------

const HASH_PATTERN = /^[0-9a-fA-F]{64}$/;
const U64_MAX = BigInt("18446744073709551615");
const I128_MAX = BigInt("170141183460469231731687303715884105727");
const MIN_MILESTONES = 1;
const MAX_MILESTONES = 20;
const CREATE_AGREEMENT_FUNCTION = "create_agreement";
const MILESTONE_FIELDS = [
  "amount",
  "deliverable_hash",
  "deadline",
] as const;

export type RecoveredCreateAgreementResult =
  | {
      status: "confirmed";
      hash: string;
      ledger: number;
      returnValue: bigint;
      agreementId: AgreementId;
    }
  | {
      status: "failed";
      hash: string;
      ledger: number | null;
      resultCode: string | null;
      message: string;
    }
  | {
      status: "pending";
      hash: string;
      message: string;
    };

type CreateAgreementMilestoneArg = {
  amount: string;
  deliverableHash: string;
  deadline: string;
};

type CreateAgreementInvocation = {
  client: string;
  freelancer: string;
  resolver: string;
  totalAmount: string;
  milestones: CreateAgreementMilestoneArg[];
};

/** Raised when a found transaction cannot be proven to be the requested call. */
export class RecoveredAgreementVerificationError extends Error {
  readonly hash: string;
  readonly cause?: unknown;

  constructor(message: string, hash: string, cause?: unknown) {
    super(message);
    this.name = "RecoveredAgreementVerificationError";
    this.hash = hash;
    this.cause = cause;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function hashToHex(hash: Uint8Array): string {
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function normalizeTransactionHash(hash: unknown): string {
  if (typeof hash !== "string" || !HASH_PATTERN.test(hash)) {
    throw new RecoveredAgreementVerificationError(
      "The recovered transaction hash is not a valid 64-character hexadecimal hash.",
      typeof hash === "string" ? hash : "",
    );
  }
  return hash.toLowerCase();
}

function fail(
  message: string,
  hash: string,
  cause?: unknown,
): never {
  throw new RecoveredAgreementVerificationError(message, hash, cause);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  return "unknown error";
}

// ---------------------------------------------------------------------------
// Network and transaction origin verification
// ---------------------------------------------------------------------------

async function assertConfiguredNetwork(
  config: StellarConfig,
  server: rpc.Server,
  hash: string,
): Promise<void> {
  let network: unknown;
  try {
    network = await server.getNetwork();
  } catch (error) {
    throw new ContractTransactionError(
      "rpc",
      "Could not verify the Soroban RPC network before checking the transaction.",
      { hash, cause: error },
    );
  }
  if (
    !isRecord(network) ||
    typeof network.passphrase !== "string" ||
    network.passphrase.length === 0
  ) {
    fail("Soroban RPC returned an invalid network response.", hash);
  }
  if (network.passphrase !== config.networkPassphrase) {
    fail(
      "The Soroban RPC network does not match the configured Stellar network. Transaction verification was stopped.",
      hash,
    );
  }
}

function readEnvelopeXdr(rawEnvelope: unknown, hash: string): string {
  if (typeof rawEnvelope === "string") {
    if (rawEnvelope.trim().length === 0) {
      fail("The transaction response includes an empty transaction envelope.", hash);
    }
    return rawEnvelope;
  }
  if (
    xdr.TransactionEnvelope.is(rawEnvelope) ||
    (isRecord(rawEnvelope) && typeof rawEnvelope.toXdr === "function")
  ) {
    try {
      return (rawEnvelope as xdr.TransactionEnvelope).toXdr("base64");
    } catch (error) {
      fail("The transaction envelope is malformed.", hash, error);
    }
  }
  fail(
    "The transaction response does not include a transaction envelope. Transaction verification was stopped.",
    hash,
  );
}

function parseTransactionEnvelope(
  response: Record<string, unknown>,
  config: StellarConfig,
  hash: string,
): Transaction {
  if (response.feeBump === true) {
    fail(
      "Fee-bump transactions are not supported for recovered agreements.",
      hash,
    );
  }
  const envelopeXdr = readEnvelopeXdr(response.envelopeXdr, hash);
  let parsed: Transaction | FeeBumpTransaction;
  try {
    parsed = TransactionBuilder.fromXDR(
      envelopeXdr,
      config.networkPassphrase,
    );
  } catch (error) {
    fail("The transaction envelope is malformed.", hash, error);
  }
  if (!(parsed instanceof Transaction)) {
    fail(
      "Fee-bump transactions are not supported for recovered agreements.",
      hash,
    );
  }
  return parsed;
}

// ---------------------------------------------------------------------------
// create_agreement invocation decoding
// ---------------------------------------------------------------------------

function readAccountAddress(
  scVal: unknown,
  label: string,
  hash: string,
): string {
  if (!xdr.ScVal.is(scVal) || scVal.type !== "scvAddress") {
    fail(`${label} must be an address ScVal.`, hash);
  }
  let value: string;
  try {
    value = Address.fromScVal(scVal).toString();
  } catch (error) {
    fail(`${label} is not a valid Stellar address.`, hash, error);
  }
  if (!StrKey.isValidEd25519PublicKey(value)) {
    fail(`${label} must be a Stellar account address.`, hash);
  }
  return value;
}

function readPositiveI128(
  scVal: unknown,
  label: string,
  hash: string,
): string {
  if (!xdr.ScVal.is(scVal) || scVal.type !== "scvI128") {
    fail(`${label} must be an i128 ScVal.`, hash);
  }
  let value: unknown;
  try {
    value = scValToNative(scVal);
  } catch (error) {
    fail(`Could not decode ${label}.`, hash, error);
  }
  if (
    typeof value !== "bigint" ||
    value <= BigInt(0) ||
    value > I128_MAX
  ) {
    fail(`${label} must be a positive i128 amount.`, hash);
  }
  return value.toString();
}

function readPositiveU64(
  scVal: unknown,
  label: string,
  hash: string,
): string {
  if (!xdr.ScVal.is(scVal) || scVal.type !== "scvU64") {
    fail(`${label} must be a u64 ScVal.`, hash);
  }
  const value: unknown = scVal.u64;
  if (typeof value !== "bigint" || value <= BigInt(0) || value > U64_MAX) {
    fail(`${label} must be a positive u64 value.`, hash);
  }
  return value.toString();
}

function readBytes32(
  scVal: unknown,
  label: string,
  hash: string,
): string {
  if (!xdr.ScVal.is(scVal) || scVal.type !== "scvBytes") {
    fail(`${label} must be a bytes ScVal.`, hash);
  }
  let value: unknown;
  try {
    value = scValToNative(scVal);
  } catch (error) {
    fail(`Could not decode ${label}.`, hash, error);
  }
  if (!(value instanceof Uint8Array) || value.length !== 32) {
    fail(`${label} must contain exactly 32 bytes.`, hash);
  }
  return Array.from(value, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function readMilestone(
  scVal: unknown,
  index: number,
  hash: string,
): CreateAgreementMilestoneArg {
  const label = `milestones[${index}]`;
  if (!xdr.ScVal.is(scVal) || scVal.type !== "scvMap") {
    fail(`${label} must be a map ScVal.`, hash);
  }
  const rawEntries: unknown = scVal.map;
  if (!Array.isArray(rawEntries)) {
    fail(`${label} contains an invalid map.`, hash);
  }

  const allowed = new Set<string>(MILESTONE_FIELDS);
  const fields = new Map<string, xdr.ScVal>();
  for (const rawEntry of rawEntries) {
    if (!isRecord(rawEntry)) {
      fail(`${label} contains a malformed map entry.`, hash);
    }
    const key = rawEntry.key;
    const val = rawEntry.val;
    if (!xdr.ScVal.is(key) || !xdr.ScVal.is(val)) {
      fail(`${label} contains a malformed map entry.`, hash);
    }
    if (key.type !== "scvSymbol") {
      fail(`${label} field keys must be symbols.`, hash);
    }
    const name = key.sym.toString();
    if (!allowed.has(name)) {
      fail(`${label} has unexpected field "${name}".`, hash);
    }
    if (fields.has(name)) {
      fail(`${label} has duplicate field "${name}".`, hash);
    }
    fields.set(name, val);
  }
  for (const name of MILESTONE_FIELDS) {
    if (!fields.has(name)) {
      fail(`${label} is missing required field "${name}".`, hash);
    }
  }

  return {
    amount: readPositiveI128(
      fields.get("amount"),
      `${label}.amount`,
      hash,
    ),
    deliverableHash: readBytes32(
      fields.get("deliverable_hash"),
      `${label}.deliverable_hash`,
      hash,
    ),
    deadline: readPositiveU64(
      fields.get("deadline"),
      `${label}.deadline`,
      hash,
    ),
  };
}

function readMilestones(
  scVal: unknown,
  hash: string,
): CreateAgreementMilestoneArg[] {
  if (!xdr.ScVal.is(scVal) || scVal.type !== "scvVec") {
    fail("milestones must be a vector ScVal.", hash);
  }
  const items: unknown = scVal.vec;
  if (!Array.isArray(items)) {
    fail("milestones must be a valid vector.", hash);
  }
  if (items.length < MIN_MILESTONES || items.length > MAX_MILESTONES) {
    fail(
      `milestones must contain between ${MIN_MILESTONES} and ${MAX_MILESTONES} items.`,
      hash,
    );
  }
  return items.map((item, index) => readMilestone(item, index, hash));
}

function decodeCreateAgreementInvocation(
  transaction: Transaction,
  config: StellarConfig,
  hash: string,
): CreateAgreementInvocation {
  const operations = transaction.operations;
  if (!Array.isArray(operations) || operations.length !== 1) {
    fail(
      "The recovered transaction must contain exactly one operation.",
      hash,
    );
  }
  const operation = operations[0];
  if (!isRecord(operation) || operation.type !== "invokeHostFunction") {
    fail(
      "The recovered transaction operation must be an invokeHostFunction operation.",
      hash,
    );
  }
  const hostFunction = operation.func;
  if (
    !xdr.HostFunction.is(hostFunction) ||
    hostFunction.type !== "hostFunctionTypeInvokeContract"
  ) {
    fail(
      "The recovered transaction must invoke a contract function.",
      hash,
    );
  }
  const invoke = hostFunction.invokeContract;
  if (!isRecord(invoke) || !xdr.ScAddress.is(invoke.contractAddress)) {
    fail(
      "The recovered transaction has a malformed contract invocation.",
      hash,
    );
  }

  let invocationContractId: string;
  try {
    invocationContractId = Address.fromScAddress(
      invoke.contractAddress,
    ).toString();
  } catch (error) {
    fail(
      "The recovered transaction has an invalid contract address.",
      hash,
      error,
    );
  }
  if (invocationContractId !== config.contractId) {
    fail(
      "The recovered transaction does not invoke the configured StagePay contract.",
      hash,
    );
  }
  if (String(invoke.functionName) !== CREATE_AGREEMENT_FUNCTION) {
    fail(
      `The recovered transaction does not call ${CREATE_AGREEMENT_FUNCTION}.`,
      hash,
    );
  }

  const args: unknown = invoke.args;
  if (!Array.isArray(args) || args.length !== 5) {
    fail(
      `${CREATE_AGREEMENT_FUNCTION} must receive exactly five arguments.`,
      hash,
    );
  }

  const client = readAccountAddress(args[0], "client", hash);
  const freelancer = readAccountAddress(args[1], "freelancer", hash);
  const resolver = readAccountAddress(args[2], "resolver", hash);
  const totalAmount = readPositiveI128(args[3], "totalAmount", hash);
  const milestones = readMilestones(args[4], hash);

  if (
    client === freelancer ||
    client === resolver ||
    freelancer === resolver
  ) {
    fail("The recovered transaction has invalid parties.", hash);
  }

  let milestoneSum = BigInt(0);
  for (const milestone of milestones) {
    milestoneSum += BigInt(milestone.amount);
  }
  if (milestoneSum !== BigInt(totalAmount)) {
    fail(
      "The recovered transaction milestone amounts do not equal totalAmount.",
      hash,
    );
  }

  if (transaction.source !== client) {
    fail(
      "The recovered transaction source does not match the client argument.",
      hash,
    );
  }
  const operationSource = operation.source;
  if (
    operationSource !== undefined &&
    operationSource !== null &&
    (typeof operationSource !== "string" || operationSource !== client)
  ) {
    fail(
      "The recovered transaction operation source does not match the client argument.",
      hash,
    );
  }

  return {
    client,
    freelancer,
    resolver,
    totalAmount,
    milestones,
  };
}

// ---------------------------------------------------------------------------
// Result and agreement verification
// ---------------------------------------------------------------------------

function readTransactionResult(
  rawResult: unknown,
  hash: string,
): xdr.TransactionResultResult {
  if (!isRecord(rawResult) || typeof rawResult.toXdr !== "function") {
    fail(
      "The recovered transaction result is missing or malformed.",
      hash,
    );
  }
  let parsed: xdr.TransactionResult;
  try {
    parsed = xdr.TransactionResult.fromXdr(
      (rawResult as unknown as xdr.TransactionResult).toXdr("base64"),
      "base64",
    );
  } catch (error) {
    fail("The recovered transaction result is malformed.", hash, error);
  }
  if (
    !parsed ||
    !isRecord(parsed.result) ||
    typeof parsed.result.type !== "string"
  ) {
    fail("The recovered transaction result is malformed.", hash);
  }
  return parsed.result;
}

function assertSuccessfulInvokeResult(
  result: xdr.TransactionResultResult,
  hash: string,
): void {
  if (result.type !== "txSuccess") {
    fail(
      "The transaction status is SUCCESS, but its result is not a successful transaction result.",
      hash,
    );
  }
  const results: unknown = result.results;
  if (!Array.isArray(results) || results.length !== 1) {
    fail(
      "The successful transaction result does not contain exactly one operation result.",
      hash,
    );
  }
  const operationResult: unknown = results[0];
  if (!xdr.OperationResult.is(operationResult) || operationResult.type !== "opInner") {
    fail("The successful transaction operation result is not valid.", hash);
  }
  const operationResultTr = operationResult.tr;
  if (
    !isRecord(operationResultTr) ||
    operationResultTr.type !== "invokeHostFunction"
  ) {
    fail(
      "The successful transaction operation result does not match invokeHostFunction.",
      hash,
    );
  }
  const hostFunctionResult = operationResultTr.invokeHostFunctionResult;
  if (
    !isRecord(hostFunctionResult) ||
    hostFunctionResult.type !== "invokeHostFunctionSuccess"
  ) {
    fail(
      "The successful transaction invokeHostFunction result is not successful.",
      hash,
    );
  }
}

function readAgreementIdReturnValue(response: Record<string, unknown>, hash: string): AgreementId {
  const returnValue = response.returnValue;
  if (!xdr.ScVal.is(returnValue) || returnValue.type !== "scvU64") {
    fail(
      "The transaction did not return an agreement ID as a u64 ScVal.",
      hash,
    );
  }
  const rawId: unknown = returnValue.u64;
  if (typeof rawId !== "bigint" || rawId < BigInt(0) || rawId > U64_MAX) {
    fail("The transaction returned an invalid u64 agreement ID.", hash);
  }
  try {
    return parseAgreementId(rawId.toString());
  } catch (error) {
    if (error instanceof InvalidAgreementIdError) {
      fail("The transaction returned an invalid agreement ID.", hash, error);
    }
    fail("The transaction returned an invalid agreement ID.", hash, error);
  }
}

async function verifyAgreementOnChain(
  invocation: CreateAgreementInvocation,
  agreementId: AgreementId,
  server: rpc.Server,
  hash: string,
): Promise<void> {
  let agreementResult;
  try {
    agreementResult = await getAgreement(agreementId, server);
  } catch (error) {
    fail(
      `Could not load the created agreement to verify it: ${errorMessage(error)}`,
      hash,
      error,
    );
  }
  if (agreementResult.status === "not_found") {
    fail(
      `The transaction returned agreement ID ${agreementId}, but the agreement was not found on-chain.`,
      hash,
    );
  }
  const agreement = agreementResult.value;
  if (
    agreement.id !== agreementId ||
    agreement.client !== invocation.client ||
    agreement.freelancer !== invocation.freelancer ||
    agreement.resolver !== invocation.resolver ||
    agreement.totalAmount !== invocation.totalAmount ||
    agreement.milestoneCount !== invocation.milestones.length
  ) {
    fail(
      "The on-chain agreement does not match the recovered transaction.",
      hash,
    );
  }

  let milestonesResult;
  try {
    milestonesResult = await getMilestones(agreementId, server);
  } catch (error) {
    fail(
      `Could not load the created agreement milestones to verify them: ${errorMessage(error)}`,
      hash,
      error,
    );
  }
  if (milestonesResult.status === "not_found") {
    fail(
      `The milestones for agreement ID ${agreementId} were not found on-chain.`,
      hash,
    );
  }
  const milestones = milestonesResult.value;
  if (milestones.length !== invocation.milestones.length) {
    fail(
      "The on-chain agreement milestone count does not match the recovered transaction.",
      hash,
    );
  }
  for (let index = 0; index < milestones.length; index += 1) {
    const actual = milestones[index];
    const expected = invocation.milestones[index];
    if (
      actual.amount !== expected.amount ||
      actual.deliverableHash !== expected.deliverableHash ||
      actual.deadline !== expected.deadline
    ) {
      fail(
        `The on-chain agreement milestone ${index} does not match the recovered transaction.`,
        hash,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Public verification path
// ---------------------------------------------------------------------------

export async function verifyRecoveredCreateAgreement(
  hash: string,
  expectedClient: string,
  server?: rpc.Server,
): Promise<RecoveredCreateAgreementResult>;
export async function verifyRecoveredCreateAgreement(
  hash: string,
  server: rpc.Server,
  expectedClient: string,
): Promise<RecoveredCreateAgreementResult>;
export async function verifyRecoveredCreateAgreement(
  hash: string,
  serverOrClient?: rpc.Server | string,
  expectedClientOrServer?: string | rpc.Server,
): Promise<RecoveredCreateAgreementResult> {
  const server =
    typeof serverOrClient === "string"
      ? ((expectedClientOrServer as rpc.Server | undefined) ??
        getSorobanServer())
      : (serverOrClient ?? getSorobanServer());
  const expectedClient =
    typeof serverOrClient === "string"
      ? serverOrClient
      : (expectedClientOrServer as string | undefined);

  const normalizedHash = normalizeTransactionHash(hash);

  if (
    typeof expectedClient !== "string" ||
    !StrKey.isValidEd25519PublicKey(expectedClient)
  ) {
    throw new RecoveredAgreementVerificationError(
      "The expected client is not a valid Stellar public key.",
      normalizedHash,
    );
  }

  let config: StellarConfig;
  try {
    config = getStellarConfig();
  } catch (error) {
    throw new RecoveredAgreementVerificationError(
      "Stellar configuration could not be loaded for transaction verification.",
      normalizedHash,
      error,
    );
  }

  await assertConfiguredNetwork(config, server, normalizedHash);

  let response: unknown;
  try {
    response = await server.getTransaction(normalizedHash);
  } catch (error) {
    throw new ContractTransactionError(
      "rpc",
      "Could not read the recovered transaction from Soroban RPC for verification.",
      { hash: normalizedHash, cause: error },
    );
  }
  if (!isRecord(response) || typeof response.status !== "string") {
    throw new ContractTransactionError(
      "rpc",
      "Soroban RPC returned an invalid transaction response while verifying.",
      { hash: normalizedHash },
    );
  }

  if (response.status === "NOT_FOUND") {
    return {
      status: "pending",
      hash: normalizedHash,
      message:
        "The transaction was not found on-chain yet. Check the transaction hash again later before trying another agreement creation.",
    };
  }
  if (response.status !== "SUCCESS" && response.status !== "FAILED") {
    throw new ContractTransactionError(
      "rpc",
      "Soroban RPC returned an unexpected transaction status while verifying.",
      { hash: normalizedHash },
    );
  }

  const transaction = parseTransactionEnvelope(
    response,
    config,
    normalizedHash,
  );
  const computedHash = hashToHex(transaction.hash());
  if (computedHash !== normalizedHash) {
    fail(
      "The recovered transaction envelope does not match the requested transaction hash.",
      normalizedHash,
    );
  }

  const invocation = decodeCreateAgreementInvocation(
    transaction,
    config,
    normalizedHash,
  );
  if (invocation.client !== expectedClient) {
    fail(
      "The recovered transaction client does not match the expected wallet address.",
      normalizedHash,
    );
  }
  const result = readTransactionResult(response.resultXdr, normalizedHash);
  const ledger = isNonNegativeInteger(response.ledger)
    ? response.ledger
    : null;

  if (response.status === "SUCCESS") {
    assertSuccessfulInvokeResult(result, normalizedHash);
    const agreementId = readAgreementIdReturnValue(response, normalizedHash);
    await verifyAgreementOnChain(
      invocation,
      agreementId,
      server,
      normalizedHash,
    );
    return {
      status: "confirmed",
      hash: normalizedHash,
      ledger: ledger ?? 0,
      returnValue: BigInt(agreementId),
      agreementId,
    };
  }

  if (
    result.type === "txSuccess" ||
    result.type === "txFeeBumpInnerSuccess"
  ) {
    fail(
      "The transaction status is FAILED, but its result reports success. Transaction verification was stopped.",
      normalizedHash,
    );
  }
  return {
    status: "failed",
    hash: normalizedHash,
    ledger,
    resultCode: result.type,
    message: "The transaction failed on-chain.",
  };
}
