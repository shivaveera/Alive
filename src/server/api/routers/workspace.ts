import { z } from "zod";
import { createTRPCRouter, publicProcedure, TRPCError } from "~/server/api/trpc";
import {
  startPreviewServer,
  stopPreviewServer,
  getPreviewStatus,
} from "~/server/workbench/previewService";
import {
  browseWorkspaceDirectories,
  createWorkspaceFolder,
  getProjectWorkspace,
  listWorkspaceFolder,
  readWorkspaceFolder,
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

  createFolder: publicProcedure
    .input(
      z.object({
        projectId: z.string(),
        folderPath: z.string().min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const project = await ctx.db.project.findUniqueOrThrow({
        where: { id: input.projectId },
      });
      if (!project.folderPath) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Project has no workspace connected",
        });
      }
      await createWorkspaceFolder(project.folderPath, input.folderPath);
      return { success: true, path: input.folderPath };
    }),

  browseDirectories: publicProcedure
    .input(z.object({ path: z.string().optional() }))
    .query(async ({ input }) => {
      return browseWorkspaceDirectories(input.path);
    }),

  tree: publicProcedure
    .input(
      z.object({
        projectId: z.string(),
        path: z.string().default(""),
        depth: z.number().int().min(0).max(6).default(3),
        sessionId: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const workspace = await getProjectWorkspace(
        ctx.db,
        input.projectId,
        input.sessionId,
      );

      return listWorkspaceTree(workspace.rootPath, input.path, input.depth);
    }),

  listFolder: publicProcedure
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

      return listWorkspaceFolder(workspace.rootPath, input.path);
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

  readFolder: publicProcedure
    .input(
      z.object({
        projectId: z.string(),
        path: z.string().default(""),
        paths: z.array(z.string()).optional(),
        cursor: z.string().optional(),
        limit: z.number().int().min(1).max(40).optional(),
        includeContent: z.boolean().optional(),
        sessionId: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const workspace = await getProjectWorkspace(
        ctx.db,
        input.projectId,
        input.sessionId,
      );

      const files = await readWorkspaceFolder(workspace.rootPath, input.path, {
        paths: input.paths,
        cursor: input.cursor,
        limit: input.limit,
        includeContent: input.includeContent,
      });

      return files;
    }),

  // ── Preview Server Management ──────────────────────────────────────

  startPreview: publicProcedure
    .input(z.object({ projectId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const project = await ctx.db.project.findUniqueOrThrow({
        where: { id: input.projectId },
        select: { folderPath: true, workspaceStatus: true },
      });
      if (!project.folderPath || project.workspaceStatus !== "connected") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Project workspace is not connected.",
        });
      }
      return startPreviewServer(input.projectId, project.folderPath);
    }),

  stopPreview: publicProcedure
    .input(z.object({ projectId: z.string() }))
    .mutation(async ({ input }) => {
      await stopPreviewServer(input.projectId);
      return { stopped: true };
    }),

  previewStatus: publicProcedure
    .input(z.object({ projectId: z.string() }))
    .query(({ input }) => {
      return getPreviewStatus(input.projectId);
    }),
});
