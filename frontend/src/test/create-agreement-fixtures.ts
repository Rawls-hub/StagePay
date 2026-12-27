import {
  Account,
  Address,
  BASE_FEE,
  Transaction,
  TransactionBuilder,
  decodeAddressToMuxedAccount,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";

import type { CreateAgreementInput } from "@/services/create-agreement";
import { encodeCreateAgreementArgs } from "@/services/create-agreement";

export const FIXTURE_CONTRACT_ID =
  "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB";
export const FIXTURE_XLM_SAC_ID =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
export const FIXTURE_RPC_URL = "https://soroban-testnet.stellar.org";
export const FIXTURE_PASSPHRASE = "Test SDF Network ; September 2015";
export const FIXTURE_CLIENT =
  "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
export const FIXTURE_FREELANCER =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
export const FIXTURE_RESOLVER =
  "GBHEMXPCKI4WUIQXSZY7IVSGHKHZOVLX6DMOB2HCAESJA57RPJMT77SO";
export const FIXTURE_AGREEMENT_ID = "7";

export const FIXTURE_INPUT: CreateAgreementInput = {
  client: FIXTURE_CLIENT,
  freelancer: FIXTURE_FREELANCER,
  resolver: FIXTURE_RESOLVER,
  totalAmount: "1000",
  milestones: [
    {
      amount: "1000",
      deliverableHash: "ab".repeat(32),
      deadline: "1766000000",
    },
  ],
};

export function hashTransactionHex(transaction: { hash(): Uint8Array }): string {
  return Array.from(transaction.hash(), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export type BuildCreateAgreementOptions = {
  input?: CreateAgreementInput;
  source?: string;
  operationSource?: string;
  contractId?: string;
  functionName?: string;
  args?: xdr.ScVal[];
  operations?: xdr.Operation[];
};

export function buildCreateAgreementOperation(
  options: BuildCreateAgreementOptions = {},
): xdr.Operation {
  const args =
    options.args ??
    encodeCreateAgreementArgs(options.input ?? FIXTURE_INPUT);
  const hostFunction = xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: new Address(
        options.contractId ?? FIXTURE_CONTRACT_ID,
      ).toScAddress(),
      functionName: options.functionName ?? "create_agreement",
      args,
    }),
  );
  const body = xdr.OperationBody.invokeHostFunction(
    new xdr.InvokeHostFunctionOp({ hostFunction, auth: [] }),
  );
  return new xdr.Operation({
    sourceAccount:
      options.operationSource !== undefined
        ? decodeAddressToMuxedAccount(options.operationSource)
        : null,
    body,
  });
}

export function buildCreateAgreementTransaction(
  options: BuildCreateAgreementOptions = {},
): Transaction {
  const source = options.source ?? FIXTURE_CLIENT;
  const builder = new TransactionBuilder(new Account(source, "1"), {
    fee: BASE_FEE,
    networkPassphrase: FIXTURE_PASSPHRASE,
  });
  if (options.operations) {
    for (const operation of options.operations) {
      builder.addOperation(operation);
    }
  } else {
    builder.addOperation(buildCreateAgreementOperation(options));
  }
  return builder.setTimeout(120).build();
}

export const FIXTURE_TRANSACTION = buildCreateAgreementTransaction();
export const FIXTURE_TRANSACTION_HASH =
  hashTransactionHex(FIXTURE_TRANSACTION);

export function buildTransactionResult(
  status: "SUCCESS" | "FAILED",
): xdr.TransactionResult {
  let result: xdr.TransactionResultResult;
  if (status === "SUCCESS") {
    const operationResult = xdr.OperationResult.opInner(
      xdr.OperationResultTr.invokeHostFunction(
        xdr.InvokeHostFunctionResult.invokeHostFunctionSuccess(
          new xdr.Hash(new Uint8Array(32)),
        ),
      ),
    );
    result = xdr.TransactionResultResult.txSuccess([operationResult]);
  } else {
    result = xdr.TransactionResultResult.txFailed([]);
  }
  const raw = new xdr.TransactionResult({
    feeCharged: BigInt(100),
    result,
    ext: xdr.TransactionResultExt.v0(),
  });
  return xdr.TransactionResult.fromXdr(raw.toXdr("base64"), "base64");
}

export type GetTransactionFixtureOptions = {
  status?: "SUCCESS" | "FAILED" | "NOT_FOUND";
  ledger?: number;
  agreementId?: string;
  returnValue?: xdr.ScVal | null;
  envelopeXdr?: unknown;
  resultXdr?: unknown;
  feeBump?: boolean;
  transactionHash?: string;
};

export function buildGetTransactionResponse(
  transaction: Transaction,
  options: GetTransactionFixtureOptions = {},
): Record<string, unknown> {
  const status = options.status ?? "SUCCESS";
  const hash = options.transactionHash ?? hashTransactionHex(transaction);
  if (status === "NOT_FOUND") {
    return {
      status,
      txHash: hash,
      latestLedger: 901,
      latestLedgerCloseTime: 2,
      oldestLedger: 1,
      oldestLedgerCloseTime: 1,
    };
  }

  const hasEnvelope = Object.prototype.hasOwnProperty.call(
    options,
    "envelopeXdr",
  );
  const envelopeXdr = hasEnvelope
    ? options.envelopeXdr
    : xdr.TransactionEnvelope.fromXdr(transaction.toXdr(), "base64");
  const hasResult = Object.prototype.hasOwnProperty.call(options, "resultXdr");
  const resultXdr = hasResult
    ? options.resultXdr
    : buildTransactionResult(status);
  const hasReturnValue = Object.prototype.hasOwnProperty.call(
    options,
    "returnValue",
  );
  const returnValue = hasReturnValue
    ? options.returnValue
    : nativeToScVal(BigInt(options.agreementId ?? FIXTURE_AGREEMENT_ID), {
        type: "u64",
      });

  return {
    status,
    txHash: hash,
    ledger: options.ledger ?? 900,
    createdAt: 1,
    applicationOrder: 1,
    feeBump: options.feeBump ?? false,
    latestLedger: 901,
    latestLedgerCloseTime: 2,
    oldestLedger: 1,
    oldestLedgerCloseTime: 1,
    envelopeXdr,
    resultXdr,
    ...(returnValue !== null && returnValue !== undefined
      ? { returnValue }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// Agreement and milestone ScVal fixtures
// ---------------------------------------------------------------------------

export function fixtureU64(value: string): xdr.ScVal {
  return nativeToScVal(BigInt(value), { type: "u64" });
}

export function fixtureI128(value: string): xdr.ScVal {
  return nativeToScVal(BigInt(value), { type: "i128" });
}

export function fixtureU32(value: number): xdr.ScVal {
  return nativeToScVal(value, { type: "u32" });
}

export function fixtureAddress(value: string): xdr.ScVal {
  return new Address(value).toScVal();
}

export function fixtureSymbol(value: string): xdr.ScVal {
  return xdr.ScVal.scvSymbol(value);
}

export function fixtureUnionVariant(value: string): xdr.ScVal {
  return xdr.ScVal.scvVec([fixtureSymbol(value)]);
}

export function fixtureBytes32(hex: string): xdr.ScVal {
  const bytes = new Uint8Array(32);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return xdr.ScVal.scvBytes(bytes);
}

export function fixtureStruct(
  entries: Record<string, xdr.ScVal | undefined>,
): xdr.ScVal {
  const mapEntries = Object.entries(entries)
    .filter((entry): entry is [string, xdr.ScVal] => entry[1] !== undefined)
    .map(
      ([key, val]) =>
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol(key),
          val,
        }),
    );
  return xdr.ScVal.scvMap(mapEntries);
}

export function buildAgreementScVal(
  input: CreateAgreementInput = FIXTURE_INPUT,
  id: string = FIXTURE_AGREEMENT_ID,
  overrides: Record<string, xdr.ScVal | undefined> = {},
): xdr.ScVal {
  return fixtureStruct({
    id: fixtureU64(id),
    client: fixtureAddress(input.client),
    freelancer: fixtureAddress(input.freelancer),
    resolver: fixtureAddress(input.resolver),
    total_amount: fixtureI128(input.totalAmount),
    total_deposited: fixtureI128("0"),
    released_total: fixtureI128("0"),
    refunded_total: fixtureI128("0"),
    terminal_amount_total: fixtureI128("0"),
    status: fixtureUnionVariant("Created"),
    milestone_count: fixtureU32(input.milestones.length),
    terminal_count: fixtureU32(0),
    open_disputes: fixtureU32(0),
    scope_count: fixtureU32(0),
    pending_scope_id: xdr.ScVal.scvVoid(),
    cancel_requester: xdr.ScVal.scvVoid(),
    created_at: fixtureU64("1700000000"),
    accepted_at: fixtureU64("0"),
    ...overrides,
  });
}

export function buildMilestonesScVal(
  input: CreateAgreementInput = FIXTURE_INPUT,
): xdr.ScVal {
  return xdr.ScVal.scvVec(
    input.milestones.map((milestone) =>
      fixtureStruct({
        amount: fixtureI128(milestone.amount),
        deliverable_hash: fixtureBytes32(milestone.deliverableHash),
        deadline: fixtureU64(milestone.deadline),
        status: fixtureUnionVariant("Pending"),
        submission_hash: xdr.ScVal.scvVoid(),
        submitted_at: fixtureU64("0"),
        revision_count: fixtureU32(0),
        feedback_hash: xdr.ScVal.scvVoid(),
        revision_requested_at: fixtureU64("0"),
      }),
    ),
  );
}

export function buildSimulationResponse(retval: xdr.ScVal): Record<string, unknown> {
  return {
    id: "sim-1",
    latestLedger: 900,
    events: [],
    result: { auth: [], retval },
  };
}

export function buildSimulationNotFoundResponse(): Record<string, unknown> {
  return {
    id: "sim-not-found",
    latestLedger: 900,
    events: [],
    error: "HostError: Error(Contract, #21)",
  };
}

export function buildCreateAgreementSimulationResponse(
  transaction: Transaction,
  input: CreateAgreementInput = FIXTURE_INPUT,
  agreementId: string = FIXTURE_AGREEMENT_ID,
): Record<string, unknown> {
  const operation = transaction.operations[0] as
    | {
        func?: {
          invokeContract?: { functionName?: unknown };
        };
      }
    | undefined;
  const functionName = String(
    operation?.func?.invokeContract?.functionName ?? "",
  );
  if (functionName === "get_agreement") {
    return buildSimulationResponse(buildAgreementScVal(input, agreementId));
  }
  if (functionName === "get_milestones") {
    return buildSimulationResponse(buildMilestonesScVal(input));
  }
  return buildSimulationNotFoundResponse();
}
