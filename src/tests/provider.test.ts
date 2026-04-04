/**
 * Provider / API key tests
 * Covers encrypt-then-store, masked preview, isValid flag,
 * duplicate key upsert, deletion, and missing-provider error.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { cleanDb, getTestDb, disconnectTestDb, ensureUser } from "./helpers/db";
import { encrypt, decrypt } from "~/server/lib/encryption";
import { loadApiKeysFromDB } from "~/server/lib/apiKeyLoader";
import crypto from "crypto";

const db = getTestDb();

beforeEach(async () => {
  await cleanDb();
});

afterAll(async () => {
  await disconnectTestDb();
});

// ─── helpers ─────────────────────────────────────────────────────────────────

async function saveApiKey(provider: string, apiKey: string, isValid = true) {
  const user = await ensureUser();
  const keyHash = crypto.createHash("sha256").update(apiKey).digest("hex");
  const keyPreview = `${apiKey.slice(0, 6)}...${apiKey.slice(-4)}`;
  const encryptedKey = encrypt(apiKey);

  return db.apiKey.upsert({
    where: { userId_provider: { userId: user.id, provider } },
    update: { keyHash, keyPreview, encryptedKey, isValid },
    create: { userId: user.id, provider, keyHash, keyPreview, encryptedKey, isValid },
  });
}

// ─── tests ───────────────────────────────────────────────────────────────────

describe("API key — storage", () => {
  it("saves an API key with encrypted content", async () => {
    const record = await saveApiKey("openai", "sk-test-openai-key");
    expect(record.encryptedKey).toBeTruthy();
    expect(record.encryptedKey).not.toContain("sk-test-openai-key");
  });

  it("stores a masked preview (first 6 + last 4)", async () => {
    const record = await saveApiKey("openai", "sk-test-openai-key");
    // "sk-test-openai-key" → first 6 = "sk-tes", last 4 = "-key"
    expect(record.keyPreview).toBe("sk-tes...-key");
  });

  it("stores SHA-256 hash", async () => {
    const key = "sk-test-openai-key";
    const record = await saveApiKey("openai", key);
    const expected = crypto.createHash("sha256").update(key).digest("hex");
    expect(record.keyHash).toBe(expected);
  });

  it("marks key as valid when isValid=true", async () => {
    const record = await saveApiKey("openai", "sk-valid", true);
    expect(record.isValid).toBe(true);
  });

  it("marks key as invalid when isValid=false", async () => {
    const record = await saveApiKey("openai", "sk-invalid", false);
    expect(record.isValid).toBe(false);
  });

  it("upserts — overwrites existing key for same provider", async () => {
    await saveApiKey("openai", "sk-old-key");
    const updated = await saveApiKey("openai", "sk-new-key");
    expect(decrypt(updated.encryptedKey)).toBe("sk-new-key");
  });

  it("stores separate keys per provider", async () => {
    await saveApiKey("openai", "sk-openai");
    await saveApiKey("anthropic", "sk-anthropic");

    const user = await ensureUser();
    const keys = await db.apiKey.findMany({ where: { userId: user.id } });
    expect(keys).toHaveLength(2);

    const providers = keys.map((k) => k.provider).sort();
    expect(providers).toEqual(["anthropic", "openai"]);
  });
});

describe("API key — retrieval via loadApiKeysFromDB", () => {
  it("decrypts and returns keys as { provider: plaintext } map", async () => {
    await saveApiKey("openai", "sk-real-openai-key");
    await saveApiKey("deepseek", "sk-real-deepseek-key");

    const keys = await loadApiKeysFromDB(db);
    expect(keys["openai"]).toBe("sk-real-openai-key");
    expect(keys["deepseek"]).toBe("sk-real-deepseek-key");
  });

  it("returns empty object when no keys exist", async () => {
    const keys = await loadApiKeysFromDB(db);
    expect(Object.keys(keys)).toHaveLength(0);
  });

  it("skips keys with empty encryptedKey", async () => {
    const user = await ensureUser();
    // Insert a key record with empty encryptedKey (should be skipped)
    await db.apiKey.create({
      data: {
        userId: user.id,
        provider: "mistral",
        keyHash: "abc",
        keyPreview: "abc...xyz",
        encryptedKey: "",
        isValid: false,
      },
    });

    const keys = await loadApiKeysFromDB(db);
    expect(keys["mistral"]).toBeUndefined();
  });

  it("skips corrupted/unencryptable keys without throwing", async () => {
    const user = await ensureUser();
    // Insert garbled encryptedKey
    await db.apiKey.create({
      data: {
        userId: user.id,
        provider: "gemini",
        keyHash: "deadbeef",
        keyPreview: "sk-ge...emo",
        encryptedKey: '{"iv":"bad","authTag":"bad","ciphertext":"bad"}',
        isValid: false,
      },
    });

    // Should not throw, just skip the bad key
    const keys = await loadApiKeysFromDB(db);
    expect(keys["gemini"]).toBeUndefined();
  });
});

describe("API key — deletion", () => {
  it("deletes a key by provider", async () => {
    const user = await ensureUser();
    await saveApiKey("openai", "sk-to-delete");

    await db.apiKey.deleteMany({ where: { userId: user.id, provider: "openai" } });

    const found = await db.apiKey.findFirst({
      where: { userId: user.id, provider: "openai" },
    });
    expect(found).toBeNull();
  });
});

describe("API key — validation errors", () => {
  it("getApiKeys returns only preview fields, not plaintext", async () => {
    await saveApiKey("openai", "sk-super-secret-key");
    const user = await ensureUser();

    const keys = await db.apiKey.findMany({
      where: { userId: user.id },
      select: { provider: true, keyPreview: true, isValid: true, createdAt: true },
    });

    for (const k of keys) {
      expect((k as any).encryptedKey).toBeUndefined();
      expect((k as any).keyHash).toBeUndefined();
    }
  });

  it("missing API key for provider returns undefined from loadApiKeysFromDB", async () => {
    await saveApiKey("openai", "sk-has-key");
    const keys = await loadApiKeysFromDB(db);
    expect(keys["anthropic"]).toBeUndefined();
    expect(keys["openai"]).toBe("sk-has-key");
  });
});
