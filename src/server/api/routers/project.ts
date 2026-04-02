import { z } from "zod";
import { createTRPCRouter, publicProcedure } from "~/server/api/trpc";
import { syncProjectWorkspaceStatus } from "~/server/workbench/workspaceService";

export const projectRouter = createTRPCRouter({
  list: publicProcedure.query(async ({ ctx }) => {
    return ctx.db.project.findMany({
      include: { agents: true, _count: { select: { conversations: true } } },
      orderBy: { updatedAt: "desc" },
    });
  }),

  getById: publicProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      return ctx.db.project.findUniqueOrThrow({
        where: { id: input.id },
        include: {
          agents: { orderBy: { createdAt: "asc" } },
          conversations: {
            orderBy: { updatedAt: "desc" },
            take: 10,
          },
          features: true,
        },
      });
    }),

  create: publicProcedure
    .input(
      z.object({
        name: z.string().min(1),
        description: z.string().optional(),
        context: z.string().optional(),
        folderPath: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // Create a default user if none exists
      let user = await ctx.db.user.findFirst();
      if (!user) {
        user = await ctx.db.user.create({
          data: { name: "Default User", email: "user@local" },
        });
      }

      const project = await ctx.db.project.create({
        data: {
          name: input.name,
          description: input.description,
          context: input.context,
          folderPath: input.folderPath,
          userId: user.id,
        },
      });

      if (input.folderPath) {
        await syncProjectWorkspaceStatus(ctx.db, project.id, input.folderPath);
        return ctx.db.project.findUniqueOrThrow({
          where: { id: project.id },
        });
      }

      return project;
    }),

  update: publicProcedure
    .input(
      z.object({
        id: z.string(),
        name: z.string().optional(),
        description: z.string().optional(),
        context: z.string().optional(),
        folderPath: z.string().optional(),
        workspaceStatus: z.string().optional(),
        workspaceError: z.string().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, folderPath, workspaceStatus, workspaceError, ...data } = input;

      await ctx.db.project.update({
        where: { id },
        data: {
          ...data,
          ...(folderPath === undefined
            ? {
                workspaceStatus,
                workspaceError,
              }
            : {}),
        },
      });

      if (folderPath !== undefined) {
        await syncProjectWorkspaceStatus(ctx.db, id, folderPath);
      }

      return ctx.db.project.findUniqueOrThrow({
        where: { id },
      });
    }),

  delete: publicProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.db.project.delete({ where: { id: input.id } });
    }),
});
