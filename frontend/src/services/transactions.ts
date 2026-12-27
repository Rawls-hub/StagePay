import {
  BASE_FEE,
  Contract,
  StrKey,
  Transaction,
  TransactionBuilder,
  scValToNative,
  xdr,
  type FeeBumpTransaction,
  type rpc,
} from "@stellar/stellar-sdk";
import { signTransaction as freighterSignTransaction } from "@stellar/varial-sdk";

import {
  StellarConfigError,
  getStellarConfig,
  type StellarConfig,
} from "@/lib/stellar-config";

import { getSorobanServer } from "./soroban";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Seconds the prepared transaction stays valid before the network rejects it. */
export const TRANSACTION_TIMEOUT_SECONDS = 120;

/** Default total time to poll `getTransaction` before returning `pending`. */
export const DEFAULT_POLL_TIMEOUT_MS = 60_000;

/** Default delay between `getTransaction` polls. */
export const DEFAULT_POLL_INTERVAL_MS = 2_000;

const USER_REJECTION_ERROR_CODE = -4;
const USER_REJECTION_PATTERN =
  /user (?:declined|rejected|cancel(?:l)?ed)|declined access|rejected this request|rejected the request|transaction declined|signature rejected/i;
const CONTRACT_ERROR_PATTERN = /Error\(Contract,\s*#(\d+)\)/;

// ---------------------------------------------------------------------------
// Errors and types
// ---------------------------------------------------------------------------

export type TransactionErrorKind =
  | "config"
  | "user_rejected"
  | "wallet"
  | "simulation"
  | "submission"
  | "not_submitted"
  | "storage"
  | "rpc";

export type ContractTransactionErrorOptions = {
  hash?: string;
  contractErrorCode?: number;
  resultCode?: string;
  cause?: unknown;
};

/** Typed failure raised before a transaction reaches a final ledger status. */
export class ContractTransactionError extends Error {
  readonly kind: TransactionErrorKind;
  /** Transaction hash when it is known. The transaction may still be pending. */
  readonly hash?: string;
  /** StagePay contract error code, when the contract rejected the call. */
  readonly contractErrorCode?: number;
  /** Stellar transaction result code, when the network returned one. */
  readonly resultCode?: string;
  readonly cause?: unknown;

  constructor(
    kind: TransactionErrorKind,
    message: string,
    options: ContractTransactionErrorOptions = {},
  ) {
    super(message);
    this.name = "ContractTransactionError";
    this.kind = kind;
    this.hash = options.hash;
    this.contractErrorCode = options.contractErrorCode;
    this.resultCode = options.resultCode;
    this.cause = options.cause;
  }
}

/** Connected wallet details from the existing wallet hook. */
export type ConnectedWallet = {
  address: string;
  networkPassphrase: string;
};

export type FreighterSignResult = {
  signedTxXdr: string;
  signerAddress: string;
  error?: { code?: number; message?: string };
};

/** Matches the installed `signTransaction` API from `@stellar/varial-sdk`. */
export type FreighterSignTransaction = (
  transactionXdr: string,
  options: { networkPassphrase: string; address: string },
) => Promise<FreighterSignResult>;

export type ConfirmedTransaction = {
  status: "confirmed";
  hash: string;
  ledger: number;
  returnValue?: unknown;
};

export type FailedTransaction = {
  status: "failed";
  hash: string;
  ledger: number | null;
  resultCode: string | null;
  message: string;
};

/**
 * Polling stopped before the network reported a final status.
 * The transaction may still confirm. Do not treat this as a failure.
 */
export type PendingTransaction = {
  status: "pending";
  hash: string;
  message: string;
};

export type TransactionResult =
  | ConfirmedTransaction
  | FailedTransaction
  | PendingTransaction;

export type PollTransactionOptions = {
  timeoutMs?: number;
  intervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type SubmitContractCallOptions = {
  /** Called once after the transaction is accepted as PENDING or DUPLICATE. */
  onTransactionSubmitted?: (hash: string) => void | Promise<void>;
  functionName: string;
  /** Arguments encoded as ScVal. Callers convert u64/i128/u32 values exactly. */
  args?: xdr.ScVal[];
  wallet: ConnectedWallet;
  server?: rpc.Server;
  /** Injectable wallet signer. Defaults to the installed SDK `signTransaction`. */
  signTransaction?: FreighterSignTransaction;
  pollTimeoutMs?: number;
  pollIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isScValLike(value: unknown): boolean {
  return isRecord(value) && typeof value.toXDR === "function";
}

function readErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  if (isRecord(error) && typeof error.message === "string") {
    const message = error.message.trim();
    if (message.length > 0) {
      return message;
    }
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error.trim();
  }
  return fallback;
}

function readContractErrorCode(message: string): number | undefined {
  const match = CONTRACT_ERROR_PATTERN.exec(message);
  if (!match) {
    return undefined;
  }
  const code = Number(match[1]);
  return Number.isSafeInteger(code) ? code : undefined;
}

function isUserRejection(
  error: { code?: number; message?: string } | undefined,
): boolean {
  if (!error) {
    return false;
  }
  if (error.code === USER_REJECTION_ERROR_CODE) {
    return true;
  }
  return typeof error.message === "string" && USER_REJECTION_PATTERN.test(error.message);
}

function loadConfig(): StellarConfig {
  try {
    return getStellarConfig();
  } catch (error) {
    if (error instanceof StellarConfigError) {
      throw new ContractTransactionError("config", error.message, {
        cause: error,
      });
    }
    throw new ContractTransactionError(
      "config",
      "Stellar configuration could not be loaded.",
      { cause: error },
    );
  }
}

function readResultCode(resultXdr: unknown): string | null {
  try {
    if (!isRecord(resultXdr)) {
      return null;
    }
    const result = resultXdr.result;
    // SDK v17 XDR values expose the result union code as `result.type`.
    if (
      isRecord(result) &&
      typeof result.type === "string" &&
      result.type.length > 0
    ) {
      return result.type;
    }
    // Safe fallback for older function-based XDR result objects.
    if (typeof result === "function") {
      const value = (result as () => unknown).call(resultXdr);
      if (isRecord(value)) {
        if (typeof value.type === "string" && value.type.length > 0) {
          return value.type;
        }
        if (typeof value.switch === "function") {
          const unionSwitch = (value.switch as () => unknown).call(value);
          if (
            isRecord(unionSwitch) &&
            typeof unionSwitch.name === "string" &&
            unionSwitch.name.length > 0
          ) {
            return unionSwitch.name;
          }
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Convert the raw transaction hash bytes into lowercase hex. */
function hashToHex(hash: Uint8Array): string {
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

const defaultFreighterSigner: FreighterSignTransaction = (
  transactionXdr,
  options,
) => freighterSignTransaction(transactionXdr, options);

// ---------------------------------------------------------------------------
// Transaction polling
// ---------------------------------------------------------------------------

/**
 * Poll `getTransaction` for one hash with a bounded timeout.
 * This function never submits a transaction and never retries submission.
 * A timeout returns `{ status: "pending" }` because the outcome is unknown.
 */
export async function pollTransactionStatus(
  hash: string,
  server: rpc.Server,
  options: PollTransactionOptions = {},
): Promise<TransactionResult> {
  if (typeof hash !== "string" || hash.trim().length === 0) {
    throw new ContractTransactionError(
      "config",
      "Transaction hash is required to poll transaction status.",
    );
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;
  const intervalMs = options.intervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  if (!isPositiveFiniteNumber(timeoutMs)) {
    throw new ContractTransactionError(
      "config",
      "Polling timeout must be a positive number of milliseconds.",
    );
  }
  if (!isPositiveFiniteNumber(intervalMs)) {
    throw new ContractTransactionError(
      "config",
      "Polling interval must be a positive number of milliseconds.",
    );
  }

  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? defaultSleep;
  const deadline = now() + timeoutMs;
  // Hard attempt bound so a stalled clock cannot cause an endless loop.
  const maxAttempts = Math.ceil(timeoutMs / intervalMs) + 1;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let response: unknown;
    try {
      response = await server.getTransaction(hash);
    } catch (error) {
      throw new ContractTransactionError(
        "rpc",
        "Could not read the transaction status from Soroban RPC. The transaction outcome is unknown. Check the hash before trying again.",
        { hash, cause: error },
      );
    }

    if (!isRecord(response) || typeof response.status !== "string") {
      throw new ContractTransactionError(
        "rpc",
        "Soroban RPC returned an invalid transaction status response.",
        { hash },
      );
    }

    if (response.status === "SUCCESS") {
      const ledger =
        typeof response.ledger === "number" && Number.isInteger(response.ledger)
          ? response.ledger
          : 0;
      let returnValue: unknown;
      if (isScValLike(response.returnValue)) {
        try {
          returnValue = scValToNative(response.returnValue as xdr.ScVal);
        } catch {
          returnValue = undefined;
        }
      }
      return {
        status: "confirmed",
        hash,
        ledger,
        ...(returnValue !== undefined ? { returnValue } : {}),
      };
    }

    if (response.status === "FAILED") {
      return {
        status: "failed",
        hash,
        ledger:
          typeof response.ledger === "number" &&
          Number.isInteger(response.ledger)
            ? response.ledger
            : null,
        resultCode: readResultCode(response.resultXdr),
        message: "The transaction failed on-chain.",
      };
    }

    if (response.status !== "NOT_FOUND") {
      throw new ContractTransactionError(
        "rpc",
        "Soroban RPC returned an unexpected transaction status.",
        { hash },
      );
    }

    if (now() >= deadline) {
      break;
    }
    await sleep(Math.min(intervalMs, deadline - now()));
  }

  return {
    status: "pending",
    hash,
    message:
      "The transaction is still pending after the polling timeout. It may still confirm on-chain. Check the transaction hash before trying again.",
  };
}

// ---------------------------------------------------------------------------
// Contract invocation
// ---------------------------------------------------------------------------

/**
 * Build, simulate, prepare, sign and submit one StagePay contract call.
 *
 * Call this only from an explicit user action. It requests one wallet
 * signature and submits the signed transaction at most once.
 */
export async function submitContractCall(
  options: SubmitContractCallOptions,
): Promise<TransactionResult> {
  const config = loadConfig();

  const functionName = options.functionName?.trim();
  if (!functionName) {
    throw new ContractTransactionError(
      "config",
      "Contract function name is required.",
    );
  }

  const args = options.args ?? [];
  if (!Array.isArray(args) || !args.every(isScValLike)) {
    throw new ContractTransactionError(
      "config",
      "Contract call arguments must be ScVal values.",
    );
  }

  const wallet = options.wallet;
  if (!isRecord(wallet) || typeof wallet.address !== "string") {
    throw new ContractTransactionError(
      "config",
      "A connected wallet address is required.",
    );
  }
  if (!StrKey.isValidEd25519PublicKey(wallet.address)) {
    throw new ContractTransactionError(
      "config",
      "The connected wallet address is not a valid Stellar public key.",
    );
  }
  if (wallet.networkPassphrase !== config.networkPassphrase) {
    throw new ContractTransactionError(
      "config",
      "The connected wallet is not on the configured Stellar network. Switch Freighter to Stellar Testnet and try again.",
    );
  }

  const pollTimeoutMs = options.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  if (
    !isPositiveFiniteNumber(pollTimeoutMs) ||
    !isPositiveFiniteNumber(pollIntervalMs)
  ) {
    throw new ContractTransactionError(
      "config",
      "Polling timeout and interval must be positive numbers of milliseconds.",
    );
  }

  let server: rpc.Server;
  if (options.server) {
    server = options.server;
  } else {
    try {
      server = getSorobanServer();
    } catch (error) {
      throw new ContractTransactionError(
        "config",
        "Could not create the Soroban RPC client from the configured URL.",
        { cause: error },
      );
    }
  }

  // 1. Load the signer account so the transaction has the correct sequence.
  let sourceAccount: Awaited<ReturnType<rpc.Server["getAccount"]>>;
  try {
    sourceAccount = await server.getAccount(wallet.address);
  } catch (error) {
    throw new ContractTransactionError(
      "rpc",
      "Could not load the wallet account from Soroban RPC.",
      { cause: error },
    );
  }

  // 2. Build one contract invocation with the configured contract and network.
  let transaction: Transaction;
  try {
    const contract = new Contract(config.contractId);
    transaction = new TransactionBuilder(sourceAccount, {
      fee: BASE_FEE,
      networkPassphrase: config.networkPassphrase,
    })
      .addOperation(contract.call(functionName, ...args))
      .setTimeout(TRANSACTION_TIMEOUT_SECONDS)
      .build();
  } catch (error) {
    throw new ContractTransactionError(
      "config",
      "Could not build the contract invocation transaction.",
      { cause: error },
    );
  }

  // 3. Simulate and surface simulation errors before preparing or signing.
  let simulation: unknown;
  try {
    simulation = await server.simulateTransaction(transaction);
  } catch (error) {
    throw new ContractTransactionError(
      "rpc",
      "Soroban RPC simulation request failed.",
      { cause: error },
    );
  }
  if (!isRecord(simulation)) {
    throw new ContractTransactionError(
      "rpc",
      "Soroban RPC returned an invalid simulation response.",
    );
  }
  if (typeof simulation.error === "string" && simulation.error.length > 0) {
    const message = simulation.error.trim();
    throw new ContractTransactionError(
      "simulation",
      readErrorMessage(message, "Contract simulation failed."),
      { contractErrorCode: readContractErrorCode(message) },
    );
  }
  if (simulation.restorePreamble !== undefined) {
    throw new ContractTransactionError(
      "simulation",
      "Contract state must be restored before this transaction can succeed.",
    );
  }

  // 4. Prepare the transaction with the simulation footprint, auth and fee.
  let prepared: unknown;
  try {
    prepared = await server.prepareTransaction(transaction);
  } catch (error) {
    const message = readErrorMessage(
      error,
      "Could not prepare the transaction with Soroban RPC.",
    );
    if (
      /simulat|Host function|Error\(Contract/i.test(message)
    ) {
      throw new ContractTransactionError("simulation", message, {
        contractErrorCode: readContractErrorCode(message),
        cause: error,
      });
    }
    throw new ContractTransactionError(
      "rpc",
      "Could not prepare the transaction with Soroban RPC.",
      { cause: error },
    );
  }
  if (
    !isRecord(prepared) ||
    typeof prepared.toXDR !== "function" ||
    typeof prepared.hash !== "function"
  ) {
    throw new ContractTransactionError(
      "rpc",
      "Soroban RPC returned an invalid prepared transaction.",
    );
  }
  const preparedTransaction = prepared as unknown as Transaction;
  const preparedHash = hashToHex(preparedTransaction.hash());

  // 5. Request one explicit wallet signature. Never sign automatically.
  const signer = options.signTransaction ?? defaultFreighterSigner;
  let signResult: FreighterSignResult;
  try {
    signResult = await signer(preparedTransaction.toXdr(), {
      networkPassphrase: config.networkPassphrase,
      address: wallet.address,
    });
  } catch (error) {
    const message = readErrorMessage(
      error,
      "Freighter could not sign the transaction.",
    );
    if (USER_REJECTION_PATTERN.test(message)) {
      throw new ContractTransactionError(
        "user_rejected",
        "You rejected the signing request. No transaction was submitted.",
        { cause: error },
      );
    }
    throw new ContractTransactionError("wallet", message, { cause: error });
  }

  if (!isRecord(signResult)) {
    throw new ContractTransactionError(
      "wallet",
      "Freighter returned an invalid signing response.",
      { hash: preparedHash },
    );
  }
  if (signResult.error) {
    if (isUserRejection(signResult.error)) {
      throw new ContractTransactionError(
        "user_rejected",
        "You rejected the signing request. No transaction was submitted.",
      );
    }
    throw new ContractTransactionError(
      "wallet",
      readErrorMessage(
        signResult.error,
        "Freighter could not sign the transaction.",
      ),
    );
  }
  if (
    typeof signResult.signedTxXdr !== "string" ||
    signResult.signedTxXdr.trim().length === 0
  ) {
    throw new ContractTransactionError(
      "wallet",
      "Freighter did not return a signed transaction.",
      { hash: preparedHash },
    );
  }
  if (
    typeof signResult.signerAddress !== "string" ||
    signResult.signerAddress.length === 0
  ) {
    throw new ContractTransactionError(
      "wallet",
      "Freighter did not return the signer address.",
      { hash: preparedHash },
    );
  }
  if (signResult.signerAddress !== wallet.address) {
    throw new ContractTransactionError(
      "wallet",
      "Freighter signed the transaction with a different account. Switch Freighter to the connected account and try again.",
      { hash: preparedHash },
    );
  }

  let signedTransaction: Transaction;
  try {
    const parsed: Transaction | FeeBumpTransaction = TransactionBuilder.fromXDR(
      signResult.signedTxXdr,
      config.networkPassphrase,
    );
    if (!(parsed instanceof Transaction)) {
      throw new Error("Fee bump transactions are not supported.");
    }
    signedTransaction = parsed;
  } catch (error) {
    throw new ContractTransactionError(
      "wallet",
      "Freighter returned an invalid signed transaction.",
      { hash: preparedHash, cause: error },
    );
  }
  if (hashToHex(signedTransaction.hash()) !== preparedHash) {
    throw new ContractTransactionError(
      "wallet",
      "The signed transaction does not match the prepared transaction.",
      { hash: preparedHash },
    );
  }

  // 6. Submit exactly once. Never retry automatically.
  let sendResult: unknown;
  try {
    sendResult = await server.sendTransaction(signedTransaction);
  } catch (error) {
    throw new ContractTransactionError(
      "rpc",
      "Could not send the transaction to Soroban RPC. The transaction may or may not have been submitted. Check the hash before trying again.",
      { hash: preparedHash, cause: error },
    );
  }
  if (
    !isRecord(sendResult) ||
    typeof sendResult.status !== "string" ||
    typeof sendResult.hash !== "string" ||
    sendResult.hash.length === 0
  ) {
    throw new ContractTransactionError(
      "rpc",
      "Soroban RPC returned an invalid submission response.",
      { hash: preparedHash },
    );
  }
  if (sendResult.hash !== preparedHash) {
    throw new ContractTransactionError(
      "rpc",
      "Soroban RPC returned a different transaction hash.",
      { hash: preparedHash },
    );
  }

  if (sendResult.status === "ERROR") {
    const message =
      "Soroban RPC rejected the transaction before it was included in a ledger. It was not submitted again.";
    throw new ContractTransactionError("not_submitted", message, {
      hash: preparedHash,
      resultCode: readResultCode(sendResult.errorResult) ?? undefined,
    });
  }
  if (sendResult.status === "TRY_AGAIN_LATER") {
    throw new ContractTransactionError(
      "not_submitted",
      "Soroban RPC is busy and did not accept the transaction. It was not retried automatically. Try again later.",
      { hash: preparedHash },
    );
  }
  if (
    sendResult.status !== "PENDING" &&
    sendResult.status !== "DUPLICATE"
  ) {
    throw new ContractTransactionError(
      "rpc",
      "Soroban RPC returned an unexpected submission status.",
      { hash: preparedHash },
    );
  }

  if (typeof options.onTransactionSubmitted === "function") {
    try {
      await options.onTransactionSubmitted(preparedHash);
    } catch (error) {
      throw new ContractTransactionError(
        "storage",
        readErrorMessage(
          error,
          "Could not persist the submitted transaction hash. The transaction may still confirm on-chain.",
        ),
        { hash: preparedHash, cause: error },
      );
    }
  }

  // 7. Poll until a final status or the bounded timeout. A DUPLICATE response
  // means the RPC already knows this exact transaction. Never send it again;
  // poll the same hash so the real status is reported.
  return pollTransactionStatus(preparedHash, server, {
    timeoutMs: pollTimeoutMs,
    intervalMs: pollIntervalMs,
    now: options.now,
    sleep: options.sleep,
  });
}
