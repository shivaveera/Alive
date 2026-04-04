import { z } from "zod";
import { createTRPCRouter, publicProcedure, TRPCError } from "~/server/api/trpc";
import { getProviderList, getAllModels, PROVIDER_CONFIGS, clearProviderCache, type ProviderId } from "~/server/providers/registry";
import crypto from "crypto";
import { encrypt } from "~/server/lib/encryption";

type ValidationState = "valid" | "invalid" | "unverified";

function normalizeApiKey(input: string) {
  return input.trim();
}

function isObviouslyInvalidApiKey(provider: string, apiKey: string) {
  if (!apiKey) return true;

  switch (provider) {
    case "anthropic":
      return !apiKey.startsWith("sk-ant-");
    case "openai":
    case "deepseek":
    case "dashscope":
      return !apiKey.startsWith("sk-");
    case "gemini":
      return !apiKey.startsWith("AIza");
    case "mistral":
      return apiKey.length < 10;
    default:
      return false;
  }
}

async function determineValidationState(
  provider: ProviderId,
  apiKey: string,
): Promise<ValidationState> {
  if (isObviouslyInvalidApiKey(provider, apiKey)) {
    return "invalid";
  }

  if (process.env.AO_TEST_MODE === "1") {
    return "valid";
  }

  const config = PROVIDER_CONFIGS[provider];
  const providerClient = config.factory(apiKey);

  try {
    const timeoutPromise = new Promise<ValidationState>((resolve) =>
      setTimeout(() => resolve("unverified"), 8000),
    );
    return await Promise.race([
      providerClient.validateApiKey(apiKey).then((isValid) =>
        isValid ? "valid" : "unverified",
      ),
      timeoutPromise,
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/unauthorized|authentication|forbidden|invalid api key|401|403/i.test(message)) {
      return "invalid";
    }
    return "unverified";
  }
}

export const providerRouter = createTRPCRouter({
  list: publicProcedure.query(() => {
    return getProviderList();
  }),

  models: publicProcedure.query(() => {
    return getAllModels();
  }),

  modelsByProvider: publicProcedure
    .input(z.object({ provider: z.string() }))
    .query(({ input }) => {
      const config = PROVIDER_CONFIGS[input.provider as ProviderId];
      if (!config) return [];
      const provider = config.factory("dummy");
      return provider.getModels();
    }),

  saveApiKey: publicProcedure
    .input(
      z.object({
        provider: z.string(),
        apiKey: z.string().min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      let user = await ctx.db.user.findFirst();
      if (!user) {
        user = await ctx.db.user.create({
          data: { name: "Default User", email: "user@local" },
        });
      }

      const apiKey = normalizeApiKey(input.apiKey);
      const keyHash = crypto
        .createHash("sha256")
        .update(apiKey)
        .digest("hex");
      const keyPreview = `${apiKey.slice(0, 6)}...${apiKey.slice(-4)}`;
      const config = PROVIDER_CONFIGS[input.provider as ProviderId];

      if (!config) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Unknown provider: ${input.provider}`,
        });
      }

      const validationState = await determineValidationState(
        input.provider as ProviderId,
        apiKey,
      );

      if (validationState === "invalid") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "API key is invalid — authentication rejected by provider",
        });
      }

      const encryptedKey = encrypt(apiKey);

      // Invalidate cached provider instances so rotated keys take effect immediately
      clearProviderCache(input.provider);

      const record = await ctx.db.apiKey.upsert({
        where: {
          userId_provider: {
            userId: user.id,
            provider: input.provider,
          },
        },
        update: {
          keyHash,
          keyPreview,
          encryptedKey,
          isValid: validationState === "valid",
        },
        create: {
          userId: user.id,
          provider: input.provider,
          keyHash,
          keyPreview,
          encryptedKey,
          isValid: validationState === "valid",
        },
      });

      return {
        ...record,
        validationState,
      };
    }),

  getApiKeys: publicProcedure.query(async ({ ctx }) => {
    const user = await ctx.db.user.findFirst();
    if (!user) return [];

    const records = await ctx.db.apiKey.findMany({
      where: { userId: user.id },
      select: {
        provider: true,
        keyPreview: true,
        isValid: true,
        createdAt: true,
      },
      orderBy: { provider: "asc" },
    });

    return records.map((record) => ({
      ...record,
      validationState: record.isValid ? "valid" : "unverified",
    }));
  }),

  validateKey: publicProcedure
    .input(
      z.object({
        provider: z.string(),
        apiKey: z.string(),
      }),
    )
    .mutation(async ({ input }) => {
      const config = PROVIDER_CONFIGS[input.provider as ProviderId];
      if (!config) return { valid: false, error: "Unknown provider" };

      try {
        const provider = config.factory(input.apiKey);
        const valid = await provider.validateApiKey(input.apiKey);
        return { valid, validationState: valid ? "valid" : "unverified" };
      } catch (e) {
        return { valid: false, validationState: "invalid", error: (e as Error).message };
      }
    }),

  deleteApiKey: publicProcedure
    .input(z.object({ provider: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const user = await ctx.db.user.findFirst();
      if (!user) return { success: false };

      await ctx.db.apiKey.deleteMany({
        where: { userId: user.id, provider: input.provider },
      });
      return { success: true };
    }),
});
