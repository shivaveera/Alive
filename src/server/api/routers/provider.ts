import { z } from "zod";
import { createTRPCRouter, publicProcedure } from "~/server/api/trpc";
import { getProviderList, getAllModels, PROVIDER_CONFIGS, clearProviderCache, type ProviderId } from "~/server/providers/registry";
import crypto from "crypto";
import { encrypt } from "~/server/lib/encryption";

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
        apiKey: z.string(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      let user = await ctx.db.user.findFirst();
      if (!user) {
        user = await ctx.db.user.create({
          data: { name: "Default User", email: "user@local" },
        });
      }

      const keyHash = crypto
        .createHash("sha256")
        .update(input.apiKey)
        .digest("hex");
      const keyPreview = `${input.apiKey.slice(0, 6)}...${input.apiKey.slice(-4)}`;
      const config = PROVIDER_CONFIGS[input.provider as ProviderId];

      if (!config) {
        throw new Error(`Unknown provider: ${input.provider}`);
      }

      let isValid = false;
      try {
        const provider = config.factory(input.apiKey);
        // 8s timeout — some provider /models endpoints are slow or unsupported
        const timeoutPromise = new Promise<boolean>((resolve) =>
          setTimeout(() => resolve(false), 8000),
        );
        isValid = await Promise.race([
          provider.validateApiKey(input.apiKey),
          timeoutPromise,
        ]);
      } catch {
        isValid = false;
      }

      const encryptedKey = encrypt(input.apiKey);

      // Invalidate cached provider instances so rotated keys take effect immediately
      clearProviderCache(input.provider);

      return ctx.db.apiKey.upsert({
        where: {
          userId_provider: {
            userId: user.id,
            provider: input.provider,
          },
        },
        update: { keyHash, keyPreview, encryptedKey, isValid },
        create: {
          userId: user.id,
          provider: input.provider,
          keyHash,
          keyPreview,
          encryptedKey,
          isValid,
        },
      });
    }),

  getApiKeys: publicProcedure.query(async ({ ctx }) => {
    const user = await ctx.db.user.findFirst();
    if (!user) return [];

    return ctx.db.apiKey.findMany({
      where: { userId: user.id },
      select: {
        provider: true,
        keyPreview: true,
        isValid: true,
        createdAt: true,
      },
    });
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
        return { valid };
      } catch (e) {
        return { valid: false, error: (e as Error).message };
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
