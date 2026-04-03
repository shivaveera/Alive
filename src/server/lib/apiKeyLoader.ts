import type { PrismaClient } from "../../../generated/prisma";
import { decrypt } from "./encryption";

export async function loadApiKeysFromDB(
  db: PrismaClient,
): Promise<Record<string, string>> {
  const user = await db.user.findFirst();
  if (!user) return {};

  // Don't filter by isValid — validation timeouts or transient failures shouldn't
  // prevent a saved key from being used. Only require a non-empty encryptedKey.
  const keys = await db.apiKey.findMany({
    where: { userId: user.id, encryptedKey: { not: "" } },
    select: { provider: true, encryptedKey: true },
  });

  const result: Record<string, string> = {};
  for (const key of keys) {
    if (key.encryptedKey) {
      try {
        const decrypted = decrypt(key.encryptedKey);
        if (decrypted) {
          result[key.provider] = decrypted;
        }
      } catch {
        // Skip keys that fail to decrypt (e.g. encryption key changed)
      }
    }
  }
  return result;
}
