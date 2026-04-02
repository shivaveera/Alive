import type { PrismaClient } from "../../../generated/prisma";

export type ScoreEvent =
  | { type: "task_complete"; responseTimeMs: number }
  | { type: "fast_response" }
  | { type: "slow_response" }
  | { type: "failure" }
  | { type: "quality_bonus"; points: number };

const POINT_VALUES: Record<string, number> = {
  task_complete: 10,
  fast_response: 5,
  slow_response: -2,
  failure: -5,
};

export async function updateAgentScore(
  db: PrismaClient,
  agentId: string,
  event: ScoreEvent,
) {
  const points = event.type === "quality_bonus" ? event.points : (POINT_VALUES[event.type] ?? 0);
  const isComplete = event.type === "task_complete";
  const isFast = event.type === "fast_response" || (event.type === "task_complete" && event.responseTimeMs < 10000);
  const isFail = event.type === "failure";

  const existing = await db.agentScore.findUnique({ where: { agentId } });

  if (existing) {
    const newTotal = existing.totalPoints + points;
    const newCompleted = existing.tasksCompleted + (isComplete ? 1 : 0);
    const newAvg = event.type === "task_complete"
      ? ((existing.avgResponseTime ?? 0) * existing.tasksCompleted + event.responseTimeMs) / newCompleted
      : existing.avgResponseTime;

    await db.agentScore.update({
      where: { agentId },
      data: {
        totalPoints: Math.max(0, newTotal),
        tasksCompleted: newCompleted,
        avgResponseTime: newAvg,
        speedScore: existing.speedScore + (isFast ? 1 : 0),
        reliabilityScore: existing.reliabilityScore + (isFail ? -1 : 0),
        qualityScore: existing.qualityScore + (event.type === "quality_bonus" ? event.points : 0),
      },
    });
  } else {
    await db.agentScore.create({
      data: {
        agentId,
        totalPoints: Math.max(0, points),
        tasksCompleted: isComplete ? 1 : 0,
        avgResponseTime: event.type === "task_complete" ? event.responseTimeMs : null,
        speedScore: isFast ? 1 : 0,
        reliabilityScore: isFail ? -1 : 0,
        qualityScore: event.type === "quality_bonus" ? event.points : 0,
      },
    });
  }
}

export async function getAgentRankings(db: PrismaClient, projectId: string) {
  const agents = await db.agent.findMany({
    where: { projectId },
    include: { score: true },
    orderBy: { createdAt: "asc" },
  });

  return agents
    .map((a) => ({
      agentId: a.id,
      name: a.name,
      role: a.role,
      color: a.color,
      totalPoints: a.score?.totalPoints ?? 0,
      tasksCompleted: a.score?.tasksCompleted ?? 0,
      avgResponseTime: a.score?.avgResponseTime ?? null,
      qualityScore: a.score?.qualityScore ?? 0,
      speedScore: a.score?.speedScore ?? 0,
      reliabilityScore: a.score?.reliabilityScore ?? 0,
    }))
    .sort((a, b) => b.totalPoints - a.totalPoints);
}
