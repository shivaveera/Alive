import { z } from "zod";
import { createTRPCRouter, publicProcedure } from "~/server/api/trpc";
import {
  getProjectWorkspace,
  listWorkspaceTree,
  readWorkspaceFile,
  syncProjectWorkspaceStatus,
  validateWorkspacePath,
} from "~/server/workbench/workspaceService";

export const workspaceRouter = createTRPCRouter({
  validate: publicProcedure
    .input(z.object({ folderPath: z.string().optional() }))
    .query(async ({ input }) => {
      return validateWorkspacePath(input.folderPath);
    }),

  connect: publicProcedure
    .input(
      z.object({
        projectId: z.string(),
        folderPath: z.string().min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return syncProjectWorkspaceStatus(ctx.db, input.projectId, input.folderPath);
    }),

  tree: publicProcedure
    .input(
      z.object({
        projectId: z.string(),
        path: z.string().default(""),
        sessionId: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const workspace = await getProjectWorkspace(
        ctx.db,
        input.projectId,
        input.sessionId,
      );

      return listWorkspaceTree(workspace.rootPath, input.path);
    }),

  readFile: publicProcedure
    .input(
      z.object({
        projectId: z.string(),
        path: z.string().min(1),
        sessionId: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const workspace = await getProjectWorkspace(
        ctx.db,
        input.projectId,
        input.sessionId,
      );

      const content = await readWorkspaceFile(workspace.rootPath, input.path);

      return {
        path: input.path,
        content,
      };
    }),
});
