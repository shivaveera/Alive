import { z } from "zod";
import { createTRPCRouter, publicProcedure, TRPCError } from "~/server/api/trpc";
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
  retryFailedAgent,
  settleRunTasks,
  startRun,
} from "~/server/workbench/runService";
import { appendRunEvent } from "~/server/workbench/eventStreamService";
import {
  cancelAgentTask as cancelAgentTaskState,
  cancelRun as cancelRunState,
} from "~/server/engine/agentTaskState";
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
      // Guard: reject if the project already has an active run
      const activeRun = await ctx.db.orchestrationRun.findFirst({
        where: {
          projectId: input.projectId,
          status: { in: ["running", "planning"] },
        },
        select: { id: true, title: true },
        orderBy: { createdAt: "desc" },
      });
      if (activeRun) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "A run is already in progress for this project. Please wait for it to complete.",
        });
      }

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

  cancelAgentTask: publicProcedure
    .input(z.object({ runId: z.string(), agentId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const success = cancelAgentTaskState(input.runId, input.agentId);
      if (!success) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "No active task found for this agent in this run.",
        });
      }

      await ctx.db.agentSession.updateMany({
        where: { runId: input.runId, agentId: input.agentId, status: "running" },
        data: { status: "idle", lastError: "Cancelled by user." },
      });
      await ctx.db.agentTask.updateMany({
        where: { runId: input.runId, agentId: input.agentId, status: "in-progress" },
        data: { status: "failed", result: "Cancelled by user.", completedAt: new Date() },
      });
      await ctx.db.agent.update({
        where: { id: input.agentId },
        data: { status: "idle" },
      });
      await appendRunEvent(ctx.db, {
        runId: input.runId,
        agentId: input.agentId,
        type: "agent.cancelled",
        title: "Task cancelled by user",
      });
      return { cancelled: true };
    }),

  cancelRun: publicProcedure
    .input(z.object({ runId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      cancelRunState(input.runId);

      await ctx.db.orchestrationRun.update({
        where: { id: input.runId },
        data: {
          status: "failed",
          error: "Cancelled by user.",
          completedAt: new Date(),
        },
      });
      await settleRunTasks(ctx.db, input.runId, {
        status: "failed",
        result: "Run cancelled.",
      });
      await ctx.db.agentSession.updateMany({
        where: { runId: input.runId, status: "running" },
        data: { status: "idle", lastError: "Run cancelled." },
      });
      await appendRunEvent(ctx.db, {
        runId: input.runId,
        type: "run.cancelled",
        title: "Run cancelled by user",
      });
      return { cancelled: true };
    }),

  retryAgent: publicProcedure
    .input(
      z.object({
        runId: z.string(),
        agentId: z.string(),
        newProvider: z.string().optional(),
        newModel: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // Update the agent's provider/model if new ones provided
      if (input.newProvider || input.newModel) {
        const updateData: Record<string, string> = {};
        if (input.newProvider) updateData.provider = input.newProvider;
        if (input.newModel) updateData.model = input.newModel;
        await ctx.db.agent.update({
          where: { id: input.agentId },
          data: updateData,
        });
      }

      const dbKeys = await loadApiKeysFromDB(ctx.db);
      return retryFailedAgent(ctx.db, input.runId, input.agentId, dbKeys);
    }),
});
