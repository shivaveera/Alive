import { z } from "zod";
import { createTRPCRouter, publicProcedure, TRPCError } from "~/server/api/trpc";
import { AGENT_ROLES, generateSystemPrompt } from "~/server/engine/agentRoles";
import type { ProviderId } from "~/server/providers/registry";
import { triggerProjectHeartbeat } from "~/server/workbench/heartbeatService";
import { ensureProjectWorkspace, syncProjectWorkspaceStatus } from "~/server/workbench/workspaceService";
import { ensureMainConversation } from "~/server/lib/conversationMemory";

const STARTER_TEAM = [
  { name: "Team Lead", role: "senior-dev", positionX: 100, positionY: 80 },
  { name: "Architect", role: "architect", positionX: 360, positionY: 80 },
  { name: "UI/UX Frontend", role: "frontend-dev", positionX: 620, positionY: 80 },
  { name: "Backend", role: "backend-dev", positionX: 230, positionY: 260 },
  { name: "Tester", role: "qa-engineer", positionX: 490, positionY: 260 },
] as const;

const DEFAULT_MODEL_BY_PROVIDER: Record<ProviderId, string> = {
  anthropic: "claude-haiku-4-5-20251001",
  openai: "gpt-5.4-nano",
  gemini: "gemini-2.0-flash",
  deepseek: "deepseek-chat",
  mistral: "mistral-small-latest",
  dashscope: "qwen3.5-plus",
  moonshot: "kimi-k2.5",
};

/**
 * Diverse agent assignments across providers.
 * Each entry is { provider, model } for one agent slot.
 * Order: Team Lead, Architect, UI/UX Frontend, Backend, Tester
 *
 * Priority: use the best model from each configured provider so every agent
 * is different. Falls back to single-provider rotation if only one is available.
 */
const MULTI_PROVIDER_TEAM: Array<{ provider: ProviderId; model: string }> = [
  { provider: "dashscope", model: "glm-5" },              // Team Lead — strong reasoning
  { provider: "dashscope", model: "qwen3.5-plus" },       // Architect — broad knowledge
  { provider: "moonshot",  model: "kimi-k2.5" },          // UI/UX Frontend — creative + vision
  { provider: "deepseek",  model: "deepseek-chat" },      // Backend — strong coder
  { provider: "openai",    model: "gpt-5.4-nano" },       // Tester — reliable QA
];

/**
 * Fallback: if only one provider is configured, rotate models within it.
 */
const SINGLE_PROVIDER_ROTATION: Partial<Record<ProviderId, string[]>> = {
  dashscope: ["glm-5", "qwen3.5-plus", "kimi-k2.5", "qwen3-coder-next", "MiniMax-M2.5"],
  openai: ["gpt-5.4-nano", "gpt-4o-mini", "gpt-4o", "o3-mini", "gpt-5.4-nano"],
  anthropic: ["claude-sonnet-4-6", "claude-haiku-4-5-20251001", "claude-sonnet-4-6", "claude-haiku-4-5-20251001", "claude-haiku-4-5-20251001"],
};

const PROVIDER_PREFERENCE: ProviderId[] = [
  "dashscope",
  "moonshot",
  "deepseek",
  "openai",
  "anthropic",
  "gemini",
  "mistral",
];

const projectNameSchema = z
  .string()
  .trim()
  .min(1, "Project name is required.")
  .max(200, "Project name must be 200 characters or fewer.");

function pickDefaultProvider(configuredProviders: string[]): ProviderId {
  return (
    PROVIDER_PREFERENCE.find((provider) => configuredProviders.includes(provider)) ??
    "openai"
  );
}

/**
 * Pick provider+model for each agent slot, mixing providers when multiple are configured.
 */
function pickAgentAssignments(
  configuredProviders: string[],
): Array<{ provider: ProviderId; model: string }> {
  const configured = new Set(configuredProviders);

  // Try multi-provider assignments first — use preferred slot if provider is available,
  // otherwise fall back to any configured provider
  const fallbackProvider = pickDefaultProvider(configuredProviders);
  const fallbackRotation = SINGLE_PROVIDER_ROTATION[fallbackProvider];

  return MULTI_PROVIDER_TEAM.map((slot, i) => {
    if (configured.has(slot.provider)) {
      return slot;
    }
    // Provider not configured — use fallback with rotation
    const model = fallbackRotation?.[i] ?? DEFAULT_MODEL_BY_PROVIDER[fallbackProvider];
    return { provider: fallbackProvider, model };
  });
}

export const projectRouter = createTRPCRouter({
  list: publicProcedure.query(async ({ ctx }) => {
    return ctx.db.project.findMany({
      include: {
        agents: true,
        teamLead: {
          select: { id: true, name: true, role: true, color: true },
        },
        runs: {
          where: { status: "running" },
          select: { id: true, status: true },
        },
        _count: { select: { conversations: true } },
      },
      orderBy: { updatedAt: "desc" },
    });
  }),

  getById: publicProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      await ensureMainConversation(ctx.db, input.id);
      // Auto-create workspace if project doesn't have one yet
      await ensureProjectWorkspace(ctx.db, input.id).catch(() => {});

      return ctx.db.project.findUniqueOrThrow({
        where: { id: input.id },
        include: {
          agents: { orderBy: { createdAt: "asc" } },
          teamLead: {
            select: { id: true, name: true, role: true, color: true },
          },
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
        name: projectNameSchema,
        description: z.string().optional(),
        context: z.string().optional(),
        sharedMemory: z.string().optional(),
        folderPath: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // Server-side name validation (belt-and-suspenders beyond Zod schema)
      const name = input.name.trim();
      if (!name) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Project name cannot be empty" });
      }
      if (name.length > 200) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Project name must be 200 characters or fewer" });
      }

      // Create a default user if none exists
      let user = await ctx.db.user.findFirst();
      if (!user) {
        user = await ctx.db.user.create({
          data: { name: "Default User", email: "user@local" },
        });
      }

      const project = await ctx.db.project.create({
        data: {
          name,
          description: input.description,
          context: input.context,
          sharedMemory: input.sharedMemory,
          folderPath: input.folderPath,
          userId: user.id,
        },
      });

      // Auto-seed context from description so agents get the project brief
      if (!input.context && input.description?.trim()) {
        await ctx.db.project.update({
          where: { id: project.id },
          data: { context: input.description.trim() },
        });
      }

      const configuredProviders = await ctx.db.apiKey.findMany({
        where: {
          userId: user.id,
          encryptedKey: { not: "" },
        },
        select: { provider: true },
      });

      const configuredProviderIds = configuredProviders.map((entry) => entry.provider);
      const agentAssignments = pickAgentAssignments(configuredProviderIds);

      let teamLeadAgentId: string | null = null;
      for (let i = 0; i < STARTER_TEAM.length; i++) {
        const starter = STARTER_TEAM[i]!;
        const assignment = agentAssignments[i]!;
        const agentProvider = assignment.provider;
        const agentModel = assignment.model;
        const roleTemplate = AGENT_ROLES.find((role) => role.role === starter.role);
        const agent = await ctx.db.agent.create({
          data: {
            projectId: project.id,
            name: starter.name,
            role: starter.role,
            provider: agentProvider,
            model: agentModel,
            systemPrompt: generateSystemPrompt(
              roleTemplate?.systemPromptTemplate ??
                "You are a helpful AI assistant.",
              input.context ?? "",
              input.sharedMemory ?? "",
            ),
            color: roleTemplate?.defaultColor ?? "#6366f1",
            positionX: starter.positionX,
            positionY: starter.positionY,
          },
        });

        if (starter.role === "senior-dev") {
          teamLeadAgentId = agent.id;
        }
      }

      if (teamLeadAgentId) {
        await ctx.db.project.update({
          where: { id: project.id },
          data: { teamLeadAgentId },
        });
      }

      await ensureMainConversation(ctx.db, project.id);

      // Auto-create workspace if user provided a path, otherwise auto-generate one
      if (input.folderPath) {
        await syncProjectWorkspaceStatus(ctx.db, project.id, input.folderPath);
      } else {
        await ensureProjectWorkspace(ctx.db, project.id);
      }

      return ctx.db.project.findUniqueOrThrow({
        where: { id: project.id },
        include: {
          agents: { orderBy: { createdAt: "asc" } },
          teamLead: {
            select: { id: true, name: true, role: true, color: true },
          },
        },
      });
    }),

  update: publicProcedure
    .input(
      z.object({
        id: z.string(),
        name: projectNameSchema.optional(),
        description: z.string().optional(),
        context: z.string().optional(),
        sharedMemory: z.string().optional(),
        folderPath: z.string().optional(),
        teamLeadAgentId: z.string().nullable().optional(),
        heartbeatEnabled: z.boolean().optional(),
        heartbeatIntervalMinutes: z.number().int().min(5).max(1440).optional(),
        workspaceStatus: z.string().optional(),
        workspaceError: z.string().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // Server-side name validation when name is provided
      if (input.name !== undefined) {
        const name = input.name.trim();
        if (!name) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Project name cannot be empty" });
        }
        if (name.length > 200) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Project name must be 200 characters or fewer" });
        }
      }

      const {
        id,
        folderPath,
        workspaceStatus,
        workspaceError,
        teamLeadAgentId,
        ...data
      } = input;

      if (teamLeadAgentId) {
        const teamLead = await ctx.db.agent.findFirst({
          where: { id: teamLeadAgentId, projectId: id },
          select: { id: true },
        });
        if (!teamLead) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Team lead must be an agent in this project.",
          });
        }
      }

      await ctx.db.project.update({
        where: { id },
        data: {
          ...data,
          teamLeadAgentId,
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
        include: {
          agents: { orderBy: { createdAt: "asc" } },
          teamLead: {
            select: { id: true, name: true, role: true, color: true },
          },
        },
      });
    }),

  triggerHeartbeat: publicProcedure
    .input(z.object({ projectId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const result = await triggerProjectHeartbeat(ctx.db, input.projectId, {
        manual: true,
      });

      if (!result.triggered) {
        throw new Error(result.reason ?? "Heartbeat did not run.");
      }

      return result;
    }),

  delete: publicProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.db.project.delete({ where: { id: input.id } });
    }),
});
