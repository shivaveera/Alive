import type { PrismaClient } from "../../../generated/prisma";

interface RunFilterInput {
  runId: string;
  agentId?: string;
  sessionId?: string;
  status?: string;
}

export async function listRunFileChanges(
  db: PrismaClient,
  input: RunFilterInput,
) {
  return db.fileChange.findMany({
    where: {
      runId: input.runId,
      ...(input.agentId ? { agentId: input.agentId } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      ...(input.status ? { status: input.status } : {}),
    },
    include: {
      agent: {
        select: { id: true, name: true, role: true, color: true },
      },
      session: {
        select: { id: true, status: true, latestTask: true, lastChangedFile: true },
      },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

export async function listRunTests(
  db: PrismaClient,
  input: RunFilterInput,
) {
  return db.testExecution.findMany({
    where: {
      runId: input.runId,
      ...(input.agentId ? { agentId: input.agentId } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      ...(input.status ? { status: input.status } : {}),
    },
    include: {
      agent: {
        select: { id: true, name: true, role: true, color: true },
      },
      session: {
        select: { id: true, status: true, latestTask: true, lastChangedFile: true },
      },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

export async function listRunTasks(
  db: PrismaClient,
  input: Omit<RunFilterInput, "status"> & { status?: string },
) {
  return db.agentTask.findMany({
    where: {
      runId: input.runId,
      ...(input.agentId ? { agentId: input.agentId } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      ...(input.status ? { status: input.status } : {}),
    },
    include: {
      agent: {
        select: { id: true, name: true, role: true, color: true },
      },
      session: {
        select: { id: true, status: true, latestTask: true, lastChangedFile: true },
      },
    },
    orderBy: [{ status: "asc" }, { priority: "desc" }, { updatedAt: "desc" }],
  });
}
