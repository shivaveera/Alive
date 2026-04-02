import { z } from "zod";
import { createTRPCRouter, publicProcedure } from "~/server/api/trpc";

export const taskRouter = createTRPCRouter({
  listByAgent: publicProcedure
    .input(z.object({ agentId: z.string() }))
    .query(async ({ ctx, input }) => {
      return ctx.db.agentTask.findMany({
        where: { agentId: input.agentId },
        orderBy: [{ status: "asc" }, { priority: "desc" }, { createdAt: "desc" }],
      });
    }),

  listByProject: publicProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ ctx, input }) => {
      return ctx.db.agentTask.findMany({
        where: { projectId: input.projectId },
        include: { agent: { select: { name: true, color: true, role: true } } },
        orderBy: [{ status: "asc" }, { priority: "desc" }],
      });
    }),

  create: publicProcedure
    .input(z.object({
      agentId: z.string(),
      projectId: z.string(),
      title: z.string(),
      description: z.string().optional(),
      priority: z.number().default(0),
    }))
    .mutation(async ({ ctx, input }) => {
      return ctx.db.agentTask.create({ data: input });
    }),

  update: publicProcedure
    .input(z.object({
      id: z.string(),
      status: z.string().optional(),
      result: z.string().optional(),
      priority: z.number().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { id, ...data } = input;
      if (data.status === "done") {
        return ctx.db.agentTask.update({ where: { id }, data: { ...data, completedAt: new Date() } });
      }
      return ctx.db.agentTask.update({ where: { id }, data });
    }),

  delete: publicProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.db.agentTask.delete({ where: { id: input.id } });
    }),
});
