import { describe, expect, it } from "vitest";

import {
  PENDING_CREATE_AGREEMENT_STORAGE_KEY,
  clearPendingCreateAgreement,
  loadPendingCreateAgreement,
  savePendingCreateAgreement,
  type StorageLike,
} from "./pending-create-agreement";

const CONTRACT_ID = "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB";
const PASSPHRASE = "Test SDF Network ; September 2015";
const HASH = "ab".repeat(32);
const SCOPE = { contractId: CONTRACT_ID, networkPassphrase: PASSPHRASE };

function makeStorage(initial: Record<string, string> = {}): StorageLike & {
  data: Record<string, string>;
} {
  const data = { ...initial };
  return {
    data,
    getItem(key: string) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
    },
    setItem(key: string, value: string) {
      data[key] = value;
    },
    removeItem(key: string) {
      delete data[key];
    },
  };
}

const CLIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";

function makeRecord(overrides: Record<string, unknown> = {}) {
  return {
    version: 1 as const,
    contractId: CONTRACT_ID,
    networkPassphrase: PASSPHRASE,
    hash: HASH,
    client: CLIENT,
    createdAt: "2026-12-26T12:00:00.000Z",
    ...overrides,
  };
}

describe("pending create agreement storage", () => {
  it("saves and loads a valid pending record", () => {
    const storage = makeStorage();
    const saved = savePendingCreateAgreement(makeRecord(), { storage, scope: SCOPE });
    expect(saved.ok).toBe(true);

    const loaded = loadPendingCreateAgreement({ storage, scope: SCOPE });
    expect(loaded.status).toBe("ok");
    if (loaded.status === "ok") {
      expect(loaded.record.hash).toBe(HASH);
      expect(loaded.record.contractId).toBe(CONTRACT_ID);
    }
  });

  it("stores only the hash and minimum metadata", () => {
    const storage = makeStorage();
    savePendingCreateAgreement(makeRecord(), { storage, scope: SCOPE });
    const raw = storage.data[PENDING_CREATE_AGREEMENT_STORAGE_KEY];
    const parsed = JSON.parse(raw);
    expect(Object.keys(parsed).sort()).toEqual(
      ["client", "contractId", "createdAt", "hash", "networkPassphrase", "version"].sort(),
    );
  });

  it("returns empty when nothing is stored", () => {
    const storage = makeStorage();
    expect(loadPendingCreateAgreement({ storage, scope: SCOPE }).status).toBe("empty");
  });

  it("rejects invalid JSON and invalid records safely", () => {
    const invalidJson = makeStorage({ [PENDING_CREATE_AGREEMENT_STORAGE_KEY]: "{" });
    expect(loadPendingCreateAgreement({ storage: invalidJson, scope: SCOPE }).status).toBe(
      "invalid",
    );

    const badHash = makeStorage({
      [PENDING_CREATE_AGREEMENT_STORAGE_KEY]: JSON.stringify(makeRecord({ hash: "" })),
    });
    expect(loadPendingCreateAgreement({ storage: badHash, scope: SCOPE }).status).toBe(
      "invalid",
    );

    const badVersion = makeStorage({
      [PENDING_CREATE_AGREEMENT_STORAGE_KEY]: JSON.stringify(makeRecord({ version: 2 })),
    });
    expect(loadPendingCreateAgreement({ storage: badVersion, scope: SCOPE }).status).toBe(
      "invalid",
    );

    const badTime = makeStorage({
      [PENDING_CREATE_AGREEMENT_STORAGE_KEY]: JSON.stringify(
        makeRecord({ createdAt: "not-a-time" }),
      ),
    });
    expect(loadPendingCreateAgreement({ storage: badTime, scope: SCOPE }).status).toBe(
      "invalid",
    );
  });

  it("rejects a record from a different contract or network", () => {
    const storage = makeStorage();
    savePendingCreateAgreement(makeRecord(), { storage, scope: SCOPE });

    const otherScope = {
      contractId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
      networkPassphrase: PASSPHRASE,
    };
    expect(loadPendingCreateAgreement({ storage, scope: otherScope }).status).toBe(
      "mismatched",
    );
  });

  it("clears only after a valid record is present", () => {
    const storage = makeStorage();
    savePendingCreateAgreement(makeRecord(), { storage, scope: SCOPE });

    const cleared = clearPendingCreateAgreement({ storage, scope: SCOPE });
    expect(cleared).toEqual({ ok: true, removed: true });
    expect(loadPendingCreateAgreement({ storage, scope: SCOPE }).status).toBe("empty");
  });

  it("does not clear a record from a different scope", () => {
    const storage = makeStorage();
    savePendingCreateAgreement(makeRecord(), { storage, scope: SCOPE });

    const otherScope = {
      contractId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
      networkPassphrase: PASSPHRASE,
    };
    const cleared = clearPendingCreateAgreement({ storage, scope: otherScope });
    expect(cleared.ok).toBe(false);
    expect(loadPendingCreateAgreement({ storage, scope: SCOPE }).status).toBe("ok");
  });

  it("accepts valid lowercase and uppercase 64-character hex hashes and normalizes to lowercase", () => {
    const lowercase = "ab".repeat(32);
    const uppercase = lowercase.toUpperCase();

    const lowerStorage = makeStorage();
    expect(
      savePendingCreateAgreement(makeRecord({ hash: lowercase }), {
        storage: lowerStorage,
        scope: SCOPE,
      }).ok,
    ).toBe(true);
    const loadedLower = loadPendingCreateAgreement({
      storage: lowerStorage,
      scope: SCOPE,
    });
    expect(loadedLower.status).toBe("ok");
    if (loadedLower.status === "ok") {
      expect(loadedLower.record.hash).toBe(lowercase);
    }

    const upperStorage = makeStorage();
    const savedUpper = savePendingCreateAgreement(
      makeRecord({ hash: uppercase }),
      { storage: upperStorage, scope: SCOPE },
    );
    expect(savedUpper.ok).toBe(true);
    if (savedUpper.ok) {
      expect(savedUpper.record.hash).toBe(lowercase);
    }
    expect(upperStorage.data[PENDING_CREATE_AGREEMENT_STORAGE_KEY]).toContain(
      `"hash":"${lowercase}"`,
    );
    const loadedUpper = loadPendingCreateAgreement({
      storage: upperStorage,
      scope: SCOPE,
    });
    expect(loadedUpper.status).toBe("ok");
    if (loadedUpper.status === "ok") {
      expect(loadedUpper.record.hash).toBe(lowercase);
    }

    const storedUppercase = makeStorage({
      [PENDING_CREATE_AGREEMENT_STORAGE_KEY]: JSON.stringify(
        makeRecord({ hash: uppercase }),
      ),
    });
    const loadedStoredUpper = loadPendingCreateAgreement({
      storage: storedUppercase,
      scope: SCOPE,
    });
    expect(loadedStoredUpper.status).toBe("ok");
    if (loadedStoredUpper.status === "ok") {
      expect(loadedStoredUpper.record.hash).toBe(lowercase);
    }
  });

  it("rejects malformed, whitespace-containing, short and oversized hashes", () => {
    const invalidHashes: unknown[] = [
      "",
      "   ",
      "ab".repeat(31),
      ` ${HASH}`,
      `${HASH} `,
      `${HASH}\n`,
      "ab".repeat(33),
      "0x" + "ab".repeat(31),
      "zz".repeat(32),
      "ab".repeat(31) + "g0",
      "ab cd".repeat(12) + "abcd",
      null,
      123,
    ];

    for (const hash of invalidHashes) {
      const storage = makeStorage();
      const saved = savePendingCreateAgreement(makeRecord({ hash }), {
        storage,
        scope: SCOPE,
      });
      expect(saved.ok).toBe(false);
      if (!saved.ok) {
        expect(saved.reason).toBe("invalid_record");
      }
      expect(
        loadPendingCreateAgreement({ storage, scope: SCOPE }).status,
      ).toBe("empty");

      const loadStorage = makeStorage({
        [PENDING_CREATE_AGREEMENT_STORAGE_KEY]: JSON.stringify(
          makeRecord({ hash }),
        ),
      });
      expect(
        loadPendingCreateAgreement({ storage: loadStorage, scope: SCOPE }).status,
      ).toBe("invalid");
    }
  });

  it("rejects saving a record with an invalid client", () => {
    const invalidClients = ["", "   ", "GNOTAVALIDADDRESS", CLIENT.slice(0, 55)];
    for (const client of invalidClients) {
      const storage = makeStorage();
      const saved = savePendingCreateAgreement(makeRecord({ client }), {
        storage,
        scope: SCOPE,
      });
      expect(saved.ok).toBe(false);
      if (!saved.ok) {
        expect(saved.reason).toBe("invalid_record");
      }
      expect(loadPendingCreateAgreement({ storage, scope: SCOPE }).status).toBe(
        "empty",
      );
    }
  });

  it("rejects loading a record with an invalid client and preserves storage", () => {
    const invalidClients = ["", "   ", "GNOTAVALIDADDRESS", CLIENT.slice(0, 55)];
    for (const client of invalidClients) {
      const raw = JSON.stringify(makeRecord({ client }));
      const storage = makeStorage({
        [PENDING_CREATE_AGREEMENT_STORAGE_KEY]: raw,
      });
      const rawBefore = storage.data[PENDING_CREATE_AGREEMENT_STORAGE_KEY];

      const loaded = loadPendingCreateAgreement({ storage, scope: SCOPE });
      expect(loaded.status).toBe("invalid");
      expect(storage.data[PENDING_CREATE_AGREEMENT_STORAGE_KEY]).toBe(rawBefore);
    }
  });

  it("accepts a valid client as an owned record", () => {
    const storage = makeStorage();
    const saved = savePendingCreateAgreement(makeRecord(), { storage, scope: SCOPE });
    expect(saved.ok).toBe(true);
    const loaded = loadPendingCreateAgreement({ storage, scope: SCOPE });
    expect(loaded.status).toBe("ok");
    if (loaded.status === "ok") {
      expect(loaded.record.client).toBe(CLIENT);
    }
  });

  it("loads a legacy record without client and preserves its hash and storage", () => {
    const raw = JSON.stringify({
      version: 1,
      contractId: CONTRACT_ID,
      networkPassphrase: PASSPHRASE,
      hash: HASH,
      createdAt: "2026-12-26T12:00:00.000Z",
    });
    const storage = makeStorage({
      [PENDING_CREATE_AGREEMENT_STORAGE_KEY]: raw,
    });
    const rawBefore = storage.data[PENDING_CREATE_AGREEMENT_STORAGE_KEY];

    const loaded = loadPendingCreateAgreement({ storage, scope: SCOPE });
    expect(loaded.status).toBe("ok");
    if (loaded.status === "ok") {
      expect(loaded.record.hash).toBe(HASH);
      expect(loaded.record.client).toBeUndefined();
    }
    expect(storage.data[PENDING_CREATE_AGREEMENT_STORAGE_KEY]).toBe(rawBefore);
  });

  it("does not assign an owner to a legacy record", () => {
    const storage = makeStorage({
      [PENDING_CREATE_AGREEMENT_STORAGE_KEY]: JSON.stringify({
        version: 1,
        contractId: CONTRACT_ID,
        networkPassphrase: PASSPHRASE,
        hash: HASH,
        createdAt: "2026-12-26T12:00:00.000Z",
      }),
    });
    const rawBefore = storage.data[PENDING_CREATE_AGREEMENT_STORAGE_KEY];

    const loaded = loadPendingCreateAgreement({ storage, scope: SCOPE });
    expect(loaded.status).toBe("ok");
    if (loaded.status === "ok") {
      expect(loaded.record.client).toBeUndefined();
    }
    expect(storage.data[PENDING_CREATE_AGREEMENT_STORAGE_KEY]).toBe(rawBefore);

    const saved = savePendingCreateAgreement(
      {
        version: 1,
        contractId: CONTRACT_ID,
        networkPassphrase: PASSPHRASE,
        hash: HASH,
        createdAt: "2026-12-26T12:00:00.000Z",
      } as never,
      { storage, scope: SCOPE },
    );
    expect(saved.ok).toBe(false);
  });
});

describe("pending create agreement exact-hash clearing", () => {
  it("clears the record when expectedHash matches", () => {
    const storage = makeStorage();
    savePendingCreateAgreement(makeRecord(), { storage, scope: SCOPE });

    const cleared = clearPendingCreateAgreement({
      storage,
      scope: SCOPE,
      expectedHash: HASH.toUpperCase(),
    });
    expect(cleared).toEqual({ ok: true, removed: true });
    expect(loadPendingCreateAgreement({ storage, scope: SCOPE }).status).toBe("empty");
  });

  it("leaves the record untouched when expectedHash differs", () => {
    const storage = makeStorage();
    savePendingCreateAgreement(makeRecord(), { storage, scope: SCOPE });

    const otherHash = "cd".repeat(32);
    const cleared = clearPendingCreateAgreement({
      storage,
      scope: SCOPE,
      expectedHash: otherHash,
    });
    expect(cleared.ok).toBe(false);
    if (!cleared.ok) {
      expect(cleared.reason).toBe("hash_mismatch");
    }
    expect(loadPendingCreateAgreement({ storage, scope: SCOPE }).status).toBe("ok");
  });

  it("handles a missing record safely", () => {
    const storage = makeStorage();
    const cleared = clearPendingCreateAgreement({
      storage,
      scope: SCOPE,
      expectedHash: HASH,
    });
    expect(cleared).toEqual({ ok: true, removed: false });
  });

  it("rejects an invalid expectedHash safely", () => {
    const storage = makeStorage();
    savePendingCreateAgreement(makeRecord(), { storage, scope: SCOPE });

    const cleared = clearPendingCreateAgreement({
      storage,
      scope: SCOPE,
      expectedHash: "not-a-hash",
    });
    expect(cleared.ok).toBe(false);
    if (!cleared.ok) {
      expect(cleared.reason).toBe("invalid_hash");
    }
    expect(loadPendingCreateAgreement({ storage, scope: SCOPE }).status).toBe("ok");
  });

  it("reports storage removal failure and keeps the record", () => {
    const storage = makeStorage();
    savePendingCreateAgreement(makeRecord(), { storage, scope: SCOPE });

    const failingStorage: StorageLike = {
      getItem(key: string) {
        return storage.getItem(key);
      },
      setItem(key: string, value: string) {
        storage.setItem(key, value);
      },
      removeItem() {
        throw new Error("remove failed");
      },
    };

    const cleared = clearPendingCreateAgreement({
      storage: failingStorage,
      scope: SCOPE,
      expectedHash: HASH,
    });
    expect(cleared.ok).toBe(false);
    if (!cleared.ok) {
      expect(cleared.reason).toBe("remove_failed");
    }
    expect(storage.data[PENDING_CREATE_AGREEMENT_STORAGE_KEY]).toBeDefined();
  });

  it("retains previous behaviour without expectedHash", () => {
    const storage = makeStorage();
    savePendingCreateAgreement(makeRecord(), { storage, scope: SCOPE });

    const cleared = clearPendingCreateAgreement({ storage, scope: SCOPE });
    expect(cleared).toEqual({ ok: true, removed: true });
    expect(loadPendingCreateAgreement({ storage, scope: SCOPE }).status).toBe("empty");
  });

  it("does not delete a corrupt record when an exact hash is required", () => {
    const storage = makeStorage({
      [PENDING_CREATE_AGREEMENT_STORAGE_KEY]: "{not json",
    });
    const cleared = clearPendingCreateAgreement({
      storage,
      scope: SCOPE,
      expectedHash: HASH,
    });
    expect(cleared.ok).toBe(false);
    expect(storage.data[PENDING_CREATE_AGREEMENT_STORAGE_KEY]).toBe("{not json");
  });
});
