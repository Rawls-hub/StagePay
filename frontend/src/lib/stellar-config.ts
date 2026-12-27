import { StrKey } from "@stellar/stellar-sdk";

import type { ContractId } from "@/types/agreement";

/** The only network passphrase StagePay supports. */
export const EXPECTED_TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

export type StellarConfig = Readonly<{
  contractId: ContractId;
  rpcUrl: string;
  networkPassphrase: string;
  xlmSacId: ContractId;
}>;

export class StellarConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StellarConfigError";
  }
}

function readRequiredEnv(name: string, value: string | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed) {
    throw new StellarConfigError(`${name} is not set.`);
  }
  return trimmed;
}

function validateContractId(name: string, value: string): ContractId {
  if (!StrKey.isValidContract(value)) {
    throw new StellarConfigError(`${name} is not a valid Stellar contract ID.`);
  }
  return value;
}

function validateRpcUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new StellarConfigError(
      "NEXT_PUBLIC_STELLAR_RPC_URL is not a valid URL.",
    );
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new StellarConfigError(
      "NEXT_PUBLIC_STELLAR_RPC_URL must use https or http.",
    );
  }
  if (url.username || url.password) {
    throw new StellarConfigError(
      "NEXT_PUBLIC_STELLAR_RPC_URL must not contain credentials.",
    );
  }
  return url.toString().replace(/\/$/, "");
}

/**
 * Read and validate the public Stellar configuration.
 * The values are public build-time environment variables, not secrets.
 */
export function getStellarConfig(): StellarConfig {
  const contractId = validateContractId(
    "NEXT_PUBLIC_STAGEPAY_CONTRACT_ID",
    readRequiredEnv(
      "NEXT_PUBLIC_STAGEPAY_CONTRACT_ID",
      process.env.NEXT_PUBLIC_STAGEPAY_CONTRACT_ID,
    ),
  );
  const rpcUrl = validateRpcUrl(
    readRequiredEnv(
      "NEXT_PUBLIC_STELLAR_RPC_URL",
      process.env.NEXT_PUBLIC_STELLAR_RPC_URL,
    ),
  );
  const networkPassphrase = readRequiredEnv(
    "NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE",
    process.env.NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE,
  );
  const xlmSacId = validateContractId(
    "NEXT_PUBLIC_XLM_SAC_ID",
    readRequiredEnv(
      "NEXT_PUBLIC_XLM_SAC_ID",
      process.env.NEXT_PUBLIC_XLM_SAC_ID,
    ),
  );

  if (networkPassphrase !== EXPECTED_TESTNET_PASSPHRASE) {
    throw new StellarConfigError(
      "NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE must be the Stellar Testnet passphrase.",
    );
  }
  if (contractId === xlmSacId) {
    throw new StellarConfigError(
      "NEXT_PUBLIC_STAGEPAY_CONTRACT_ID must differ from NEXT_PUBLIC_XLM_SAC_ID.",
    );
  }

  return Object.freeze({
    contractId,
    rpcUrl,
    networkPassphrase,
    xlmSacId,
  });
}
