import type { PrismaClient } from "../../../generated/prisma";
import { db } from "../db";
import { getProjectFeatureMap } from "../engine/featureRuntime";
import { loadApiKeysFromDB } from "../lib/apiKeyLoader";
import { startRun } from "./runService";

const HEARTBEAT_TICK_MS = 60_000;
const MAX_RECENT_MESSAGES = 18;
const MAX_OPEN_TASKS = 10;
const MAX_RECENT_RUNS = 3;
/** If a run has been "running" for longer than this, consider it stuck */
const STUCK_RUN_THRESHOLD_MS = 30 * 60_000; // 30 minutes

const globalForHeartbeat = globalThis as typeof globalThis & {
  __aoHeartbeatInterval?: ReturnType<typeof setInterval>;
  __aoHeartbeatPolling?: boolean;
};

export function ensureHeartbeatScheduler(prisma: PrismaClient = db) {
  if (globalForHeartbeat.__aoHeartbeatInterval) {
    return;
  }

  console.log("[heartbeat] Scheduler started — checking every", HEARTBEAT_TICK_MS / 1000, "s");

  globalForHeartbeat.__aoHeartbeatInterval = setInterval(() => {
    void pollDueHeartbeats(prisma);
  }, HEARTBEAT_TICK_MS);

  // Run immediately on first call
  void pollDueHeartbeats(prisma);
}

async function pollDueHeartbeats(prisma: PrismaClient) {
  if (globalForHeartbeat.__aoHeartbeatPolling) {
    return;
  }

  globalForHeartbeat.__aoHeartbeatPolling = true;

  try {
    // First, recover any stuck runs across all projects
    await recoverStuckRuns(prisma);

    const projects = await prisma.project.findMany({
      where: {
        heartbeatEnabled: true,
        teamLeadAgentId: { not: null },
      },
      select: {
        id: true,
        name: true,
        lastHeartbeatAt: true,
        heartbeatIntervalMinutes: true,
        createdAt: true,
      },
      orderBy: { updatedAt: "desc" },
    });

    for (const project of projects) {
      const intervalMs = (project.heartbeatIntervalMinutes || 30) * 60_000;
      const dueAt = project.lastHeartbeatAt
        ? project.lastHeartbeatAt.getTime() + intervalMs
        : project.createdAt.getTime() + intervalMs;

      if (Date.now() < dueAt) {
        continue;
      }

      try {
        const result = await triggerProjectHeartbeat(prisma, project.id, { manual: false });
        if (result.triggered) {
          console.log(`[heartbeat] Triggered for project "${project.name}" — run ${result.runId}`);
        }
      } catch (error) {
        console.warn("[heartbeat] Failed to trigger project heartbeat", {
          projectId: project.id,
          projectName: project.name,
          error: error instanceof Error ? error.message : error,
        });
      }
    }
  } catch (error) {
    console.error("[heartbeat] Poll loop error:", error instanceof Error ? error.message : error);
  } finally {
    globalForHeartbeat.__aoHeartbeatPolling = false;
  }
}

/**
 * Find runs that have been in "running" status for too long and mark them as failed.
 * This prevents the heartbeat from being permanently blocked by a stuck run.
 */
async function recoverStuckRuns(prisma: PrismaClient) {
  const cutoff = new Date(Date.now() - STUCK_RUN_THRESHOLD_MS);

  const stuckRuns = await prisma.orchestrationRun.findMany({
    where: {
      status: "running",
      startedAt: { lt: cutoff },
    },
    select: {
      id: true,
      projectId: true,
      coordinatorAgentId: true,
      startedAt: true,
    },
  });

  for (const run of stuckRuns) {
    const durationMin = Math.round((Date.now() - (run.startedAt?.getTime() ?? 0)) / 60_000);
    console.warn(`[heartbeat] Recovering stuck run ${run.id} (running for ${durationMin} min)`);

    await prisma.orchestrationRun.update({
      where: { id: run.id },
      data: {
        status: "failed",
        phase: "failed",
        error: `Run was stuck in "running" state for ${durationMin} minutes and was auto-recovered by the heartbeat scheduler.`,
        completedAt: new Date(),
      },
    });

    // Also fail any in-progress tasks for this run
    await prisma.agentTask.updateMany({
      where: { runId: run.id, status: "in-progress" },
      data: {
        status: "failed",
        result: "Parent run was auto-recovered from stuck state.",
        completedAt: new Date(),
      },
    });

    // Mark any running sessions as idle
    await prisma.agentSession.updateMany({
      where: { runId: run.id, status: "running" },
      data: {
        status: "idle",
        lastError: "Session was auto-recovered from stuck state.",
      },
    });

    // Log a run event for visibility
    try {
      await prisma.runEvent.create({
        data: {
          runId: run.id,
          agentId: run.coordinatorAgentId,
          type: "run.error",
          title: "Auto-recovered stuck run",
          content: `Run was stuck in "running" for ${durationMin} minutes and was automatically marked as failed.`,
          payload: JSON.stringify({ autoRecovered: true, stuckDurationMinutes: durationMin }),
        },
      });
    } catch {
      // Event creation is best-effort
    }
  }

  if (stuckRuns.length > 0) {
    console.log(`[heartbeat] Recovered ${stuckRuns.length} stuck run(s)`);
  }
}

export async function triggerProjectHeartbeat(
  prisma: PrismaClient,
  projectId: string,
  options: { manual?: boolean } = {},
) {
  const project = await prisma.project.findUniqueOrThrow({
    where: { id: projectId },
    include: {
      agents: { orderBy: { createdAt: "asc" } },
      teamLead: { select: { id: true, name: true, provider: true } },
      runs: {
        where: { status: "running" },
        select: { id: true },
      },
    },
  });

  if (!options.manual && !project.heartbeatEnabled) {
    return { triggered: false, reason: "Heartbeat is disabled for this project." };
  }

  // Automatic (non-manual) heartbeat runs require the "autonomous-mode" feature flag.
  // This prevents unintended background agent activity on projects that haven't explicitly
  // opted in. Manual triggers (e.g. from the UI) bypass this check so operators can always
  // fire a one-off heartbeat regardless of feature state.
  if (!options.manual) {
    const features = await getProjectFeatureMap(prisma, projectId);
    if (!features["autonomous-mode"]) {
      return { triggered: false, reason: "Autonomous mode is disabled for this project." };
    }
  }

  if (project.runs.length > 0) {
    return { triggered: false, reason: "A run is already in progress." };
  }

  const lead = project.agents.find((agent) => agent.id === project.teamLeadAgentId);
  if (!lead) {
    return { triggered: false, reason: "Assign a team lead before starting heartbeats." };
  }

  const [recentMessages, openTasks, recentRuns, apiKeys] = await Promise.all([
    prisma.message.findMany({
      where: {
        conversation: {
          is: { projectId },
        },
      },
      orderBy: { createdAt: "desc" },
      take: MAX_RECENT_MESSAGES,
      include: {
        senderAgent: { select: { name: true, role: true } },
        targetAgent: { select: { name: true } },
      },
    }),
    prisma.agentTask.findMany({
      where: {
        projectId,
        status: { in: ["pending", "in-progress", "review-needed"] },
      },
      include: {
        agent: { select: { name: true, role: true } },
      },
      orderBy: [{ priority: "desc" }, { updatedAt: "desc" }],
      take: MAX_OPEN_TASKS,
    }),
    prisma.orchestrationRun.findMany({
      where: { projectId },
      select: {
        title: true,
        status: true,
        summary: true,
        error: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: MAX_RECENT_RUNS,
    }),
    loadApiKeysFromDB(prisma),
  ]);

  if (
    !options.manual &&
    !project.context?.trim() &&
    !project.sharedMemory?.trim() &&
    recentMessages.length === 0 &&
    openTasks.length === 0 &&
    recentRuns.length === 0
  ) {
    return { triggered: false, reason: "No project activity to review yet." };
  }

  const leadKey = apiKeys[lead.provider];
  if (!leadKey) {
    return {
      triggered: false,
      reason: `Missing API key for the team lead provider "${lead.provider}".`,
    };
  }

  const prompt = buildHeartbeatPrompt({
    projectName: project.name,
    projectContext: project.context,
    sharedMemory: project.sharedMemory,
    team: project.agents.map((agent) => ({
      name: agent.name,
      role: agent.role,
    })),
    recentMessages,
    openTasks,
    recentRuns,
  });

  const run = await startRun(prisma, {
    projectId,
    prompt,
    title: options.manual ? "Manual heartbeat" : "Scheduled heartbeat",
    initialAgentIds: project.agents.map((agent) => agent.id),
    apiKeys,
    mode: "heartbeat",
  });

  await prisma.project.update({
    where: { id: projectId },
    data: { lastHeartbeatAt: new Date() },
  });

  return { triggered: true, runId: run.id };
}

function buildHeartbeatPrompt(input: {
  projectName: string;
  projectContext?: string | null;
  sharedMemory?: string | null;
  team: Array<{ name: string; role: string }>;
  recentMessages: Array<{
    senderType: string;
    content: string;
    createdAt: Date;
    senderAgent: { name: string; role: string } | null;
    targetAgent: { name: string } | null;
  }>;
  openTasks: Array<{
    title: string;
    description: string | null;
    status: string;
    priority: number;
    agent: { name: string; role: string };
  }>;
  recentRuns: Array<{
    title: string | null;
    status: string;
    summary: string | null;
    error: string | null;
    createdAt: Date;
  }>;
}) {
  const teamList = input.team
    .map((agent) => `- ${agent.name} (${agent.role})`)
    .join("\n");

  const messageList =
    input.recentMessages.length > 0
      ? [...input.recentMessages]
          .reverse()
          .map((message) => {
            const speaker =
              message.senderType === "user"
                ? "User"
                : `${message.senderAgent?.name ?? "Agent"} (${message.senderAgent?.role ?? "unknown"})`;
            const target = message.targetAgent?.name
              ? ` -> ${message.targetAgent.name}`
              : "";
            const compact = message.content.replace(/\s+/g, " ").trim().slice(0, 240);
            return `- ${speaker}${target}: ${compact}`;
          })
          .join("\n")
      : "- No recent chat captured yet.";

  const taskList =
    input.openTasks.length > 0
      ? input.openTasks
          .map((task) => {
            const details = task.description?.trim()
              ? ` | ${task.description.trim().slice(0, 180)}`
              : "";
            return `- [${task.status}] P${task.priority} ${task.agent.name}: ${task.title}${details}`;
          })
          .join("\n")
      : "- No open tasks right now.";

  const runList =
    input.recentRuns.length > 0
      ? input.recentRuns
          .map((run) => {
            const summary = run.summary?.trim() || run.error?.trim() || "No summary";
            const title = run.title?.trim() || "Untitled run";
            return `- ${title} (${run.status}): ${summary.slice(0, 180)}`;
          })
          .join("\n")
      : "- No recent runs yet.";

  return `This is the scheduled 30-minute heartbeat for project "${input.projectName}".

Act as the designated team lead. Review the compacted state below, decide what work should happen next, and trigger only the agents that are actually needed.

If there is no meaningful work to do right now, say that clearly and return an empty delegations array.

Return:
1. A short heartbeat assessment
2. A \`\`\`json block with:
{
  "delegations": [
    { "agentName": "<exact name>", "task": "<specific next action>" }
  ]
}

Use exact agent names from this team:
${teamList || "- No agents available."}

PROJECT CONTEXT:
${input.projectContext?.trim() || "No project context provided."}

SHARED PROJECT MEMORY:
${input.sharedMemory?.trim() || "No shared memory recorded yet."}

OPEN TASKS:
${taskList}

RECENT CHAT:
${messageList}

RECENT RUNS:
${runList}`;
}
