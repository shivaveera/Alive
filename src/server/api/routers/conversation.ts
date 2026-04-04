import { z } from "zod";
import { createTRPCRouter, publicProcedure } from "~/server/api/trpc";
import { extendSystemPromptWithProjectState } from "~/server/engine/agentRoles";
import { sendMessageToAgent, runInterAgentConversation, runTeamDelegation } from "~/server/engine/orchestrator";
import { runAutonomousBuild } from "~/server/engine/autonomous";
import { buildScoredPrompt } from "~/server/engine/instructionBuilder";
import { getAgentTasksForPrompt } from "~/server/engine/taskManager";
import { getAgentRankings } from "~/server/engine/scoring";
import type { ProviderId } from "~/server/providers/registry";
import type { ChatMessage } from "~/server/providers/base";
import { persistAgentResponse, touchConversation } from "~/server/engine/postProcess";
import { parseArtifactsFromMessage } from "~/server/engine/artifactParser";
import { validateWorkspacePath, writeArtifactsToSession } from "~/server/workbench/workspaceService";
import { loadApiKeysFromDB } from "~/server/lib/apiKeyLoader";
import {
  buildConversationPromptMessages,
  ensureMainConversation,
  loadConversationPromptContext,
} from "~/server/lib/conversationMemory";

export const conversationRouter = createTRPCRouter({
  listByProject: publicProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ ctx, input }) => {
      await ensureMainConversation(ctx.db, input.projectId);

      return ctx.db.conversation.findMany({
        where: { projectId: input.projectId },
        include: {
          messages: {
            take: 1,
            orderBy: { createdAt: "desc" },
          },
          _count: { select: { messages: true } },
        },
        orderBy: { updatedAt: "desc" },
      });
    }),

  getById: publicProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      return ctx.db.conversation.findUniqueOrThrow({
        where: { id: input.id },
        include: {
          messages: {
            orderBy: { createdAt: "asc" },
            include: {
              senderAgent: { select: { id: true, name: true, role: true, color: true } },
              targetAgent: { select: { id: true, name: true, role: true, color: true } },
            },
          },
        },
      });
    }),

  create: publicProcedure
    .input(
      z.object({
        projectId: z.string(),
        title: z.string().optional(),
        type: z.enum(["user-agents", "agent-agent"]).default("user-agents"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return ctx.db.conversation.create({
        data: {
          projectId: input.projectId,
          title: input.title,
          type: input.type,
        },
      });
    }),

  sendMessage: publicProcedure
    .input(
      z.object({
        conversationId: z.string(),
        content: z.string(),
        targetAgentIds: z.array(z.string()),
        apiKeys: z.record(z.string(), z.string()).optional().default({}),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const dbKeys = await loadApiKeysFromDB(ctx.db);
      input = { ...input, apiKeys: { ...dbKeys, ...input.apiKeys } };
      const conversation = await ctx.db.conversation.findUniqueOrThrow({
        where: { id: input.conversationId },
        include: {
          project: {
            select: {
              id: true,
              context: true,
              sharedMemory: true,
              workspaceStatus: true,
              folderPath: true,
              teamLeadAgentId: true,
              teamLead: { select: { name: true } },
              agents: {
                select: {
                  id: true,
                  name: true,
                  role: true,
                  provider: true,
                  model: true,
                },
                orderBy: { createdAt: "asc" },
              },
            },
          },
        },
      });
      const targetAgentIds =
        input.targetAgentIds.length > 0
          ? input.targetAgentIds
          : conversation.project.teamLeadAgentId
            ? [conversation.project.teamLeadAgentId]
            : [];
      // Save user message
      await ctx.db.message.create({
        data: {
          conversationId: input.conversationId,
          senderType: "user",
          content: input.content,
          role: "user",
        },
      });
      await touchConversation(ctx.db, input.conversationId);

      const conversationContext = await loadConversationPromptContext(
        ctx.db,
        input.conversationId,
      );

      const responses: Array<{ agentId: string; agentName: string; content: string }> = [];
      const teamRoster = conversation.project.agents
        .map((agent) => `- ${agent.name} (${agent.role}, ${agent.provider}/${agent.model})`)
        .join("\n");

      // Send to each targeted agent
      for (const agentId of targetAgentIds) {
        const agent = await ctx.db.agent.findUniqueOrThrow({
          where: { id: agentId },
        });

        const apiKey = input.apiKeys[agent.provider];
        if (!apiKey) {
          responses.push({
            agentId,
            agentName: agent.name,
            content: `Skipped: No API key configured for provider "${agent.provider}". Add it in Settings.`,
          });
          continue;
        }

        await ctx.db.agent.update({
          where: { id: agentId },
          data: { status: "thinking" },
        });

        try {
          const messages: ChatMessage[] = buildConversationPromptMessages(
            conversationContext,
            agentId,
          );

          // Build scored prompt
          const agentTasks = await getAgentTasksForPrompt(ctx.db, agentId);
          const score = await ctx.db.agentScore.findUnique({ where: { agentId } });
          const rankings = await getAgentRankings(ctx.db, conversation.project.id);
          const scoredPrompt = buildScoredPrompt(
            agent.name, agent.role, agent.systemPrompt, score,
            agentTasks.map((t) => ({ title: t.title, status: t.status, priority: t.priority })),
            rankings.map((r) => ({ name: r.name, totalPoints: r.totalPoints })),
          );
          const runtimePrompt = extendSystemPromptWithProjectState(scoredPrompt, {
            projectContext: conversation.project.context,
            sharedMemory: conversation.project.sharedMemory,
            isTeamLead: agent.id === conversation.project.teamLeadAgentId,
            teamLeadName: conversation.project.teamLead?.name ?? null,
          });
          const liveProjectBrief = [
            "ACTIVE TEAM ROSTER:",
            teamRoster || "- No agents configured",
            "",
            "WORKSPACE:",
            `- Status: ${conversation.project.workspaceStatus ?? "unconfigured"}`,
            `- Root: ${conversation.project.folderPath ?? "not connected"}`,
            "",
            "IMPORTANT:",
            "- Use exact teammate names when assigning or referring to agents.",
            "- Do not invent agents, files, or project structure that are not present in the current project state unless explicitly creating them.",
          ].join("\n");

          const startTime = Date.now();
          const response = await sendMessageToAgent(
            {
              id: agent.id,
              status: "thinking",
              provider: agent.provider as ProviderId,
              model: agent.model,
              systemPrompt: `${runtimePrompt}\n\n${liveProjectBrief}`,
              apiKey,
            },
            messages,
          );
          const responseTimeMs = Date.now() - startTime;

          await persistAgentResponse({
            db: ctx.db,
            projectId: conversation.project.id,
            conversationId: input.conversationId,
            agentId,
            content: response,
            responseTimeMs,
          });

          // Auto-write artifacts to workspace if connected
          const artifacts = parseArtifactsFromMessage(response);
          if (artifacts.length > 0 && conversation.project.folderPath) {
            const workspace = await validateWorkspacePath(conversation.project.folderPath);
            if (workspace.status === "connected" && workspace.rootPath) {
              await writeArtifactsToSession(workspace.rootPath, response).catch(e =>
                console.warn("[chat] artifact write failed:", e),
              );
            }
          }

          responses.push({ agentId, agentName: agent.name, content: response });
        } catch (e) {
          responses.push({
            agentId,
            agentName: agent.name,
            content: `Error: ${(e as Error).message}`,
          });
        } finally {
          await ctx.db.agent.update({
            where: { id: agentId },
            data: { status: "idle" },
          });
        }
      }

      return responses;
    }),

  /**
   * Team delegation mode:
   * SR Dev receives prompt -> analyzes & delegates -> team works -> SR summarizes
   */
  teamDelegate: publicProcedure
    .input(
      z.object({
        conversationId: z.string(),
        content: z.string(),
        leadAgentId: z.string(),
        teamAgentIds: z.array(z.string()),
        apiKeys: z.record(z.string(), z.string()).optional().default({}),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const dbKeys = await loadApiKeysFromDB(ctx.db);
      const apiKeys = { ...dbKeys, ...input.apiKeys };
      return runTeamDelegation(
        ctx.db,
        input.conversationId,
        input.content,
        input.leadAgentId,
        input.teamAgentIds,
        apiKeys,
      );
    }),

  /**
   * Autonomous build mode:
   * SR Dev runs multiple sprints, delegating and reviewing each round.
   */
  autonomousBuild: publicProcedure
    .input(
      z.object({
        conversationId: z.string(),
        projectContext: z.string(),
        leadAgentId: z.string(),
        teamAgentIds: z.array(z.string()),
        apiKeys: z.record(z.string(), z.string()).optional().default({}),
        maxRounds: z.number().min(1).max(10).default(3),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const dbKeys = await loadApiKeysFromDB(ctx.db);
      const apiKeys = { ...dbKeys, ...input.apiKeys };
      const leadAgent = await ctx.db.agent.findUniqueOrThrow({
        where: { id: input.leadAgentId },
      });
      const teamAgents = await ctx.db.agent.findMany({
        where: { id: { in: input.teamAgentIds } },
      });

      return runAutonomousBuild(
        ctx.db,
        input.conversationId,
        input.projectContext,
        leadAgent,
        teamAgents,
        apiKeys,
        input.maxRounds,
      );
    }),

  interAgentChat: publicProcedure
    .input(
      z.object({
        conversationId: z.string(),
        initiatorAgentId: z.string(),
        targetAgentId: z.string(),
        prompt: z.string(),
        apiKeys: z.record(z.string(), z.string()).optional().default({}),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const dbKeys = await loadApiKeysFromDB(ctx.db);
      const apiKeys = { ...dbKeys, ...input.apiKeys };
      return runInterAgentConversation(
        ctx.db,
        input.conversationId,
        input.initiatorAgentId,
        input.targetAgentId,
        input.prompt,
        apiKeys,
      );
    }),
});
