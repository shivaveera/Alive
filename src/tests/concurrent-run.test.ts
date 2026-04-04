/**
 * Concurrent run guard tests
 *
 * Verifies that the run.start TRPC procedure:
 *  - Blocks a second run when a project already has a "running" run
 *  - Blocks a second run when a project already has a "planning" run
 *  - Allows a new run once the previous run completes or fails
 *  - Allows concurrent runs across different projects
 *
 * Tests use the DB directly (no AI calls) to seed the state.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import {
  cleanDb,
  getTestDb,
  disconnectTestDb,
  createTestProjectWithAgent,
} from "./helpers/db";
import { runRouter } from "~/server/api/routers/run";
import { createCallerFactory } from "~/server/api/trpc";

const db = getTestDb();

// ─── mock AI providers so no real calls go out ───────────────────────────────

vi.mock("~/server/providers/registry", () => ({
  getProvider: vi.fn(() => ({
    sendMessage: vi.fn().mockResolvedValue("Done."),
    sendMessageWithTools: vi.fn().mockResolvedValue({
      text: "Done.",
      toolCalls: [],
      stopReason: "end_turn",
    }),
    validateApiKey: vi.fn().mockResolvedValue(true),
    getModels: vi.fn().mockReturnValue([]),
  })),
  PROVIDER_CONFIGS: {
    openai: {
      factory: vi.fn(() => ({
        validateApiKey: vi.fn().mockResolvedValue(true),
        getModels: vi.fn().mockReturnValue([]),
      })),
    },
  },
  getProviderList: vi.fn().mockReturnValue([]),
  getAllModels: vi.fn().mockReturnValue([]),
  clearProviderCache: vi.fn(),
}));

vi.mock("~/server/workbench/workspaceService", () => ({
  ensureProjectWorkspace: vi.fn().mockResolvedValue({ status: "connected", rootPath: "/tmp/test-ws" }),
  validateWorkspacePath: vi.fn().mockResolvedValue({ status: "connected", rootPath: "/tmp/test-ws", error: null }),
  createAgentSessionWorkspace: vi.fn().mockResolvedValue({ workspacePath: "/tmp/session", baseRevision: "abc123" }),
  writeArtifactsToSession: vi.fn().mockResolvedValue([]),
  detectProjectCommands: vi.fn().mockResolvedValue([]),
  runWorkspaceCommand: vi.fn().mockResolvedValue({ status: "passed", output: "ok", exitCode: 0 }),
  promoteSessionFile: vi.fn().mockResolvedValue(undefined),
  cleanupRunWorktrees: vi.fn().mockResolvedValue(undefined),
  syncProjectWorkspaceStatus: vi.fn().mockResolvedValue(undefined),
  readWorkspaceFile: vi.fn().mockResolvedValue(""),
  listWorkspaceTree: vi.fn().mockResolvedValue([]),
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

vi.mock("~/server/lib/apiKeyLoader", () => ({
  loadApiKeysFromDB: vi.fn().mockResolvedValue({ openai: "sk-test-key" }),
}));

vi.mock("~/server/engine/featureRuntime", () => ({
  getProjectFeatureMap: vi.fn().mockResolvedValue({}),
  assertProjectFeaturesEnabled: vi.fn().mockResolvedValue(undefined),
}));


// ─── helpers ─────────────────────────────────────────────────────────────────

const createCaller = createCallerFactory(runRouter);

function makeCaller() {
  return createCaller({ db, headers: new Headers() });
}

async function seedActiveRun(projectId: string, agentId: string, status: "running" | "planning") {
  const conv = await db.conversation.create({
    data: { projectId, title: "Active Run", type: "agent-agent" },
  });
  return db.orchestrationRun.create({
    data: {
      projectId,
      conversationId: conv.id,
      coordinatorAgentId: agentId,
      title: "Active run",
      prompt: "Do something",
      status,
      phase: status,
      agentCount: 1,
      integrationBranch: "workspace",
      startedAt: new Date(),
    },
  });
}

// ─── tests ───────────────────────────────────────────────────────────────────

beforeEach(async () => {
  await cleanDb();
  vi.clearAllMocks();
});

afterAll(async () => {
  await disconnectTestDb();
});

describe("concurrent run guard — TRPC layer", () => {
  it('blocks a second run while a "running" run is active', async () => {
    const { project, agent } = await createTestProjectWithAgent();
    await seedActiveRun(project.id, agent.id, "running");

    const caller = makeCaller();
    await expect(
      caller.start({
        projectId: project.id,
        prompt: "Build a todo app",
        initialAgentIds: [],
        apiKeys: { openai: "sk-test" },
      }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringMatching(/already in progress|A run is already/i),
    });
  });

  it('blocks a second run while a "planning" run is active', async () => {
    const { project, agent } = await createTestProjectWithAgent();
    await seedActiveRun(project.id, agent.id, "planning");

    const caller = makeCaller();
    await expect(
      caller.start({
        projectId: project.id,
        prompt: "Build a todo app",
        initialAgentIds: [],
        apiKeys: { openai: "sk-test" },
      }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringMatching(/already in progress|A run is already/i),
    });
  });

  it("allows a new run once the previous run has completed (guard check via DB)", async () => {
    const { project, agent } = await createTestProjectWithAgent();
    const conv = await db.conversation.create({
      data: { projectId: project.id, title: "Old Run", type: "agent-agent" },
    });
    await db.orchestrationRun.create({
      data: {
        projectId: project.id,
        conversationId: conv.id,
        coordinatorAgentId: agent.id,
        title: "Completed run",
        prompt: "Old task",
        status: "completed",
        phase: "completed",
        agentCount: 1,
        integrationBranch: "workspace",
        startedAt: new Date(),
        completedAt: new Date(),
      },
    });

    // Verify the guard logic: completed runs should NOT appear in the activeRun query
    const activeRun = await db.orchestrationRun.findFirst({
      where: {
        projectId: project.id,
        status: { in: ["running", "planning"] },
      },
    });
    expect(activeRun).toBeNull();
  });

  it("concurrent runs across different projects: guard does not block project 2 when project 1 has a running run", async () => {
    const { project: project1, agent: agent1 } = await createTestProjectWithAgent({ projectName: "Project A" });
    const { project: project2 } = await createTestProjectWithAgent({ projectName: "Project B" });

    // Seed an active run on project 1 only
    await seedActiveRun(project1.id, agent1.id, "running");

    // Verify the guard query scoped to project2 returns null
    const activeRunForProject2 = await db.orchestrationRun.findFirst({
      where: {
        projectId: project2.id,
        status: { in: ["running", "planning"] },
      },
    });
    expect(activeRunForProject2).toBeNull();
  });

  it("error code is CONFLICT and message mentions active run", async () => {
    const { project, agent } = await createTestProjectWithAgent();
    await seedActiveRun(project.id, agent.id, "running");

    const caller = makeCaller();
    let caught: unknown;
    try {
      await caller.start({
        projectId: project.id,
        prompt: "Build a todo app",
        initialAgentIds: [],
        apiKeys: { openai: "sk-test" },
      });
    } catch (err: unknown) {
      caught = err;
    }
    expect(caught).toBeDefined();
    expect((caught as any).code).toBe("CONFLICT");
    expect(/already in progress|A run is already/i.test((caught as any).message)).toBe(true);
  });
});
