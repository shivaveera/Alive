import { z } from "zod";
import { createTRPCRouter, publicProcedure } from "~/server/api/trpc";
import { getProjectArtifacts, updateArtifactContent } from "~/server/engine/artifactService";

export const artifactRouter = createTRPCRouter({
  listByProject: publicProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ ctx, input }) => {
      return getProjectArtifacts(ctx.db, input.projectId);
    }),

  getById: publicProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      return ctx.db.agentArtifact.findUniqueOrThrow({
        where: { id: input.id },
        include: { agent: { select: { name: true, color: true, role: true } } },
      });
    }),

  update: publicProcedure
    .input(z.object({ id: z.string(), content: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return updateArtifactContent(ctx.db, input.id, input.content);
    }),

  delete: publicProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.db.agentArtifact.delete({ where: { id: input.id } });
    }),
});
