import { z } from "zod";
import { createTRPCRouter, publicProcedure } from "~/server/api/trpc";
import { sweepProjectHealth } from "~/server/engine/healthMonitor";
import { getAgentRankings } from "~/server/engine/scoring";

export const healthRouter = createTRPCRouter({
  checkAll: publicProcedure
    .input(z.object({ projectId: z.string(), apiKeys: z.record(z.string(), z.string()) }))
    .mutation(async ({ ctx, input }) => {
      return sweepProjectHealth(ctx.db, input.projectId, input.apiKeys);
    }),

  getScores: publicProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ ctx, input }) => {
      return getAgentRankings(ctx.db, input.projectId);
    }),

  getHistory: publicProcedure
    .input(z.object({ agentId: z.string() }))
    .query(async ({ ctx, input }) => {
      return ctx.db.agentHealthLog.findMany({
        where: { agentId: input.agentId },
        orderBy: { createdAt: "desc" },
        take: 20,
      });
    }),
});
