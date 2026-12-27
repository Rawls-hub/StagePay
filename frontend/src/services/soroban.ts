import {
  Account,
  BASE_FEE,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

import {
  StellarConfigError,
  getStellarConfig,
  type StellarConfig,
} from "@/lib/stellar-config";

/** Contract event topic emitted by `create_agreement`. */
export const AGREEMENT_CREATED_TOPIC = "agreement_created";

export const MIN_EVENT_PAGE_LIMIT = 1;
export const DEFAULT_EVENT_PAGE_LIMIT = 100;
/** Maximum page limit accepted by Stellar RPC `getEvents`. */
export const MAX_EVENT_PAGE_LIMIT = 10_000;

const RPC_REQUEST_TIMEOUT_MS = 30_000;

/**
 * Neutral source account used only to build read-only simulation
 * transactions. It never signs and never pays fees.
 */
const SIMULATION_SOURCE_ADDRESS =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class SorobanError extends Error {
  readonly cause?: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "SorobanError";
    this.cause = cause;
  }
}

export class SorobanConfigError extends SorobanError {
  constructor(message: string, cause?: unknown) {
    super(message, cause);
    this.name = "SorobanConfigError";
  }
}

/** Network, transport, or RPC request failures. */
export class SorobanRpcError extends SorobanError {
  constructor(message: string, cause?: unknown) {
    super(message, cause);
    this.name = "SorobanRpcError";
  }
}

/** Contract simulation returned an error, or the call input was invalid. */
export class SorobanSimulationError extends SorobanError {
  constructor(message: string, cause?: unknown) {
    super(message, cause);
    this.name = "SorobanSimulationError";
  }
}

/** An RPC response or return value had an unexpected shape. */
export class SorobanDecodingError extends SorobanError {
  constructor(message: string, cause?: unknown) {
    super(message, cause);
    this.name = "SorobanDecodingError";
  }
}

// ---------------------------------------------------------------------------
// Public result and request types
// ---------------------------------------------------------------------------

export type NetworkHealth = {
  status: "healthy";
  latestLedger: number;
  oldestLedger: number;
  ledgerRetentionWindow: number;
};

export type LatestLedgerInfo = {
  id: string;
  sequence: number;
  protocolVersion: number;
  closeTime: string;
};

export type ContractEventsRangeRequest = {
  startLedger: number;
  endLedger?: number;
  cursor?: never;
  limit?: number;
};

export type ContractEventsCursorRequest = {
  cursor: string;
  startLedger?: never;
  endLedger?: never;
  limit?: number;
};

export type ContractEventsRequest =
  | ContractEventsRangeRequest
  | ContractEventsCursorRequest;

export type SimulateContractCallOptions = {
  functionName: string;
  /** Arguments encoded as ScVal. Callers convert u64/i128 values without Number. */
  args?: xdr.ScVal[];
};

export type ContractSimulationResult = {
  functionName: string;
  /** Raw ScVal returned by the contract. */
  retval: xdr.ScVal;
  /** Decoded native value. i128/u64 values stay `bigint`, never `number`. */
  decoded: unknown;
  latestLedger: number;
};

// ---------------------------------------------------------------------------
// Configuration and server
// ---------------------------------------------------------------------------

function loadConfig(): StellarConfig {
  try {
    return getStellarConfig();
  } catch (error) {
    if (error instanceof StellarConfigError) {
      throw new SorobanConfigError(error.message, error);
    }
    throw new SorobanConfigError("Stellar configuration could not be loaded.", error);
  }
}

/** Create a new Soroban RPC server from validated configuration. */
export function createSorobanServer(
  config: StellarConfig = loadConfig(),
): rpc.Server {
  try {
    const url = new URL(config.rpcUrl);
    return new rpc.Server(config.rpcUrl, {
      allowHttp: url.protocol === "http:",
      timeout: RPC_REQUEST_TIMEOUT_MS,
    });
  } catch (error) {
    if (error instanceof SorobanError) {
      throw error;
    }
    throw new SorobanConfigError(
      "Could not create the Soroban RPC client from the configured URL.",
      error,
    );
  }
}

let cachedServer: rpc.Server | undefined;
let cachedServerUrl: string | undefined;

/** Return a reusable Soroban RPC server for the configured endpoint. */
export function getSorobanServer(): rpc.Server {
  const config = loadConfig();
  if (!cachedServer || cachedServerUrl !== config.rpcUrl) {
    cachedServer = createSorobanServer(config);
    cachedServerUrl = config.rpcUrl;
  }
  return cachedServer;
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function isScValLike(value: unknown): boolean {
  return isRecord(value) && typeof value.toXDR === "function";
}

async function callRpc<T>(
  operation: string,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof SorobanError) {
      throw error;
    }
    throw new SorobanRpcError(`Soroban RPC ${operation} request failed.`, error);
  }
}

// ---------------------------------------------------------------------------
// Network and ledger information
// ---------------------------------------------------------------------------

export async function getNetworkHealth(
  server: rpc.Server = getSorobanServer(),
): Promise<NetworkHealth> {
  const response: unknown = await callRpc("getHealth", () => server.getHealth());

  if (!isRecord(response)) {
    throw new SorobanDecodingError(
      "Soroban RPC returned an invalid health response.",
    );
  }
  if (response.status !== "healthy") {
    const status =
      typeof response.status === "string" ? `: ${response.status}` : ".";
    throw new SorobanRpcError(`Soroban RPC is not healthy${status}`);
  }

  const { latestLedger, oldestLedger, ledgerRetentionWindow } = response;
  if (
    !isNonNegativeInteger(latestLedger) ||
    !isNonNegativeInteger(oldestLedger) ||
    !isNonNegativeInteger(ledgerRetentionWindow)
  ) {
    throw new SorobanDecodingError(
      "Soroban RPC health response is missing valid ledger range values.",
    );
  }

  return {
    status: "healthy",
    latestLedger,
    oldestLedger,
    ledgerRetentionWindow,
  };
}

export async function getLatestLedgerInfo(
  server: rpc.Server = getSorobanServer(),
): Promise<LatestLedgerInfo> {
  const response: unknown = await callRpc("getLatestLedger", () =>
    server.getLatestLedger(),
  );

  if (!isRecord(response)) {
    throw new SorobanDecodingError(
      "Soroban RPC returned an invalid latest ledger response.",
    );
  }

  const { id, sequence, protocolVersion, closeTime } = response;
  if (
    typeof id !== "string" ||
    id.length === 0 ||
    !isPositiveInteger(sequence) ||
    !isPositiveInteger(protocolVersion) ||
    typeof closeTime !== "string"
  ) {
    throw new SorobanDecodingError(
      "Soroban RPC latest ledger response has an unexpected shape.",
    );
  }

  return { id, sequence, protocolVersion, closeTime };
}

// ---------------------------------------------------------------------------
// Contract events
// ---------------------------------------------------------------------------

function validateEventsPage(value: unknown): rpc.Api.GetEventsResponse {
  if (
    !isRecord(value) ||
    !Array.isArray(value.events) ||
    typeof value.cursor !== "string" ||
    !isNonNegativeInteger(value.latestLedger) ||
    !isNonNegativeInteger(value.oldestLedger)
  ) {
    throw new SorobanDecodingError(
      "Soroban RPC returned an invalid event page.",
    );
  }

  // Event records are validated one by one by the discovery layer. A single
  // malformed record must not reject the whole page and hide valid events.
  return value as unknown as rpc.Api.GetEventsResponse;
}

/**
 * Fetch StagePay `agreement_created` events.
 * Use ledger bounds in the first request, then pass the returned cursor for
 * the following pages. Cursor and ledger bounds cannot be mixed.
 */
export async function getContractEvents(
  request: ContractEventsRequest,
  server: rpc.Server = getSorobanServer(),
): Promise<rpc.Api.GetEventsResponse> {
  const config = loadConfig();
  const limit = request.limit ?? DEFAULT_EVENT_PAGE_LIMIT;

  if (
    !Number.isInteger(limit) ||
    limit < MIN_EVENT_PAGE_LIMIT ||
    limit > MAX_EVENT_PAGE_LIMIT
  ) {
    throw new SorobanRpcError(
      `Event page limit must be an integer from ${MIN_EVENT_PAGE_LIMIT} to ${MAX_EVENT_PAGE_LIMIT}.`,
    );
  }

  const hasCursor = request.cursor !== undefined;
  const hasStartLedger = request.startLedger !== undefined;
  const hasEndLedger = request.endLedger !== undefined;

  if (hasCursor && (hasStartLedger || hasEndLedger)) {
    throw new SorobanRpcError(
      "Use either a cursor or ledger bounds for contract events, not both.",
    );
  }

  const eventTopic = nativeToScVal(AGREEMENT_CREATED_TOPIC, {
    type: "symbol",
  }).toXDR("base64");

  const filters: rpc.Api.EventFilter[] = [
    {
      type: "contract",
      contractIds: [config.contractId],
      topics: [[eventTopic]],
    },
  ];

  let sdkRequest: rpc.Api.GetEventsRequest;

  if (hasCursor) {
    const cursor = request.cursor;
    if (typeof cursor !== "string" || cursor.trim().length === 0) {
      throw new SorobanRpcError("Event cursor must be a non-empty string.");
    }
    sdkRequest = { filters, cursor: cursor.trim(), limit };
  } else {
    const startLedger = request.startLedger;
    if (typeof startLedger !== "number" || !isPositiveInteger(startLedger)) {
      throw new SorobanRpcError(
        "Event startLedger must be a positive integer.",
      );
    }
    const endLedger = request.endLedger;
    if (endLedger !== undefined) {
      if (
        typeof endLedger !== "number" ||
        !Number.isInteger(endLedger) ||
        endLedger < startLedger
      ) {
        throw new SorobanRpcError(
          "Event endLedger must be an integer at or after startLedger.",
        );
      }
    }
    sdkRequest = {
      filters,
      startLedger,
      ...(endLedger !== undefined ? { endLedger } : {}),
      limit,
    };
  }

  const response: unknown = await callRpc("getEvents", () =>
    server.getEvents(sdkRequest),
  );
  return validateEventsPage(response);
}

// ---------------------------------------------------------------------------
// Read-only simulation
// ---------------------------------------------------------------------------

function buildInvocationTransaction(
  config: StellarConfig,
  functionName: string,
  args: xdr.ScVal[],
) {
  const contract = new Contract(config.contractId);
  const source = new Account(SIMULATION_SOURCE_ADDRESS, "0");
  return new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(contract.call(functionName, ...args))
    .setTimeout(30)
    .build();
}

/**
 * Simulate a contract invocation. This helper only calls `simulateTransaction`:
 * it never signs, prepares, or sends a transaction.
 */
export async function simulateContractCall(
  options: SimulateContractCallOptions,
  server: rpc.Server = getSorobanServer(),
): Promise<ContractSimulationResult> {
  const config = loadConfig();
  const functionName = options.functionName?.trim();
  if (!functionName) {
    throw new SorobanSimulationError("Contract function name is required.");
  }

  const args = options.args ?? [];
  if (!Array.isArray(args) || !args.every(isScValLike)) {
    throw new SorobanSimulationError(
      "Contract call arguments must be ScVal values.",
    );
  }

  let transaction: ReturnType<typeof buildInvocationTransaction>;
  try {
    transaction = buildInvocationTransaction(config, functionName, args);
  } catch (error) {
    throw new SorobanSimulationError(
      "Could not build the contract simulation transaction.",
      error,
    );
  }

  const response: unknown = await callRpc("simulateTransaction", () =>
    server.simulateTransaction(transaction),
  );

  if (!isRecord(response)) {
    throw new SorobanDecodingError(
      "Soroban RPC returned an invalid simulation response.",
    );
  }
  if (typeof response.error === "string" && response.error.length > 0) {
    throw new SorobanSimulationError(response.error);
  }
  if (!isNonNegativeInteger(response.latestLedger)) {
    throw new SorobanDecodingError(
      "Simulation response is missing a valid latest ledger.",
    );
  }

  const result = isRecord(response.result) ? response.result : null;
  if (!result || !isScValLike(result.retval)) {
    throw new SorobanDecodingError(
      "Simulation response did not include a contract return value.",
    );
  }

  const retval = result.retval as xdr.ScVal;
  let decoded: unknown;
  try {
    decoded = scValToNative(retval);
  } catch (error) {
    throw new SorobanDecodingError(
      "Could not decode the contract simulation result.",
      error,
    );
  }

  return {
    functionName,
    retval,
    decoded,
    latestLedger: response.latestLedger,
  };
}
