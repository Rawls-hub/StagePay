import {
  isConnected,
  getAddress,
  getNetwork,
  isAllowed,
  requestAccess,
  disconnect as freighterDisconnect,
  WatchWalletChanges,
} from "@stellar/varial-sdk";

export type FreighterWallet = {
  address: string;
  network: string;
  networkPassphrase: string;
};

function getFreighterError(error: { message?: string } | undefined, fallback: string) {
  return error?.message?.trim() || fallback;
}

// Freighter injects its API asynchronously in some browsers, especially
// Firefox. A single immediate check can therefore report "not installed"
// before the extension has finished injecting. Retry for a bounded time so a
// delayed API does not look like a missing extension.
const FREIGHTER_DETECTION_TIMEOUT_MS = 1000;
const FREIGHTER_DETECTION_RETRY_DELAY_MS = 200;

export async function isFreighterInstalled(): Promise<boolean> {
  const checkOnce = async (): Promise<boolean> => {
    const result = await isConnected();
    if (result.error) {
      throw new Error(getFreighterError(result.error, "Could not detect Freighter."));
    }
    return result.isConnected;
  };

  if (await checkOnce()) {
    return true;
  }

  const deadline = Date.now() + FREIGHTER_DETECTION_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) =>
      setTimeout(resolve, FREIGHTER_DETECTION_RETRY_DELAY_MS),
    );
    if (await checkOnce()) {
      return true;
    }
  }

  return false;
}

export async function readFreighterWallet(): Promise<FreighterWallet | null> {
  const installed = await isFreighterInstalled();
  if (!installed) {
    return null;
  }

  const addressResult = await getAddress();
  if (addressResult.error) {
    throw new Error(getFreighterError(addressResult.error, "Could not read the wallet address."));
  }
  if (!addressResult.address) {
    return null;
  }

  const networkResult = await getNetwork();
  if (networkResult.error) {
    throw new Error(getFreighterError(networkResult.error, "Could not read the wallet network."));
  }

  return {
    address: addressResult.address,
    network: networkResult.network,
    networkPassphrase: networkResult.networkPassphrase,
  };
}

export async function connectFreighterWallet(): Promise<FreighterWallet> {
  const installed = await isFreighterInstalled();
  if (!installed) {
    throw new Error("Freighter is not installed. Install the Freighter browser extension, then try again.");
  }

  const accessResult = await requestAccess();
  if (accessResult.error) {
    throw new Error(getFreighterError(accessResult.error, "Wallet connection was rejected."));
  }
  if (!accessResult.address) {
    throw new Error("Freighter did not return a public key.");
  }

  const networkResult = await getNetwork();
  if (networkResult.error) {
    throw new Error(getFreighterError(networkResult.error, "Could not read the wallet network."));
  }

  return {
    address: accessResult.address,
    network: networkResult.network,
    networkPassphrase: networkResult.networkPassphrase,
  };
}

// Freighter versions before 5.50.0 do not handle the disconnect message. The SDK
// waits for a response and then returns this internal timeout error.
const FREIGHTER_DISCONNECT_UNSUPPORTED_ERROR =
  "The wallet encountered an internal error. Please try again or contact the wallet if the problem persists.";

const FREIGHTER_DISCONNECT_UNSUPPORTED_MESSAGE =
  "StagePay could not disconnect your wallet. Your Freighter version may not support disconnect from an app. Your wallet is still connected in StagePay. To disconnect manually, open Freighter, open Settings, open Connected Apps, find StagePay (localhost:3000), and select Remove. Then reload this page.";

export async function disconnectFreighterWallet(): Promise<void> {
  const result = await freighterDisconnect();
  if (result.error) {
    if (result.error.message?.trim() === FREIGHTER_DISCONNECT_UNSUPPORTED_ERROR) {
      throw new Error(FREIGHTER_DISCONNECT_UNSUPPORTED_MESSAGE);
    }
    throw new Error(getFreighterError(result.error, "Could not disconnect the wallet."));
  }
}

export function isSameFreighterWallet(
  stored: { address: string; networkPassphrase: string },
  active: FreighterWallet,
): boolean {
  return (
    stored.address === active.address &&
    stored.networkPassphrase === active.networkPassphrase
  );
}

export async function isFreighterAllowed(): Promise<boolean> {
  const result = await isAllowed();
  if (result.error) {
    throw new Error(getFreighterError(result.error, "Could not check wallet authorisation."));
  }
  return result.isAllowed;
}

export function createWalletWatcher(
  onChange: (wallet: FreighterWallet | null, error: string | null) => void,
) {
  const watcher = new WatchWalletChanges();

  const watchResult = watcher.watch((params) => {
    if (params.error) {
      onChange(null, getFreighterError(params.error, "Could not read wallet changes."));
      return;
    }

    if (!params.address) {
      onChange(null, null);
      return;
    }

    onChange(
      {
        address: params.address,
        network: params.network,
        networkPassphrase: params.networkPassphrase,
      },
      null,
    );
  });

  if (watchResult.error) {
    onChange(null, getFreighterError(watchResult.error, "Could not watch wallet changes."));
  }

  return () => watcher.stop();
}