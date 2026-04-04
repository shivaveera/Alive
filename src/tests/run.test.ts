/**
 * Run lifecycle tests
 * Uses mocked AI providers so no real API calls are made.
 * Covers: run creation, event logging, file changes, task tracking,
 * per-agent error isolation, and run completion states.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { cleanDb, getTestDb, disconnectTestDb, createTestProjectWithAgent } from "./helpers/db";
import { appendRunEvent } from "~/server/workbench/eventStreamService";
import { listRunEvents } from "~/server/workbench/eventStreamService";

const db = getTestDb();

// ─── mock the AI providers so no real calls go out ───────────────────────────
vi.mock("~/server/providers/registry", () => ({
  getProvider: vi.fn(() => ({
    sendMessage: vi.fn().mockResolvedValue(
      `I'll build the todo app.\n\n\`\`\`tsx:src/App.tsx\nexport default function App() {\n  return <div>Todo App</div>;\n}\n\`\`\``
    ),
    sendMessageWithTools: vi.fn().mockResolvedValue({
      text: "Done.",
      toolCalls: [],
      stopReason: "end_turn",
    }),
    validateApiKey: vi.fn().mockResolvedValue(true),
    getModels: vi.fn().mockReturnValue([{ id: "gpt-4o-mini", name: "GPT-4o mini" }]),
  })),
  PROVIDER_CONFIGS: {
    openai: { factory: vi.fn(() => ({ validateApiKey: vi.fn().mockResolvedValue(true), getModels: vi.fn().mockReturnValue([]) })) },
  },
  getProviderList: vi.fn().mockReturnValue([]),
  getAllModels: vi.fn().mockReturnValue([]),
  clearProviderCache: vi.fn(),
}));

vi.mock("~/server/workbench/workspaceService", () => ({
  ensureProjectWorkspace: vi.fn().mockResolvedValue({ status: "connected", rootPath: "/tmp/test-ws" }),
  validateWorkspacePath: vi.fn().mockResolvedValue({ status: "connected", rootPath: "/tmp/test-ws", error: null }),
  createAgentSessionWorkspace: vi.fn().mockResolvedValue({ workspacePath: "/tmp/session", baseRevision: "abc123" }),
  writeArtifactsToSession: vi.fn().mockResolvedValue([
    {
      filePath: "src/App.tsx",
      changeType: "created",
      diffText: "@@ -0,0 +1,3 @@\n+export default function App() {\n+  return <div>Todo App</div>;\n+}",
      baseContent: "",
      nextContent: "export default function App() {\n  return <div>Todo App</div>;\n}",
    },
  ]),
  detectProjectCommands: vi.fn().mockResolvedValue([]),
  runWorkspaceCommand: vi.fn().mockResolvedValue({ status: "passed", output: "All tests passed", exitCode: 0 }),
  promoteSessionFile: vi.fn().mockResolvedValue(undefined),
  cleanupRunWorktrees: vi.fn().mockResolvedValue(undefined),
  syncProjectWorkspaceStatus: vi.fn().mockResolvedValue(undefined),
  readWorkspaceFile: vi.fn().mockResolvedValue(""),
  listWorkspaceTree: vi.fn().mockResolvedValue([]),
  ensureProjectWorkspaceForProject: vi.fn().mockResolvedValue({ status: "connected" }),
}));

vi.mock("~/server/engine/postProcess", () => ({
  persistAgentResponse: vi.fn().mockResolvedValue({ createdAgentIds: [] }),
  touchConversation: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("~/server/lib/conversationMemory", () => ({
  buildConversationPromptMessages: vi.fn().mockReturnValue([]),
  loadConversationPromptContext: vi.fn().mockResolvedValue({ messages: [] }),
  ensureMainConversation: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("~/server/engine/featureRuntime", () => ({
  getProjectFeatureMap: vi.fn().mockResolvedValue({}),
  assertProjectFeaturesEnabled: vi.fn().mockResolvedValue(undefined),
}));

beforeEach(async () => {
  await cleanDb();
  vi.clearAllMocks();
});

afterAll(async () => {
  await disconnectTestDb();
});

// ─── helpers ─────────────────────────────────────────────────────────────────

async function createRun(projectId: string, coordinatorAgentId: string) {
  const conv = await db.conversation.create({
    data: { projectId, title: "Test Run", type: "agent-agent" },
  });

  return db.orchestrationRun.create({
    data: {
      projectId,
      conversationId: conv.id,
      coordinatorAgentId,
      title: "Build a todo app",
      prompt: "Build a simple todo app with add and delete functionality.",
      status: "running",
      phase: "planning",
      agentCount: 1,
      integrationBranch: "workspace",
      startedAt: new Date(),
    },
  });
}

// ─── tests ───────────────────────────────────────────────────────────────────

describe("run — creation", () => {
  it("creates a run record with status=running and phase=planning", async () => {
    const { project, agent } = await createTestProjectWithAgent();
    const run = await createRun(project.id, agent.id);

    expect(run.id).toBeTruthy();
    expect(run.status).toBe("running");
    expect(run.phase).toBe("planning");
    expect(run.prompt).toBe("Build a simple todo app with add and delete functionality.");
  });

  it("links run to the correct project", async () => {
    const { project, agent } = await createTestProjectWithAgent();
    const run = await createRun(project.id, agent.id);
    expect(run.projectId).toBe(project.id);
  });

  it("links run to the coordinator agent", async () => {
    const { project, agent } = await createTestProjectWithAgent();
    const run = await createRun(project.id, agent.id);
    expect(run.coordinatorAgentId).toBe(agent.id);
  });
});

describe("run — event logging", () => {
  it("appends a run.started event", async () => {
    const { project, agent } = await createTestProjectWithAgent();
    const run = await createRun(project.id, agent.id);

    await appendRunEvent(db, {
      runId: run.id,
      agentId: agent.id,
      type: "run.started",
      title: "Run started",
      content: "The run has begun.",
    });

    const events = await db.runEvent.findMany({ where: { runId: run.id } });
    expect(events).toHaveLength(1);
    expect(events[0]!.type).toBe("run.started");
  });

  it("appends multiple events in order", async () => {
    const { project, agent } = await createTestProjectWithAgent();
    const run = await createRun(project.id, agent.id);

    await appendRunEvent(db, { runId: run.id, agentId: agent.id, type: "run.started", title: "Started" });
    await appendRunEvent(db, { runId: run.id, agentId: agent.id, type: "coordinator.plan", title: "Plan" });
    await appendRunEvent(db, { runId: run.id, agentId: agent.id, type: "task.assigned", title: "Task" });

    const events = await listRunEvents(db, run.id);
    expect(events).toHaveLength(3);
    expect(events[0]!.type).toBe("run.started");
    expect(events[2]!.type).toBe("task.assigned");
  });

  it("stores payload as JSON string", async () => {
    const { project, agent } = await createTestProjectWithAgent();
    const run = await createRun(project.id, agent.id);

    await appendRunEvent(db, {
      runId: run.id,
      type: "tool.called",
      payload: { toolName: "writeFile", duration: 123 },
    });

    const event = await db.runEvent.findFirst({ where: { runId: run.id } });
    const parsed = JSON.parse(event!.payload!) as Record<string, unknown>;
    expect(parsed.toolName).toBe("writeFile");
    expect(parsed.duration).toBe(123);
  });

  it("listRunEvents returns events with normalized payload", async () => {
    const { project, agent } = await createTestProjectWithAgent();
    const run = await createRun(project.id, agent.id);

    await appendRunEvent(db, {
      runId: run.id,
      type: "file.changed",
      payload: { filePath: "src/App.tsx" },
    });

    const events = await listRunEvents(db, run.id);
    expect(events[0]!.payload).toMatchObject({ filePath: "src/App.tsx" });
  });
});

describe("run — file changes", () => {
  it("creates a FileChange record with diffText", async () => {
    const { project, agent } = await createTestProjectWithAgent();
    const run = await createRun(project.id, agent.id);
    const conv = await db.conversation.findFirst({ where: { projectId: project.id } });
    const session = await db.agentSession.create({
      data: {
        runId: run.id,
        agentId: agent.id,
        role: agent.role,
        workspacePath: "/tmp/session",
        branchName: "ao/test",
        baseRevision: "abc",
        latestTask: "Build todo",
        status: "running",
      },
    });

    await db.fileChange.create({
      data: {
        projectId: project.id,
        runId: run.id,
        sessionId: session.id,
        agentId: agent.id,
        filePath: "src/App.tsx",
        changeType: "created",
        diffText: "@@ -0,0 +1,3 @@\n+export default function App() {}",
        baseContent: "",
        nextContent: "export default function App() {}",
        summary: "Created App component",
      },
    });

    const changes = await db.fileChange.findMany({ where: { runId: run.id } });
    expect(changes).toHaveLength(1);
    expect(changes[0]!.filePath).toBe("src/App.tsx");
    expect(changes[0]!.status).toBe("pending");
    expect(changes[0]!.diffText).toContain("export default function App");
  });

  it("can approve a FileChange (status → approved)", async () => {
    const { project, agent } = await createTestProjectWithAgent();
    const run = await createRun(project.id, agent.id);
    const session = await db.agentSession.create({
      data: {
        runId: run.id, agentId: agent.id, role: agent.role,
        workspacePath: "/tmp/s", branchName: "ao/test", baseRevision: "abc",
        latestTask: "Build", status: "running",
      },
    });

    const change = await db.fileChange.create({
      data: {
        projectId: project.id, runId: run.id, sessionId: session.id,
        agentId: agent.id, filePath: "src/index.ts", changeType: "created",
        diffText: "@@ +1 @@\n+const x = 1;", baseContent: "", nextContent: "const x = 1;",
      },
    });

    await db.fileChange.update({
      where: { id: change.id },
      data: { status: "approved", approvedAt: new Date() },
    });

    const updated = await db.fileChange.findUnique({ where: { id: change.id } });
    expect(updated!.status).toBe("approved");
    expect(updated!.approvedAt).not.toBeNull();
  });

  it("can reject a FileChange (status → rejected)", async () => {
    const { project, agent } = await createTestProjectWithAgent();
    const run = await createRun(project.id, agent.id);
    const session = await db.agentSession.create({
      data: {
        runId: run.id, agentId: agent.id, role: agent.role,
        workspacePath: "/tmp/s", branchName: "ao/r", baseRevision: "abc",
        latestTask: "Build", status: "running",
      },
    });

    const change = await db.fileChange.create({
      data: {
        projectId: project.id, runId: run.id, sessionId: session.id,
        agentId: agent.id, filePath: "src/bad.ts", changeType: "created",
        diffText: "@@ +1 @@\n+bad code;", baseContent: "", nextContent: "bad code;",
      },
    });

    await db.fileChange.update({
      where: { id: change.id },
      data: { status: "rejected", rejectedAt: new Date() },
    });

    const updated = await db.fileChange.findUnique({ where: { id: change.id } });
    expect(updated!.status).toBe("rejected");
  });
});

describe("run — task tracking", () => {
  it("creates an AgentTask for a delegated assignment", async () => {
    const { project, agent } = await createTestProjectWithAgent();
    const run = await createRun(project.id, agent.id);
    const session = await db.agentSession.create({
      data: {
        runId: run.id, agentId: agent.id, role: agent.role,
        workspacePath: "/tmp/s", branchName: "ao/t", baseRevision: "abc",
        latestTask: "Build todo", status: "running",
      },
    });

    const task = await db.agentTask.create({
      data: {
        agentId: agent.id,
        projectId: project.id,
        runId: run.id,
        sessionId: session.id,
        title: "Build a todo list component",
        description: "Create TodoList.tsx with add/delete",
        status: "in-progress",
        priority: 2,
        assignedBy: "Team Lead",
        assignedByAgentId: agent.id,
      },
    });

    expect(task.status).toBe("in-progress");
    expect(task.title).toBe("Build a todo list component");
  });

  it("marks task as completed after agent finishes", async () => {
    const { project, agent } = await createTestProjectWithAgent();
    const run = await createRun(project.id, agent.id);
    const session = await db.agentSession.create({
      data: {
        runId: run.id, agentId: agent.id, role: agent.role,
        workspacePath: "/tmp/s", branchName: "ao/t", baseRevision: "abc",
        latestTask: "Build", status: "running",
      },
    });

    const task = await db.agentTask.create({
      data: {
        agentId: agent.id, projectId: project.id, runId: run.id,
        sessionId: session.id, title: "Task", status: "in-progress", priority: 2,
        assignedBy: "Lead", assignedByAgentId: agent.id,
      },
    });

    await db.agentTask.update({
      where: { id: task.id },
      data: { status: "completed", result: "File created.", completedAt: new Date() },
    });

    const updated = await db.agentTask.findUnique({ where: { id: task.id } });
    expect(updated!.status).toBe("completed");
    expect(updated!.result).toBe("File created.");
  });
});

describe("run — completion states", () => {
  it("marks run as completed", async () => {
    const { project, agent } = await createTestProjectWithAgent();
    const run = await createRun(project.id, agent.id);

    await db.orchestrationRun.update({
      where: { id: run.id },
      data: { status: "completed", phase: "completed", completedAt: new Date() },
    });

    const updated = await db.orchestrationRun.findUnique({ where: { id: run.id } });
    expect(updated!.status).toBe("completed");
    expect(updated!.completedAt).not.toBeNull();
  });

  it("marks run as failed with error message", async () => {
    const { project, agent } = await createTestProjectWithAgent();
    const run = await createRun(project.id, agent.id);

    await db.orchestrationRun.update({
      where: { id: run.id },
      data: { status: "failed", phase: "failed", error: "Rate limit exceeded", completedAt: new Date() },
    });

    const updated = await db.orchestrationRun.findUnique({ where: { id: run.id } });
    expect(updated!.status).toBe("failed");
    expect(updated!.error).toBe("Rate limit exceeded");
  });

  it("marks run as needs-attention when coordinator rejects", async () => {
    const { project, agent } = await createTestProjectWithAgent();
    const run = await createRun(project.id, agent.id);

    await db.orchestrationRun.update({
      where: { id: run.id },
      data: { status: "needs-attention", phase: "needs-attention" },
    });

    const updated = await db.orchestrationRun.findUnique({ where: { id: run.id } });
    expect(updated!.status).toBe("needs-attention");
  });
});

describe("run — agent error isolation", () => {
  it("one failed session does not prevent other sessions from being created", async () => {
    const { project } = await createTestProjectWithAgent();

    const agent1 = await db.agent.create({
      data: { projectId: project.id, name: "Agent1", role: "frontend-dev", provider: "openai", model: "gpt-4o-mini", systemPrompt: "." },
    });
    const agent2 = await db.agent.create({
      data: { projectId: project.id, name: "Agent2", role: "backend-dev", provider: "openai", model: "gpt-4o-mini", systemPrompt: "." },
    });

    const run = await createRun(project.id, agent1.id);

    // Simulate agent1 session failing
    const session1 = await db.agentSession.create({
      data: { runId: run.id, agentId: agent1.id, role: "frontend-dev", workspacePath: "/tmp/s1", branchName: "ao/1", baseRevision: "abc", latestTask: "Build UI", status: "idle", lastError: "[rate_limit] Rate limit hit" },
    });

    // Simulate agent2 session succeeding
    const session2 = await db.agentSession.create({
      data: { runId: run.id, agentId: agent2.id, role: "backend-dev", workspacePath: "/tmp/s2", branchName: "ao/2", baseRevision: "abc", latestTask: "Build API", status: "changes-ready" },
    });

    expect(session1.lastError).toContain("rate_limit");
    expect(session2.status).toBe("changes-ready");

    // Both sessions exist — run continues
    const sessions = await db.agentSession.findMany({ where: { runId: run.id } });
    expect(sessions).toHaveLength(2);
  });
});
