import type { PrismaClient } from "../../../generated/prisma";
import { AGENT_ROLES, generateSystemPrompt } from "./agentRoles";

interface NewAgentDirective {
  name: string;
  role: string;
  reason: string;
}

interface InstructionUpdateDirective {
  agentName: string;
  newInstructions: string;
}

interface CoordinatorDirectives {
  newAgents: NewAgentDirective[];
  instructionUpdates: InstructionUpdateDirective[];
}

/**
 * Parse coordinator directives from the SR Dev's response.
 * Looks for JSON blocks with `newAgents` or `instructionUpdates`.
 */
export function parseCoordinatorDirectives(content: string): CoordinatorDirectives {
  const result: CoordinatorDirectives = { newAgents: [], instructionUpdates: [] };

  try {
    // Look for JSON blocks
    const jsonMatches = content.matchAll(/```json\s*([\s\S]*?)```/g);
    for (const match of jsonMatches) {
      const parsed = JSON.parse(match[1]!) as Record<string, unknown>;

      if (Array.isArray(parsed.newAgents)) {
        for (const agent of parsed.newAgents) {
          if (agent.name && agent.role) {
            result.newAgents.push({
              name: agent.name as string,
              role: agent.role as string,
              reason: (agent.reason as string) ?? "Coordinator decision",
            });
          }
        }
      }

      if (Array.isArray(parsed.instructionUpdates)) {
        for (const update of parsed.instructionUpdates) {
          if (update.agentName && update.newInstructions) {
            result.instructionUpdates.push({
              agentName: update.agentName as string,
              newInstructions: update.newInstructions as string,
            });
          }
        }
      }
    }
  } catch {
    // JSON parsing failed — no directives
  }

  return result;
}

/**
 * Execute coordinator directives: create agents, update instructions.
 * Returns IDs of newly created agents.
 */
export async function executeCoordinatorDirectives(
  db: PrismaClient,
  projectId: string,
  directives: CoordinatorDirectives,
  defaultProvider: string,
  defaultModel: string,
  projectContext: string,
  sharedMemory?: string,
): Promise<string[]> {
  const newAgentIds: string[] = [];

  // Hard cap: 10 agents per project
  const existingCount = await db.agent.count({ where: { projectId } });
  const maxNew = Math.max(0, 10 - existingCount);

  // Create new agents
  for (const directive of directives.newAgents.slice(0, maxNew)) {
    const roleTemplate = AGENT_ROLES.find((r) => r.role === directive.role);
    const systemPrompt = roleTemplate
      ? generateSystemPrompt(
          roleTemplate.systemPromptTemplate,
          projectContext,
          sharedMemory,
        )
      : `You are ${directive.name}. Your role: ${directive.role}.\n\nProject Context:\n${projectContext}`;

    const agent = await db.agent.create({
      data: {
        projectId,
        name: directive.name,
        role: directive.role,
        provider: defaultProvider,
        model: defaultModel,
        systemPrompt,
        color: roleTemplate?.defaultColor ?? "#6366f1",
        positionX: 100 + Math.random() * 400,
        positionY: 100 + Math.random() * 300,
      },
    });

    newAgentIds.push(agent.id);
  }

  // Update instructions on existing agents
  for (const update of directives.instructionUpdates) {
    const agent = await db.agent.findFirst({
      where: { projectId, name: { equals: update.agentName } },
    });
    if (agent) {
      await db.agent.update({
        where: { id: agent.id },
        data: { systemPrompt: update.newInstructions },
      });
    }
  }

  return newAgentIds;
}
