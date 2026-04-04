import { z } from "zod";
import { createTRPCRouter, publicProcedure, TRPCError } from "~/server/api/trpc";
import { AGENT_ROLES, generateSystemPrompt } from "~/server/engine/agentRoles";

const agentNameSchema = z
  .string()
  .trim()
  .min(1, "Agent name is required.")
  .max(120, "Agent name must be 120 characters or fewer.");

export const agentRouter = createTRPCRouter({
  getRoles: publicProcedure.query(() => {
    return AGENT_ROLES.map((r) => ({
      role: r.role,
      name: r.name,
      description: r.description,
      defaultColor: r.defaultColor,
    }));
  }),

  listByProject: publicProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ ctx, input }) => {
      return ctx.db.agent.findMany({
        where: { projectId: input.projectId },
        orderBy: { createdAt: "asc" },
      });
    }),

  create: publicProcedure
    .input(
      z.object({
        projectId: z.string(),
        name: agentNameSchema,
        role: z.string(),
        provider: z.string(),
        model: z.string(),
        systemPrompt: z.string().optional(),
        color: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const roleTemplate = AGENT_ROLES.find((r) => r.role === input.role);
      if (!roleTemplate) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Unknown agent role "${input.role}".`,
        });
      }
      const project = await ctx.db.project.findUniqueOrThrow({
        where: { id: input.projectId },
      });

      const systemPrompt =
        input.systemPrompt?.trim() ||
        generateSystemPrompt(
          roleTemplate?.systemPromptTemplate ?? "You are a helpful AI assistant.",
          project.context ?? "",
          project.sharedMemory ?? "",
        );

      return ctx.db.agent.create({
        data: {
          projectId: input.projectId,
          name: input.name,
          role: input.role,
          provider: input.provider,
          model: input.model,
          systemPrompt,
          color: input.color ?? roleTemplate?.defaultColor ?? "#6366f1",
        },
      });
    }),

  spawnMultiple: publicProcedure
    .input(
      z.object({
        projectId: z.string(),
        agents: z.array(
          z.object({
            name: agentNameSchema,
            role: z.string(),
            provider: z.string(),
            model: z.string(),
            color: z.string().optional(),
          }),
        ),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const project = await ctx.db.project.findUniqueOrThrow({
        where: { id: input.projectId },
      });

      const created = [];
      for (let i = 0; i < input.agents.length; i++) {
        const agentInput = input.agents[i]!;
        const roleTemplate = AGENT_ROLES.find((r) => r.role === agentInput.role);
        if (!roleTemplate) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Unknown agent role "${agentInput.role}".`,
          });
        }

        const agent = await ctx.db.agent.create({
          data: {
            projectId: input.projectId,
            name: agentInput.name,
            role: agentInput.role,
            provider: agentInput.provider,
            model: agentInput.model,
            systemPrompt: generateSystemPrompt(
              roleTemplate?.systemPromptTemplate ?? "You are a helpful AI assistant.",
              project.context ?? "",
              project.sharedMemory ?? "",
            ),
            color: agentInput.color ?? roleTemplate?.defaultColor ?? "#6366f1",
            positionX: 100 + (i % 3) * 250,
            positionY: 100 + Math.floor(i / 3) * 200,
          },
        });
        created.push(agent);
      }

      return created;
    }),

  update: publicProcedure
    .input(
      z.object({
        id: z.string(),
        name: z.string().optional(),
        systemPrompt: z.string().optional(),
        provider: z.string().optional(),
        model: z.string().optional(),
        color: z.string().optional(),
        status: z.string().optional(),
        positionX: z.number().optional(),
        positionY: z.number().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, ...data } = input;
      return ctx.db.agent.update({ where: { id }, data });
    }),

  delete: publicProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.db.agent.delete({ where: { id: input.id } });
    }),

  updatePositions: publicProcedure
    .input(
      z.object({
        positions: z.array(
          z.object({
            id: z.string(),
            positionX: z.number(),
            positionY: z.number(),
          }),
        ),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      for (const pos of input.positions) {
        await ctx.db.agent.update({
          where: { id: pos.id },
          data: { positionX: pos.positionX, positionY: pos.positionY },
        });
      }
      return { success: true };
    }),
});
