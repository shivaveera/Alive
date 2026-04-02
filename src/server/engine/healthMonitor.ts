import type { PrismaClient } from "../../../generated/prisma";
import { sendMessageToAgent } from "./orchestrator";
import { updateAgentScore } from "./scoring";
import type { ProviderId } from "../providers/registry";

/**
 * Check a single agent's health by sending a minimal ping.
 */
export async function checkAgentHealth(
  db: PrismaClient,
  agent: { id: string; provider: string; model: string; systemPrompt: string },
  apiKey: string,
): Promise<{ isResponsive: boolean; responseTimeMs: number; error?: string }> {
  const start = Date.now();

  try {
    await sendMessageToAgent(
      {
        id: agent.id,
        status: "thinking",
        provider: agent.provider as ProviderId,
        model: agent.model,
        systemPrompt: "You are being health-checked. Reply with exactly: OK",
        apiKey,
      },
      [{ role: "user", content: "Health check. Reply OK." }],
    );

    const responseTimeMs = Date.now() - start;

    await db.agentHealthLog.create({
      data: { agentId: agent.id, isResponsive: true, responseTimeMs, failureCount: 0 },
    });

    // Award speed points if fast
    if (responseTimeMs < 5000) {
      await updateAgentScore(db, agent.id, { type: "fast_response" });
    }

    return { isResponsive: true, responseTimeMs };
  } catch (e) {
    const responseTimeMs = Date.now() - start;
    const error = (e as Error).message;

    // Get previous failure count
    const lastLog = await db.agentHealthLog.findFirst({
      where: { agentId: agent.id },
      orderBy: { createdAt: "desc" },
    });

    const failureCount = (lastLog?.failureCount ?? 0) + 1;

    await db.agentHealthLog.create({
      data: { agentId: agent.id, isResponsive: false, responseTimeMs, failureCount, error },
    });

    await updateAgentScore(db, agent.id, { type: "failure" });

    return { isResponsive: false, responseTimeMs, error };
  }
}

/**
 * Sweep all agents in a project sequentially.
 */
export async function sweepProjectHealth(
  db: PrismaClient,
  projectId: string,
  apiKeys: Record<string, string>,
): Promise<Array<{ agentId: string; name: string; isResponsive: boolean; responseTimeMs: number; error?: string }>> {
  const agents = await db.agent.findMany({ where: { projectId } });
  const results: Array<{ agentId: string; name: string; isResponsive: boolean; responseTimeMs: number; error?: string }> = [];

  for (const agent of agents) {
    const apiKey = apiKeys[agent.provider];
    if (!apiKey) {
      results.push({ agentId: agent.id, name: agent.name, isResponsive: false, responseTimeMs: 0, error: "No API key" });
      continue;
    }

    const result = await checkAgentHealth(db, agent, apiKey);
    results.push({ agentId: agent.id, name: agent.name, ...result });
  }

  return results;
}
