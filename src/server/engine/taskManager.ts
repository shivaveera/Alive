import type { PrismaClient } from "../../../generated/prisma";

interface TaskDirective {
  action: "add" | "complete" | "update";
  title: string;
  description?: string;
  priority?: number;
  result?: string;
}

/**
 * Parse task directives from agent response content.
 * Agents can include a ```json block with { "tasks": [...] }
 */
export function parseTaskDirectives(content: string): TaskDirective[] {
  const directives: TaskDirective[] = [];

  try {
    const jsonMatches = content.matchAll(/```json\s*([\s\S]*?)```/g);
    for (const match of jsonMatches) {
      const parsed = JSON.parse(match[1]!) as Record<string, unknown>;

      if (Array.isArray(parsed.tasks)) {
        for (const task of parsed.tasks) {
          if (task.action && task.title) {
            directives.push({
              action: task.action as "add" | "complete" | "update",
              title: task.title as string,
              description: task.description as string | undefined,
              priority: task.priority as number | undefined,
              result: task.result as string | undefined,
            });
          }
        }
      }
    }
  } catch {
    // No valid task directives
  }

  return directives;
}

/**
 * Execute task updates from agent directives.
 */
export async function executeTaskDirectives(
  db: PrismaClient,
  agentId: string,
  projectId: string,
  directives: TaskDirective[],
) {
  for (const directive of directives) {
    switch (directive.action) {
      case "add":
        await db.agentTask.create({
          data: {
            agentId,
            projectId,
            title: directive.title,
            description: directive.description,
            priority: directive.priority ?? 0,
          },
        });
        break;

      case "complete": {
        const task = await db.agentTask.findFirst({
          where: { agentId, title: directive.title, status: { not: "done" } },
        });
        if (task) {
          await db.agentTask.update({
            where: { id: task.id },
            data: { status: "done", result: directive.result, completedAt: new Date() },
          });
        }
        break;
      }

      case "update": {
        const existing = await db.agentTask.findFirst({
          where: { agentId, title: directive.title },
        });
        if (existing) {
          await db.agentTask.update({
            where: { id: existing.id },
            data: {
              status: "in-progress",
              description: directive.description ?? existing.description,
              priority: directive.priority ?? existing.priority,
            },
          });
        }
        break;
      }
    }
  }
}

/**
 * Get an agent's current tasks for prompt injection.
 */
export async function getAgentTasksForPrompt(db: PrismaClient, agentId: string) {
  return db.agentTask.findMany({
    where: { agentId, status: { not: "done" } },
    orderBy: { priority: "desc" },
    take: 10,
  });
}
