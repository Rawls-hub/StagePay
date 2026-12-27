import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetCreateAgreementLockForTests,
  acquireCreateAgreementLock,
  getRetainedCreateAgreement,
  isCreateAgreementLockSupported,
  releaseCreateAgreementLock,
  releaseRetainedCreateAgreementLock,
  retainCreateAgreementLock,
} from "./create-agreement-lock";

type LockState = { held: boolean; release: (() => void) | null };

function makeWebLocks() {
  const state: LockState = { held: false, release: null };

  const request = vi.fn(async (_name: string, callback: (lock: { name: string; mode: "exclusive" | "shared" } | null) => Promise<void>) => {
    const acquire = async (): Promise<void> => {
      if (state.held) {
        await new Promise<void>((resolve) => {
          const timer = setInterval(() => {
            if (!state.held) {
              clearInterval(timer);
              resolve();
            }
          }, 0);
        });
      }
      state.held = true;
      const lock = { name: _name, mode: "exclusive" as const };
      const callbackPromise = callback(lock);
      callbackPromise.finally(() => {
        state.held = false;
        state.release = null;
      });
      await callbackPromise;
    };
    return acquire();
  });

  return { request, state };
}

describe("create-agreement-lock", () => {
  beforeEach(() => {
    __resetCreateAgreementLockForTests();
  });

  afterEach(() => {
    __resetCreateAgreementLockForTests();
    vi.unstubAllGlobals();
  });

  it("reports support when navigator.locks exists", () => {
    const locks = makeWebLocks();
    Object.defineProperty(navigator, "locks", {
      value: locks,
      configurable: true,
    });
    expect(isCreateAgreementLockSupported()).toBe(true);
  });

  it("acquires and releases the lock", async () => {
    const locks = makeWebLocks();
    Object.defineProperty(navigator, "locks", {
      value: locks,
      configurable: true,
    });

    const handle = await acquireCreateAgreementLock();
    expect(typeof handle.ownerId).toBe("string");
    expect(locks.state.held).toBe(true);

    handle.release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(locks.state.held).toBe(false);
  });

  it("prevents duplicate acquisition in the same tab", async () => {
    const locks = makeWebLocks();
    Object.defineProperty(navigator, "locks", {
      value: locks,
      configurable: true,
    });

    const handle = await acquireCreateAgreementLock();
    await expect(acquireCreateAgreementLock()).rejects.toThrow(
      "already in progress in this tab",
    );
    handle.release();
  });

  it("does not release for a different owner", async () => {
    const locks = makeWebLocks();
    Object.defineProperty(navigator, "locks", {
      value: locks,
      configurable: true,
    });

    const handle = await acquireCreateAgreementLock();
    releaseCreateAgreementLock("different-owner");
    expect(locks.state.held).toBe(true);
    handle.release();
  });

  it("fails closed when Web Locks is unavailable", async () => {
    Object.defineProperty(navigator, "locks", {
      value: undefined,
      configurable: true,
    });
    expect(isCreateAgreementLockSupported()).toBe(false);
    await expect(acquireCreateAgreementLock()).rejects.toThrow(
      "requires a browser that supports the Web Locks API",
    );
  });

  it("releases the lock after an exception in the protected operation", async () => {
    const locks = makeWebLocks();
    Object.defineProperty(navigator, "locks", {
      value: locks,
      configurable: true,
    });

    const handle = await acquireCreateAgreementLock();
    const release = handle.release;
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(locks.state.held).toBe(false);
  });

  it("registers an unresolved transaction with its exact metadata and handle", async () => {
    const locks = makeWebLocks();
    Object.defineProperty(navigator, "locks", {
      value: locks,
      configurable: true,
    });
    const handle = await acquireCreateAgreementLock();
    const scope = {
      hash: "exact-hash",
      contractId: "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB",
      networkPassphrase: "Test SDF Network ; September 2015",
    };

    retainCreateAgreementLock(handle, scope);

    expect(getRetainedCreateAgreement()).toEqual({
      ...scope,
      ownerId: handle.ownerId,
    });
    expect(locks.state.held).toBe(true);
    expect(releaseRetainedCreateAgreementLock("exact-hash")).toBe(true);
    expect(getRetainedCreateAgreement()).toBeNull();
  });

  it("does not clear the registry for a different hash", async () => {
    const locks = makeWebLocks();
    Object.defineProperty(navigator, "locks", {
      value: locks,
      configurable: true,
    });
    const handle = await acquireCreateAgreementLock();
    retainCreateAgreementLock(handle, {
      hash: "exact-hash",
      contractId: "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB",
      networkPassphrase: "Test SDF Network ; September 2015",
    });

    expect(releaseRetainedCreateAgreementLock("different-hash")).toBe(false);
    expect(getRetainedCreateAgreement()?.hash).toBe("exact-hash");
    expect(locks.state.held).toBe(true);
    handle.release();
  });

  it("does not release the retained lock for a different owner", async () => {
    const locks = makeWebLocks();
    Object.defineProperty(navigator, "locks", {
      value: locks,
      configurable: true,
    });
    const handle = await acquireCreateAgreementLock();
    retainCreateAgreementLock(handle, {
      hash: "exact-hash",
      contractId: "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB",
      networkPassphrase: "Test SDF Network ; September 2015",
    });

    releaseCreateAgreementLock("different-owner");

    expect(getRetainedCreateAgreement()?.hash).toBe("exact-hash");
    expect(locks.state.held).toBe(true);
    handle.release();
  });

  it("releases the retained lock and clears the registry exactly once", async () => {
    const locks = makeWebLocks();
    Object.defineProperty(navigator, "locks", {
      value: locks,
      configurable: true,
    });
    const handle = await acquireCreateAgreementLock();
    const releaseSpy = vi.fn();
    const originalRelease = handle.release;
    handle.release = () => {
      releaseSpy();
      originalRelease();
    };
    retainCreateAgreementLock(handle, {
      hash: "exact-hash",
      contractId: "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB",
      networkPassphrase: "Test SDF Network ; September 2015",
    });

    expect(releaseRetainedCreateAgreementLock("exact-hash")).toBe(true);
    expect(releaseRetainedCreateAgreementLock("exact-hash")).toBe(false);

    expect(releaseSpy).toHaveBeenCalledTimes(1);
    expect(getRetainedCreateAgreement()).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(locks.state.held).toBe(false);
  });

  it("does not overwrite an unresolved retained transaction", async () => {
    const locks = makeWebLocks();
    Object.defineProperty(navigator, "locks", {
      value: locks,
      configurable: true,
    });
    const handle = await acquireCreateAgreementLock();
    const releaseSpy = vi.fn();
    const originalRelease = handle.release;
    handle.release = () => {
      releaseSpy();
      originalRelease();
    };
    const original = {
      hash: "first-hash",
      contractId: "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB",
      networkPassphrase: "Test SDF Network ; September 2015",
    };
    expect(retainCreateAgreementLock(handle, original)).toBe(true);
    const retainedBefore = getRetainedCreateAgreement();

    expect(
      retainCreateAgreementLock(handle, {
        hash: "second-hash",
        contractId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
        networkPassphrase: "Other Network",
      }),
    ).toBe(false);

    expect(getRetainedCreateAgreement()).toEqual(retainedBefore);
    expect(getRetainedCreateAgreement()).toEqual({
      ...original,
      ownerId: handle.ownerId,
    });
    expect(releaseSpy).not.toHaveBeenCalled();
    expect(locks.state.held).toBe(true);

    expect(releaseRetainedCreateAgreementLock("first-hash")).toBe(true);
    expect(getRetainedCreateAgreement()).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(locks.state.held).toBe(false);

    const nextHandle = await acquireCreateAgreementLock();
    expect(
      retainCreateAgreementLock(nextHandle, {
        hash: "second-hash",
        contractId: original.contractId,
        networkPassphrase: original.networkPassphrase,
      }),
    ).toBe(true);
    expect(getRetainedCreateAgreement()?.hash).toBe("second-hash");
    releaseRetainedCreateAgreementLock("second-hash");
  });
});