/**
 * Encryption utility tests
 * Tests AES-256-GCM encrypt/decrypt round-trips, key derivation,
 * and tamper detection.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { encrypt, decrypt } from "~/server/lib/encryption";

describe("encrypt / decrypt", () => {
  it("round-trips a plain string", () => {
    const original = "sk-test-api-key-1234567890";
    const encrypted = encrypt(original);
    expect(decrypt(encrypted)).toBe(original);
  });

  it("produces a JSON blob with iv, authTag, ciphertext", () => {
    const encrypted = encrypt("hello");
    const parsed = JSON.parse(encrypted) as Record<string, unknown>;
    expect(parsed).toHaveProperty("iv");
    expect(parsed).toHaveProperty("authTag");
    expect(parsed).toHaveProperty("ciphertext");
  });

  it("produces different ciphertext each time (random IV)", () => {
    const a = encrypt("same-value");
    const b = encrypt("same-value");
    expect(a).not.toBe(b);
    // But both should decrypt to the same value
    expect(decrypt(a)).toBe(decrypt(b));
  });

  it("handles empty string", () => {
    const encrypted = encrypt("");
    expect(decrypt(encrypted)).toBe("");
  });

  it("handles unicode / emoji content", () => {
    const original = "sk-🔑-key-αβγ-日本語";
    expect(decrypt(encrypt(original))).toBe(original);
  });

  it("handles a long API key string", () => {
    const original = "sk-proj-" + "a".repeat(200);
    expect(decrypt(encrypt(original))).toBe(original);
  });

  it("throws or returns garbage when authTag is tampered", () => {
    const encrypted = encrypt("secret");
    const parsed = JSON.parse(encrypted) as { iv: string; authTag: string; ciphertext: string };
    // flip one bit of the authTag
    parsed.authTag = "00000000000000000000000000000000";
    expect(() => decrypt(JSON.stringify(parsed))).toThrow();
  });

  it("throws when ciphertext is truncated", () => {
    const encrypted = encrypt("secret");
    const parsed = JSON.parse(encrypted) as { iv: string; authTag: string; ciphertext: string };
    parsed.ciphertext = parsed.ciphertext.slice(0, 2);
    expect(() => decrypt(JSON.stringify(parsed))).toThrow();
  });

  it("decrypt returns empty string for empty input", () => {
    expect(decrypt("")).toBe("");
  });
});
