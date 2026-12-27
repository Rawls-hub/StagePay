export const CREATE_AGREEMENT_LOCK_NAME = "stagepay:create-agreement";
export const CREATE_AGREEMENT_LOCK_CHANNEL_NAME = "stagepay:create-agreement";

export type CreateAgreementLockHandle = {
  ownerId: string;
  release: () => void;
};

type LockNotice = {
  type: "started" | "finished";
  ownerId: string;
  at: number;
};

type WebLock = {
  name: string;
  mode: "exclusive" | "shared";
};

type WebLocksManager = {
  request: (
    name: string,
    callback: (lock: WebLock | null) => Promise<void>,
  ) => Promise<void>;
};

function getWebLocks(): WebLocksManager | null {
  if (typeof navigator === "undefined") {
    return null;
  }
  const candidate = (navigator as { locks?: unknown }).locks;
  if (
    typeof candidate !== "object" ||
    candidate === null ||
    typeof (candidate as { request?: unknown }).request !== "function"
  ) {
    return null;
  }
  return candidate as WebLocksManager;
}

export function isCreateAgreementLockSupported(): boolean {
  return getWebLocks() !== null;
}

export type RetainedCreateAgreement = {
  hash: string;
  contractId: string | null;
  networkPassphrase: string | null;
  ownerId: string;
  client?: string;
  scopeError?: string;
  errorKind?: "submission" | "rpc";
};

let activeOwnerId: string | null = null;
let activeRelease: (() => void) | null = null;
let retainedCreateAgreement: {
  info: RetainedCreateAgreement;
  handle: CreateAgreementLockHandle;
} | null = null;

function createOwnerId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `tab-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function broadcastNotice(notice: LockNotice): void {
  if (typeof BroadcastChannel === "undefined") {
    return;
  }
  try {
    const channel = new BroadcastChannel(CREATE_AGREEMENT_LOCK_CHANNEL_NAME);
    channel.postMessage(notice);
    channel.close();
  } catch {
    // Notification is best-effort; the lock itself protects creation.
  }
}

export async function acquireCreateAgreementLock(): Promise<CreateAgreementLockHandle> {
  const locks = getWebLocks();
  if (locks === null) {
    throw new Error(
      "Safe Create Agreement requires a browser that supports the Web Locks API.",
    );
  }
  if (activeOwnerId !== null) {
    throw new Error("Create Agreement is already in progress in this tab.");
  }

  const ownerId = createOwnerId();
  let releaseLock: (() => void) | null = null;

  const granted = await new Promise<WebLock | null>((resolve, reject) => {
    try {
      void locks
        .request(CREATE_AGREEMENT_LOCK_NAME, (lock) => {
          resolve(lock);
          return new Promise<void>((release) => {
            releaseLock = release;
          });
        })
        .catch(reject);
    } catch (error) {
      reject(error);
    }
  });

  if (granted === null || releaseLock === null) {
    throw new Error("Could not acquire the Create Agreement lock.");
  }

  activeOwnerId = ownerId;
  activeRelease = releaseLock;
  broadcastNotice({ type: "started", ownerId, at: Date.now() });

  const release = (): void => {
    if (activeOwnerId !== ownerId || activeRelease === null) {
      return;
    }
    const releaseFn = activeRelease;
    activeOwnerId = null;
    activeRelease = null;
    try {
      releaseFn();
    } catch {
      // The lock may already have been released by the browser.
    }
    broadcastNotice({ type: "finished", ownerId, at: Date.now() });
  };

  return { ownerId, release };
}

export function releaseCreateAgreementLock(ownerId: string): void {
  if (activeOwnerId !== ownerId || activeRelease === null) {
    return;
  }
  const releaseFn = activeRelease;
  activeOwnerId = null;
  activeRelease = null;
  try {
    releaseFn();
  } catch {
    // The lock may already have been released by the browser.
  }
  broadcastNotice({ type: "finished", ownerId, at: Date.now() });
}

export function isCreateAgreementLockedInThisTab(): boolean {
  return activeOwnerId !== null;
}

export function retainCreateAgreementLock(
  handle: CreateAgreementLockHandle,
  info: {
    hash: string;
    contractId: string | null;
    networkPassphrase: string | null;
    client?: string;
    scopeError?: string;
    errorKind?: "submission" | "rpc";
  },
): boolean {
  if (activeOwnerId !== handle.ownerId || activeRelease === null) {
    throw new Error("Cannot retain a Create Agreement lock that is not owned.");
  }
  if (retainedCreateAgreement !== null) {
    return false;
  }
  retainedCreateAgreement = {
    info: {
      hash: info.hash,
      contractId: info.contractId,
      networkPassphrase: info.networkPassphrase,
      ownerId: handle.ownerId,
      ...(info.client !== undefined ? { client: info.client } : {}),
      ...(info.scopeError !== undefined
        ? { scopeError: info.scopeError }
        : {}),
      ...(info.errorKind !== undefined
        ? { errorKind: info.errorKind }
        : {}),
    },
    handle,
  };
  return true;
}

export function getRetainedCreateAgreement(): RetainedCreateAgreement | null {
  return retainedCreateAgreement === null
    ? null
    : { ...retainedCreateAgreement.info };
}

export function releaseRetainedCreateAgreementLock(expectedHash: string): boolean {
  if (
    retainedCreateAgreement === null ||
    retainedCreateAgreement.info.hash !== expectedHash
  ) {
    return false;
  }
  const entry = retainedCreateAgreement;
  try {
    entry.handle.release();
  } catch {
    // Keep the registry entry so callers can retry after a failed release.
    return false;
  }
  retainedCreateAgreement = null;
  return true;
}

export function __resetCreateAgreementLockForTests(): void {
  activeOwnerId = null;
  activeRelease = null;
  retainedCreateAgreement = null;
}