import {
  StrKey,
  nativeToScVal,
  scValToNative,
  xdr,
  type rpc,
} from "@stellar/stellar-sdk";

import { getStellarConfig } from "@/lib/stellar-config";
import type {
  AgreementCreatedEvent,
  AgreementId,
  Amount,
  ContractId,
  StellarAddress,
} from "@/types/agreement";

import {
  AGREEMENT_CREATED_TOPIC,
  SorobanRpcError,
  SorobanSimulationError,
  getContractEvents,
  simulateContractCall,
} from "./soroban";

export const LEDGER_WINDOW_SIZE = 10_000;

const MAX_PAGES_PER_WINDOW = 1_000;
const NOT_FOUND_ERROR_CODE = 21;

const U64_MAX = BigInt("18446744073709551615");
const I128_MAX = BigInt("170141183460469231731687303715884105727");
const I128_MIN_EXCLUSIVE = BigInt(0);

// ---------------------------------------------------------------------------
// Errors and types
// ---------------------------------------------------------------------------

export class AgreementDecodingError extends Error {
  readonly eventId?: string;
  readonly ledger?: number;
  readonly cause?: unknown;

  constructor(
    message: string,
    details: { eventId?: string; ledger?: number; cause?: unknown } = {},
  ) {
    super(message);
    this.name = "AgreementDecodingError";
    this.eventId = details.eventId;
    this.ledger = details.ledger;
    this.cause = details.cause;
  }
}

export class InvalidAgreementIdError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidAgreementIdError";
  }
}

export type RejectedAgreementEvent = {
  eventId?: string;
  ledger?: number;
  error: AgreementDecodingError;
};

export type AgreementDiscoveryResult = {
  agreements: AgreementCreatedEvent[];
  rejectedEvents: RejectedAgreementEvent[];
  /** Inclusive start ledger of the scan. */
  fromLedger: number;
  /** Exclusive end ledger of the scan. */
  toLedger: number;
};

export type DiscoverAgreementsOptions = {
  fromLedger: number;
  /** Exclusive end ledger. */
  toLedger: number;
  limit?: number;
  server?: rpc.Server;
};

export type AgreementValidationResult =
  | { exists: true; id: AgreementId }
  | { exists: false; id: AgreementId; reason: "not_found" };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** Return the exact XDR ScVal variant name, or null if this is not an ScVal. */
function readScValType(value: unknown): string | null {
  if (!xdr.ScVal.is(value)) {
    return null;
  }
  return value.type;
}

/** Return the entries of an ScVal map, or null if this is not a map ScVal. */
function readScValMapEntries(value: unknown): unknown[] | null {
  if (!xdr.ScVal.is(value) || value.type !== "scvMap") {
    return null;
  }
  return value.map;
}

/**
 * Validate and canonicalise a decimal u64 agreement ID.
 * Rejects empty, negative, hex, non-digit and overflowing values.
 */
export function parseAgreementId(raw: string): AgreementId {
  if (typeof raw !== "string") {
    throw new InvalidAgreementIdError("Agreement ID must be a string.");
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new InvalidAgreementIdError("Agreement ID is required.");
  }
  if (!/^\d+$/.test(trimmed)) {
    throw new InvalidAgreementIdError(
      "Agreement ID must contain decimal digits only.",
    );
  }
  const canonicalDigits = trimmed.replace(/^0+(?=\d)/, "");
  if (canonicalDigits.length > 20) {
    throw new InvalidAgreementIdError(
      "Agreement ID is too large for an unsigned 64-bit integer.",
    );
  }
  const value = BigInt(canonicalDigits);
  if (value > U64_MAX) {
    throw new InvalidAgreementIdError(
      "Agreement ID is too large for an unsigned 64-bit integer.",
    );
  }
  return value.toString();
}

function readEventContractId(event: unknown): string | null {
  if (!isRecord(event)) {
    return null;
  }
  const contractId = event.contractId;
  if (typeof contractId === "string") {
    return contractId;
  }
  if (isRecord(contractId) && typeof contractId.contractId === "function") {
    const value = (contractId.contractId as () => unknown).call(contractId);
    return typeof value === "string" ? value : null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Event decoding
// ---------------------------------------------------------------------------

/**
 * Decode and validate one `agreement_created` contract event.
 * Throws `AgreementDecodingError` for malformed events.
 */
export function decodeAgreementCreatedEvent(
  event: rpc.Api.EventResponse,
  expectedContractId?: ContractId,
): AgreementCreatedEvent {
  const raw: unknown = event;
  if (!isRecord(raw)) {
    throw new AgreementDecodingError("Contract event must be an object.");
  }

  const eventId =
    typeof raw.id === "string" && raw.id.trim().length > 0
      ? raw.id
      : undefined;
  const ledger = isPositiveInteger(raw.ledger) ? raw.ledger : undefined;
  const details = { eventId, ledger };

  function fail(message: string, cause?: unknown): never {
    throw new AgreementDecodingError(message, { ...details, cause });
  }

  if (!eventId) {
    fail("Contract event is missing a valid event ID.");
  }
  if (ledger === undefined) {
    fail("Contract event is missing a valid ledger sequence.");
  }
  if (raw.type !== "contract") {
    fail("Event is not a contract event.");
  }
  if (
    typeof raw.ledgerClosedAt !== "string" ||
    raw.ledgerClosedAt.trim().length === 0
  ) {
    fail("Contract event is missing a valid close time.");
  }
  if (typeof raw.txHash !== "string" || raw.txHash.trim().length === 0) {
    fail("Contract event is missing a valid transaction hash.");
  }
  if (!isNonNegativeInteger(raw.transactionIndex)) {
    fail("Contract event has an invalid transaction index.");
  }
  if (!isNonNegativeInteger(raw.operationIndex)) {
    fail("Contract event has an invalid operation index.");
  }

  const expected = expectedContractId ?? getStellarConfig().contractId;
  const actualContractId = readEventContractId(raw);
  if (!actualContractId) {
    fail("Contract event is missing a contract ID.");
  }
  if (actualContractId !== expected) {
    fail("Contract event belongs to a different contract.");
  }

  const topic = raw.topic;
  if (!Array.isArray(topic) || topic.length !== 2) {
    fail("agreement_created event must have exactly two topics.");
  }

  const toNative = (value: unknown, label: string): unknown => {
    try {
      return scValToNative(value as xdr.ScVal);
    } catch (error) {
      return fail(`Could not decode ${label}.`, error);
    }
  };

  if (readScValType(topic[0]) !== "scvSymbol") {
    fail("agreement_created event topic 0 must be a symbol ScVal.");
  }
  const topicName = toNative(topic[0], "event topic 0");
  if (topicName !== AGREEMENT_CREATED_TOPIC) {
    fail("Contract event topic is not agreement_created.");
  }

  if (readScValType(topic[1]) !== "scvU64") {
    fail("agreement_created agreement ID must be a u64 ScVal.");
  }
  const agreementIdValue = toNative(topic[1], "agreement ID topic") as bigint;
  if (agreementIdValue < BigInt(0) || agreementIdValue > U64_MAX) {
    fail("agreement_created agreement ID is outside the u64 range.");
  }
  const agreementId = agreementIdValue.toString();

  const valueMapEntries = readScValMapEntries(raw.value);
  if (valueMapEntries === null) {
    fail("agreement_created event value must be a map.");
  }

  const readFieldScVal = (field: string): xdr.ScVal => {
    for (const entry of valueMapEntries) {
      if (!isRecord(entry)) {
        fail("agreement_created event value contains a malformed map entry.");
      }
      const key = entry.key;
      if (readScValType(key) !== "scvSymbol") {
        continue;
      }
      if (toNative(key, "event value key") === field) {
        const fieldValue = entry.val;
        if (!xdr.ScVal.is(fieldValue)) {
          fail(`agreement_created ${field} is not a valid ScVal.`);
        }
        return fieldValue;
      }
    }
    return fail(`agreement_created event value is missing ${field}.`);
  };

  const decodeAddress = (field: string): StellarAddress => {
    const fieldScVal = readFieldScVal(field);
    if (readScValType(fieldScVal) !== "scvAddress") {
      return fail(`agreement_created ${field} must be an address ScVal.`);
    }
    const address = toNative(fieldScVal, `agreement_created ${field}`);
    if (
      typeof address !== "string" ||
      !StrKey.isValidEd25519PublicKey(address)
    ) {
      return fail(`agreement_created ${field} is not a valid Stellar address.`);
    }
    return address;
  };

  const client = decodeAddress("client");
  const freelancer = decodeAddress("freelancer");

  const totalAmountScVal = readFieldScVal("total_amount");
  if (readScValType(totalAmountScVal) !== "scvI128") {
    fail("agreement_created total_amount must be an i128 ScVal.");
  }
  const totalAmountValue = toNative(
    totalAmountScVal,
    "total_amount",
  ) as bigint;
  if (totalAmountValue <= I128_MIN_EXCLUSIVE || totalAmountValue > I128_MAX) {
    fail("agreement_created total_amount is outside the positive i128 range.");
  }
  const totalAmount: Amount = totalAmountValue.toString();

  return {
    eventId,
    contractId: expected,
    ledger,
    agreementId,
    client,
    freelancer,
    totalAmount,
  };
}

// ---------------------------------------------------------------------------
// Ledger-window scanning
// ---------------------------------------------------------------------------

/**
 * Scan inclusive `fromLedger` to exclusive `toLedger` in non-overlapping
 * windows of at most 10,000 ledgers. Invalid events are collected in
 * `rejectedEvents`; RPC failures throw `SorobanRpcError`.
 */
export async function discoverAgreements(
  options: DiscoverAgreementsOptions,
): Promise<AgreementDiscoveryResult> {
  const { fromLedger, toLedger, limit, server } = options;

  if (!isPositiveInteger(fromLedger)) {
    throw new RangeError("fromLedger must be a positive integer.");
  }
  if (!isPositiveInteger(toLedger)) {
    throw new RangeError("toLedger must be a positive integer.");
  }
  if (toLedger < fromLedger) {
    throw new RangeError("toLedger must be at or after fromLedger.");
  }

  const agreements: AgreementCreatedEvent[] = [];
  const rejectedEvents: RejectedAgreementEvent[] = [];
  const seenEventIds = new Set<string>();
  const seenAgreementIds = new Set<AgreementId>();

  const scanWindow = async (windowStart: number, windowEnd: number) => {
    const seenCursors = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;

    while (true) {
      pages += 1;
      if (pages > MAX_PAGES_PER_WINDOW) {
        throw new SorobanRpcError(
          `Event scan exceeded ${MAX_PAGES_PER_WINDOW} pages for ledger window ${windowStart}-${windowEnd}.`,
        );
      }

      const page =
        cursor === undefined
          ? await getContractEvents(
              {
                startLedger: windowStart,
                endLedger: windowEnd,
                ...(limit !== undefined ? { limit } : {}),
              },
              server,
            )
          : await getContractEvents(
              { cursor, ...(limit !== undefined ? { limit } : {}) },
              server,
            );

      if (page.events.length === 0) {
        break;
      }

      let crossedWindowEnd = false;

      for (const event of page.events) {
        const rawEvent: unknown = event;
        const eventLedger = isRecord(rawEvent) ? rawEvent.ledger : undefined;

        if (typeof eventLedger === "number" && eventLedger >= windowEnd) {
          crossedWindowEnd = true;
          continue;
        }
        if (typeof eventLedger === "number" && eventLedger < windowStart) {
          continue;
        }

        const rawEventId = isRecord(rawEvent) ? rawEvent.id : undefined;
        const eventId =
          typeof rawEventId === "string" && rawEventId.trim().length > 0
            ? rawEventId
            : undefined;
        if (eventId !== undefined) {
          if (seenEventIds.has(eventId)) {
            continue;
          }
          seenEventIds.add(eventId);
        }

        try {
          const decoded = decodeAgreementCreatedEvent(event);
          if (seenAgreementIds.has(decoded.agreementId)) {
            continue;
          }
          seenAgreementIds.add(decoded.agreementId);
          agreements.push(decoded);
        } catch (error) {
          if (error instanceof AgreementDecodingError) {
            rejectedEvents.push({
              eventId: error.eventId,
              ledger: error.ledger,
              error,
            });
            continue;
          }
          throw error;
        }
      }

      if (crossedWindowEnd) {
        break;
      }

      const nextCursor = page.cursor;
      if (typeof nextCursor !== "string" || nextCursor.trim().length === 0) {
        break;
      }
      if (nextCursor === cursor || seenCursors.has(nextCursor)) {
        throw new SorobanRpcError(
          "Event cursor did not advance before the ledger window completed.",
        );
      }
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }
  };

  let windowStart = fromLedger;
  while (windowStart < toLedger) {
    const windowEnd = Math.min(windowStart + LEDGER_WINDOW_SIZE, toLedger);
    await scanWindow(windowStart, windowEnd);
    windowStart = windowEnd;
  }

  return { agreements, rejectedEvents, fromLedger, toLedger };
}

// ---------------------------------------------------------------------------
// Manual agreement ID validation
// ---------------------------------------------------------------------------

function contractErrorCode(message: string): number | null {
  const match = /Error\(Contract,\s*#(\d+)\)/.exec(message);
  if (!match) {
    return null;
  }
  const code = Number(match[1]);
  return Number.isSafeInteger(code) ? code : null;
}

/**
 * Validate a raw agreement ID and check that it exists on the configured
 * contract with a read-only `get_agreement` simulation.
 * Contract NotFound (code 21) returns `{ exists: false }`.
 */
export async function validateAgreementId(
  rawId: string,
  server?: rpc.Server,
): Promise<AgreementValidationResult> {
  const id = parseAgreementId(rawId);

  try {
    await simulateContractCall(
      {
        functionName: "get_agreement",
        args: [nativeToScVal(BigInt(id), { type: "u64" })],
      },
      server,
    );
    return { exists: true, id };
  } catch (error) {
    if (error instanceof SorobanSimulationError) {
      if (contractErrorCode(error.message) === NOT_FOUND_ERROR_CODE) {
        return { exists: false, id, reason: "not_found" };
      }
    }
    throw error;
  }
}
