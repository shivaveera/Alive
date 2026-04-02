import type { PrismaClient } from "../../../generated/prisma";

export interface RunEventRecord {
  id: string;
  runId: string;
  agentId: string | null;
  sessionId: string | null;
  type: string;
  title: string | null;
  content: string | null;
  payload: Record<string, unknown> | null;
  createdAt: Date;
}

export async function appendRunEvent(
  db: PrismaClient,
  input: {
    runId: string;
    agentId?: string;
    sessionId?: string;
    type: string;
    title?: string;
    content?: string;
    payload?: Record<string, unknown>;
  },
) {
  return db.runEvent.create({
    data: {
      runId: input.runId,
      agentId: input.agentId,
      sessionId: input.sessionId,
      type: input.type,
      title: input.title,
      content: input.content,
      payload: input.payload ? JSON.stringify(input.payload) : null,
    },
  });
}

export function normalizeRunEvent(
  event: {
    id: string;
    runId: string;
    agentId: string | null;
    sessionId: string | null;
    type: string;
    title: string | null;
    content: string | null;
    payload: string | null;
    createdAt: Date;
  },
): RunEventRecord {
  return {
    ...event,
    payload: parseEventPayload(event.payload),
  };
}

function parseEventPayload(payload: string | null) {
  if (!payload) return null;

  try {
    return JSON.parse(payload) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function listRunEvents(
  db: PrismaClient,
  runId: string,
  lastSeenId?: string | null,
) {
  if (!lastSeenId) {
    return getEvents(db, runId);
  }

  const anchor = await db.runEvent.findUnique({
    where: { id: lastSeenId },
    select: { createdAt: true, id: true },
  });

  if (!anchor) {
    return getEvents(db, runId);
  }

  const events = await db.runEvent.findMany({
    where: {
      runId,
      OR: [
        { createdAt: { gt: anchor.createdAt } },
        {
          createdAt: anchor.createdAt,
          id: { gt: anchor.id },
        },
      ],
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 200,
  });

  return events.map(normalizeRunEvent);
}

async function getEvents(db: PrismaClient, runId: string) {
  const events = await db.runEvent.findMany({
    where: { runId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 200,
  });

  return events.map(normalizeRunEvent);
}
