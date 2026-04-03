import type { PrismaClient } from "../../../generated/prisma";
import { saveArtifactsFromMessage } from "./artifactService";
import { updateAgentScore } from "./scoring";
import { executeCoordinatorDirectives, parseCoordinatorDirectives } from "./coordinatorAI";
import { executeTaskDirectives, parseTaskDirectives } from "./taskManager";

interface PersistAgentResponseInput {
  db: PrismaClient;
  projectId: string;
  conversationId: string;
  agentId: string;
  content: string;
  metadata?: string;
  targetAgentId?: string;
  responseTimeMs?: number;
}

export async function touchConversation(
  db: PrismaClient,
  conversationId: string,
) {
  await db.conversation.update({
    where: { id: conversationId },
    data: { updatedAt: new Date() },
  });
}

export async function persistAgentResponse({
  db,
  projectId,
  conversationId,
  agentId,
  content,
  metadata,
  targetAgentId,
  responseTimeMs,
}: PersistAgentResponseInput) {
  const [agent, project] = await Promise.all([
    db.agent.findUniqueOrThrow({ where: { id: agentId } }),
    db.project.findUniqueOrThrow({ where: { id: projectId } }),
  ]);

  const message = await db.message.create({
    data: {
      conversationId,
      senderType: "agent",
      senderAgentId: agentId,
      targetAgentId,
      content,
      role: "assistant",
      metadata,
    },
  });

  await touchConversation(db, conversationId);
  await saveArtifactsFromMessage(db, projectId, agentId, message.id, content);

  const taskDirectives = parseTaskDirectives(content);
  if (taskDirectives.length > 0) {
    await executeTaskDirectives(db, agentId, projectId, taskDirectives);
  }

  let createdAgentIds: string[] = [];
  const coordinatorDirectives = parseCoordinatorDirectives(content);
  if (
    coordinatorDirectives.newAgents.length > 0 ||
    coordinatorDirectives.instructionUpdates.length > 0
  ) {
    createdAgentIds = await executeCoordinatorDirectives(
      db,
      projectId,
      coordinatorDirectives,
      agent.provider,
      agent.model,
      project.context ?? "",
      project.sharedMemory ?? "",
    );
  }

  if (typeof responseTimeMs === "number") {
    await updateAgentScore(db, agentId, {
      type: "task_complete",
      responseTimeMs,
    });
  }

  return { message, createdAgentIds };
}
