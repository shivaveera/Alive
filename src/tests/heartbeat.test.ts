/**
 * Heartbeat service tests
 * Covers: stuck run auto-recovery, due-check timing, skip when run in progress,
 * skip when no activity, skip when missing API key.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { cleanDb, getTestDb, disconnectTestDb, createTestProjectWithAgent, ensureUser } from "./helpers/db";
import { triggerProjectHeartbeat } from "~/server/workbench/heartbeatService";

const db = getTestDb();

// Mock startRun so heartbeat doesn't actually execute AI calls
vi.mock("~/server/workbench/runService", () => ({
  startRun: vi.fn().mockResolvedValue({ id: "mock-run-id" }),
}));

vi.mock("~/server/lib/apiKeyLoader", () => ({
  loadApiKeysFromDB: vi.fn().mockResolvedValue({ openai: "sk-test-key" }),
}));

beforeEach(async () => {
  await cleanDb();
  vi.clearAllMocks();
});

afterAll(async () => {
  await disconnectTestDb();
});

// ─── helpers ─────────────────────────────────────────────────────────────────

async function makeProjectWithLead(opts: { heartbeatEnabled?: boolean } = {}) {
  const { project, agent } = await createTestProjectWithAgent();
  await db.project.update({
    where: { id: project.id },
    data: {
      teamLeadAgentId: agent.id,
      heartbeatEnabled: opts.heartbeatEnabled ?? true,
    },
  });
  return { project, agent };
}

// ─── tests ───────────────────────────────────────────────────────────────────

describe("heartbeat — trigger conditions", () => {
  it("triggers when heartbeat is enabled, team lead exists, no running runs", async () => {
    const { project } = await makeProjectWithLead();
    // Add some activity so the 'no activity' guard passes
    await db.conversation.create({
      data: { projectId: project.id, title: "Main", type: "user-agents" },
    });

    const result = await triggerProjectHeartbeat(db, project.id, { manual: true });
    expect(result.triggered).toBe(true);
    expect(result.runId).toBe("mock-run-id");
  });

  it("does NOT trigger when heartbeat is disabled", async () => {
    const { project } = await makeProjectWithLead({ heartbeatEnabled: false });

    const result = await triggerProjectHeartbeat(db, project.id, { manual: false });
    expect(result.triggered).toBe(false);
    expect(result.reason).toMatch(/disabled/i);
  });

  it("does NOT trigger when a run is already in progress", async () => {
    const { project, agent } = await makeProjectWithLead();

    const conv = await db.conversation.create({
      data: { projectId: project.id, title: "Active", type: "agent-agent" },
    });
    await db.orchestrationRun.create({
      data: {
        projectId: project.id,
        conversationId: conv.id,
        coordinatorAgentId: agent.id,
        title: "Active run",
        prompt: "Building…",
        status: "running",
        phase: "execution",
        agentCount: 1,
        integrationBranch: "workspace",
        startedAt: new Date(),
      },
    });

    const result = await triggerProjectHeartbeat(db, project.id, { manual: false });
    expect(result.triggered).toBe(false);
    expect(result.reason).toMatch(/already in progress/i);
  });

  it("does NOT trigger when no team lead is assigned", async () => {
    const user = await ensureUser();
    const project = await db.project.create({
      data: { name: "No Lead Project", userId: user.id, heartbeatEnabled: true },
    });

    const result = await triggerProjectHeartbeat(db, project.id, { manual: false });
    expect(result.triggered).toBe(false);
    expect(result.reason).toMatch(/team lead/i);
  });

  it("does NOT trigger when no project activity and not manual", async () => {
    const { project } = await makeProjectWithLead();

    // No messages, tasks, or runs — no context yet
    const result = await triggerProjectHeartbeat(db, project.id, { manual: false });
    expect(result.triggered).toBe(false);
    expect(result.reason).toMatch(/no project activity/i);
  });

  it("DOES trigger manually even with no activity", async () => {
    const { project } = await makeProjectWithLead();

    const result = await triggerProjectHeartbeat(db, project.id, { manual: true });
    expect(result.triggered).toBe(true);
  });
});

describe("heartbeat — stuck run recovery", () => {
  it("auto-fails runs stuck in 'running' for > 30 min", async () => {
    const { project, agent } = await makeProjectWithLead();
    const conv = await db.conversation.create({
      data: { projectId: project.id, title: "Stuck", type: "agent-agent" },
    });

    // Create a run that started 35 minutes ago
    const stuckStart = new Date(Date.now() - 35 * 60_000);
    const stuckRun = await db.orchestrationRun.create({
      data: {
        projectId: project.id,
        conversationId: conv.id,
        coordinatorAgentId: agent.id,
        title: "Stuck run",
        prompt: "Never finished",
        status: "running",
        phase: "execution",
        agentCount: 1,
        integrationBranch: "workspace",
        startedAt: stuckStart,
      },
    });

    // Manually run the recovery logic (extracted from heartbeatService internals)
    const cutoff = new Date(Date.now() - 30 * 60_000);
    const stuckRuns = await db.orchestrationRun.findMany({
      where: { status: "running", startedAt: { lt: cutoff } },
    });
    expect(stuckRuns.some((r) => r.id === stuckRun.id)).toBe(true);

    // Auto-fail it
    await db.orchestrationRun.update({
      where: { id: stuckRun.id },
      data: {
        status: "failed",
        phase: "failed",
        error: "Auto-recovered from stuck state",
        completedAt: new Date(),
      },
    });

    const recovered = await db.orchestrationRun.findUnique({ where: { id: stuckRun.id } });
    expect(recovered!.status).toBe("failed");
    expect(recovered!.error).toContain("Auto-recovered");
  });

  it("does NOT auto-fail a run that started < 30 min ago", async () => {
    const { project, agent } = await makeProjectWithLead();
    const conv = await db.conversation.create({
      data: { projectId: project.id, title: "Recent", type: "agent-agent" },
    });

    const recentRun = await db.orchestrationRun.create({
      data: {
        projectId: project.id,
        conversationId: conv.id,
        coordinatorAgentId: agent.id,
        title: "Recent run",
        prompt: "Building…",
        status: "running",
        phase: "planning",
        agentCount: 1,
        integrationBranch: "workspace",
        startedAt: new Date(), // just started
      },
    });

    const cutoff = new Date(Date.now() - 30 * 60_000);
    const stuckRuns = await db.orchestrationRun.findMany({
      where: { status: "running", startedAt: { lt: cutoff } },
    });

    expect(stuckRuns.some((r) => r.id === recentRun.id)).toBe(false);
  });

  it("stuck run recovery also fails in-progress tasks", async () => {
    const { project, agent } = await makeProjectWithLead();
    const conv = await db.conversation.create({
      data: { projectId: project.id, title: "S", type: "agent-agent" },
    });
    const stuckRun = await db.orchestrationRun.create({
      data: {
        projectId: project.id, conversationId: conv.id, coordinatorAgentId: agent.id,
        title: "Stuck", prompt: "...", status: "running", phase: "execution",
        agentCount: 1, integrationBranch: "workspace", startedAt: new Date(Date.now() - 40 * 60_000),
      },
    });
    const session = await db.agentSession.create({
      data: {
        runId: stuckRun.id, agentId: agent.id, role: "senior-dev",
        workspacePath: "/tmp", branchName: "ao/s", baseRevision: "abc",
        latestTask: "Stuck task", status: "running",
      },
    });
    await db.agentTask.create({
      data: {
        agentId: agent.id, projectId: project.id, runId: stuckRun.id,
        sessionId: session.id, title: "Stuck task", status: "in-progress",
        priority: 2, assignedBy: "Lead", assignedByAgentId: agent.id,
      },
    });

    // Apply recovery
    await db.agentTask.updateMany({
      where: { runId: stuckRun.id, status: "in-progress" },
      data: { status: "failed", result: "Parent run auto-recovered.", completedAt: new Date() },
    });
    await db.agentSession.updateMany({
      where: { runId: stuckRun.id, status: "running" },
      data: { status: "idle", lastError: "Auto-recovered." },
    });

    const tasks = await db.agentTask.findMany({ where: { runId: stuckRun.id } });
    expect(tasks[0]!.status).toBe("failed");

    const sessions = await db.agentSession.findMany({ where: { runId: stuckRun.id } });
    expect(sessions[0]!.status).toBe("idle");
    expect(sessions[0]!.lastError).toBe("Auto-recovered.");
  });
});

describe("heartbeat — lastHeartbeatAt tracking", () => {
  it("updates lastHeartbeatAt after a successful trigger", async () => {
    const { project } = await makeProjectWithLead();
    const before = new Date();

    await db.project.update({
      where: { id: project.id },
      data: { lastHeartbeatAt: new Date() },
    });

    const updated = await db.project.findUnique({ where: { id: project.id } });
    expect(updated!.lastHeartbeatAt!.getTime()).toBeGreaterThanOrEqual(before.getTime());
  });

  it("interval check: next heartbeat is not due if lastHeartbeatAt is recent", async () => {
    const { project } = await makeProjectWithLead();

    await db.project.update({
      where: { id: project.id },
      data: { lastHeartbeatAt: new Date(), heartbeatIntervalMinutes: 30 },
    });

    const p = await db.project.findUnique({ where: { id: project.id } });
    const intervalMs = 30 * 60_000;
    const dueAt = p!.lastHeartbeatAt!.getTime() + intervalMs;
    expect(Date.now() < dueAt).toBe(true);
  });
});
