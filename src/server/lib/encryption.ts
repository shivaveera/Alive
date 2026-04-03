import crypto from "crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 16;
const AUTH_TAG_LENGTH = 16;

function getEncryptionKey(): Buffer {
  const envKey = process.env.ENCRYPTION_KEY;
  if (envKey && envKey.length >= 32) {
    return Buffer.from(envKey.slice(0, 32), "utf8");
  }
  // Fallback: derive from DATABASE_URL (acceptable for local-only SQLite tool)
  const dbUrl = process.env.DATABASE_URL ?? "agent-orchestrator-local";
  return crypto.createHash("sha256").update(dbUrl).digest();
}

export function encrypt(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  let ciphertext = cipher.update(plaintext, "utf8", "hex");
  ciphertext += cipher.final("hex");
  const authTag = cipher.getAuthTag().toString("hex");

  return JSON.stringify({ iv: iv.toString("hex"), authTag, ciphertext });
}

export function decrypt(encrypted: string): string {
  if (!encrypted) return "";

  const key = getEncryptionKey();
  const { iv, authTag, ciphertext } = JSON.parse(encrypted) as {
    iv: string;
    authTag: string;
    ciphertext: string;
  };

  const decipher = crypto.createDecipheriv(
    ALGORITHM,
    key,
    Buffer.from(iv, "hex"),
  );
  decipher.setAuthTag(Buffer.from(authTag, "hex"));

  let plaintext = decipher.update(ciphertext, "hex", "utf8");
  plaintext += decipher.final("utf8");
  return plaintext;
}
