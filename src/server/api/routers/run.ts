import { z } from "zod";
import { createTRPCRouter, publicProcedure } from "~/server/api/trpc";
import {
  listRunFileChanges,
  listRunTasks,
  listRunTests,
} from "~/server/workbench/diffService";
import { listRunEvents } from "~/server/workbench/eventStreamService";
import {
  approveFileChange,
  getRunById,
  listRunsByProject,
  promoteFileChange,
  reassignRunTask,
  rejectFileChange,
  startRun,
} from "~/server/workbench/runService";
import { loadApiKeysFromDB } from "~/server/lib/apiKeyLoader";

export const runRouter = createTRPCRouter({
  listByProject: publicProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ ctx, input }) => {
      return listRunsByProject(ctx.db, input.projectId);
    }),

  getById: publicProcedure
    .input(z.object({ runId: z.string() }))
    .query(async ({ ctx, input }) => {
      return getRunById(ctx.db, input.runId);
    }),

  listEvents: publicProcedure
    .input(
      z.object({
        runId: z.string(),
        lastSeenId: z.string().nullable().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      return listRunEvents(ctx.db, input.runId, input.lastSeenId);
    }),

  listFileChanges: publicProcedure
    .input(
      z.object({
        runId: z.string(),
        agentId: z.string().optional(),
        sessionId: z.string().optional(),
        status: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      return listRunFileChanges(ctx.db, input);
    }),

  listTests: publicProcedure
    .input(
      z.object({
        runId: z.string(),
        agentId: z.string().optional(),
        sessionId: z.string().optional(),
        status: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      return listRunTests(ctx.db, input);
    }),

  listTasks: publicProcedure
    .input(
      z.object({
        runId: z.string(),
        agentId: z.string().optional(),
        sessionId: z.string().optional(),
        status: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      return listRunTasks(ctx.db, input);
    }),

  start: publicProcedure
    .input(
      z.object({
        projectId: z.string(),
        conversationId: z.string().optional(),
        prompt: z.string().min(1),
        title: z.string().optional(),
        initialAgentIds: z.array(z.string()).default([]),
        apiKeys: z.record(z.string(), z.string()).optional().default({}),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const dbKeys = await loadApiKeysFromDB(ctx.db);
      const apiKeys = { ...dbKeys, ...input.apiKeys };
      return startRun(ctx.db, { ...input, apiKeys });
    }),

  approveChange: publicProcedure
    .input(z.object({ fileChangeId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return approveFileChange(ctx.db, input.fileChangeId);
    }),

  rejectChange: publicProcedure
    .input(
      z.object({
        fileChangeId: z.string(),
        reason: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return rejectFileChange(ctx.db, input.fileChangeId, input.reason);
    }),

  reassignTask: publicProcedure
    .input(
      z.object({
        taskId: z.string(),
        agentId: z.string(),
        sessionId: z.string().optional(),
        note: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return reassignRunTask(ctx.db, input);
    }),

  promoteChange: publicProcedure
    .input(z.object({ fileChangeId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return promoteFileChange(ctx.db, input.fileChangeId);
    }),
});
