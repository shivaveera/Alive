import { z } from "zod";
import { createTRPCRouter, publicProcedure } from "~/server/api/trpc";
import { FEATURES, getFeaturesByCategory } from "~/server/engine/features";

export const featureRouter = createTRPCRouter({
  list: publicProcedure.query(() => {
    return FEATURES;
  }),

  listByCategory: publicProcedure.query(() => {
    return getFeaturesByCategory();
  }),

  getProjectFeatures: publicProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ ctx, input }) => {
      const overrides = await ctx.db.projectFeature.findMany({
        where: { projectId: input.projectId },
      });

      const overrideMap = new Map(overrides.map((o) => [o.featureId, o.enabled]));

      return FEATURES.map((feature) => ({
        ...feature,
        enabled: overrideMap.has(feature.id)
          ? overrideMap.get(feature.id)!
          : feature.defaultEnabled,
      }));
    }),

  toggleFeature: publicProcedure
    .input(
      z.object({
        projectId: z.string(),
        featureId: z.string(),
        enabled: z.boolean(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return ctx.db.projectFeature.upsert({
        where: {
          projectId_featureId: {
            projectId: input.projectId,
            featureId: input.featureId,
          },
        },
        update: { enabled: input.enabled },
        create: {
          projectId: input.projectId,
          featureId: input.featureId,
          enabled: input.enabled,
        },
      });
    }),

  resetProjectFeatures: publicProcedure
    .input(z.object({ projectId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.projectFeature.deleteMany({
        where: { projectId: input.projectId },
      });
      return { success: true };
    }),
});
