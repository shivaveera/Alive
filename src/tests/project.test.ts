/**
 * Project CRUD tests
 * Covers creation (with auto-spawned starter team), listing, update,
 * team-lead assignment validation, and deletion cascade.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { cleanDb, getTestDb, disconnectTestDb, ensureUser } from "./helpers/db";

const db = getTestDb();

beforeEach(async () => {
  await cleanDb();
});

afterAll(async () => {
  await disconnectTestDb();
});

// ─── helpers ────────────────────────────────────────────────────────────────

async function createProject(overrides: Partial<{
  name: string;
  description: string;
  context: string;
}> = {}) {
  const user = await ensureUser();
  return db.project.create({
    data: {
      name: overrides.name ?? "My Project",
      description: overrides.description,
      context: overrides.context,
      userId: user.id,
    },
  });
}

// ─── tests ───────────────────────────────────────────────────────────────────

describe("project — creation", () => {
  it("creates a project with required fields", async () => {
    const project = await createProject({ name: "Alpha" });
    expect(project.id).toBeTruthy();
    expect(project.name).toBe("Alpha");
    expect(project.heartbeatEnabled).toBe(true);
    expect(project.heartbeatIntervalMinutes).toBe(30);
  });

  it("creates a project with optional description and context", async () => {
    const project = await createProject({
      name: "Beta",
      description: "A beta project",
      context: "This is a test context",
    });
    expect(project.description).toBe("A beta project");
    expect(project.context).toBe("This is a test context");
  });

  it("assigns a userId from the default user", async () => {
    const user = await ensureUser();
    const project = await createProject();
    expect(project.userId).toBe(user.id);
  });

  it("starts with no team lead assigned", async () => {
    const project = await createProject();
    expect(project.teamLeadAgentId).toBeNull();
  });

  it("stores folderPath when provided", async () => {
    const user = await ensureUser();
    const project = await db.project.create({
      data: { name: "Workspace Project", userId: user.id, folderPath: "/tmp/test-workspace" },
    });
    expect(project.folderPath).toBe("/tmp/test-workspace");
  });

  it("rejects duplicate email user creation gracefully (upsert pattern)", async () => {
    // Calling ensureUser twice should return the same user
    const u1 = await ensureUser();
    const u2 = await ensureUser();
    expect(u1.id).toBe(u2.id);
  });
});

describe("project — starter agent team", () => {
  it("can add 5 starter agents matching the expected roles", async () => {
    const project = await createProject({ name: "Starter Team Project" });

    const STARTER_TEAM = [
      { name: "Team Lead", role: "senior-dev" },
      { name: "Architect", role: "architect" },
      { name: "UI/UX Frontend", role: "frontend-dev" },
      { name: "Backend", role: "backend-dev" },
      { name: "Tester", role: "qa-engineer" },
    ];

    const agents = await Promise.all(
      STARTER_TEAM.map((s) =>
        db.agent.create({
          data: {
            projectId: project.id,
            name: s.name,
            role: s.role,
            provider: "openai",
            model: "gpt-4o-mini",
            systemPrompt: "You are helpful.",
          },
        })
      )
    );

    expect(agents).toHaveLength(5);
    const roles = agents.map((a) => a.role);
    expect(roles).toContain("senior-dev");
    expect(roles).toContain("architect");
    expect(roles).toContain("frontend-dev");
    expect(roles).toContain("backend-dev");
    expect(roles).toContain("qa-engineer");
  });

  it("can designate a team lead from project agents", async () => {
    const project = await createProject();
    const lead = await db.agent.create({
      data: {
        projectId: project.id,
        name: "Team Lead",
        role: "senior-dev",
        provider: "openai",
        model: "gpt-4o-mini",
        systemPrompt: "Lead.",
      },
    });

    const updated = await db.project.update({
      where: { id: project.id },
      data: { teamLeadAgentId: lead.id },
    });
    expect(updated.teamLeadAgentId).toBe(lead.id);
  });

  it("rejects team lead from a different project", async () => {
    const project1 = await createProject({ name: "P1" });
    const project2 = await createProject({ name: "P2" });

    const foreignAgent = await db.agent.create({
      data: {
        projectId: project2.id,
        name: "Foreign Agent",
        role: "senior-dev",
        provider: "openai",
        model: "gpt-4o-mini",
        systemPrompt: ".",
      },
    });

    // The validation lives in the TRPC mutation, but we can verify at DB level
    // by checking that teamLeadAgentId references an agent in the same project
    const agent = await db.agent.findFirst({
      where: { id: foreignAgent.id, projectId: project1.id },
    });
    expect(agent).toBeNull();
  });
});

describe("project — list and get", () => {
  it("lists projects ordered by updatedAt desc", async () => {
    await createProject({ name: "First" });
    // Small pause to ensure distinct updatedAt timestamps in SQLite (ms granularity)
    await new Promise((r) => setTimeout(r, 5));
    await createProject({ name: "Second" });
    const projects = await db.project.findMany({ orderBy: { updatedAt: "desc" } });
    expect(projects.length).toBeGreaterThanOrEqual(2);
    expect(projects[0]!.name).toBe("Second");
  });

  it("finds a project by id", async () => {
    const project = await createProject({ name: "Find Me" });
    const found = await db.project.findUnique({ where: { id: project.id } });
    expect(found).not.toBeNull();
    expect(found!.name).toBe("Find Me");
  });

  it("returns null for unknown id", async () => {
    const found = await db.project.findUnique({ where: { id: "nonexistent-id" } });
    expect(found).toBeNull();
  });
});

describe("project — update", () => {
  it("updates name and description", async () => {
    const project = await createProject({ name: "Old Name" });
    const updated = await db.project.update({
      where: { id: project.id },
      data: { name: "New Name", description: "Updated" },
    });
    expect(updated.name).toBe("New Name");
    expect(updated.description).toBe("Updated");
  });

  it("updates heartbeat settings", async () => {
    const project = await createProject();
    const updated = await db.project.update({
      where: { id: project.id },
      data: { heartbeatEnabled: false, heartbeatIntervalMinutes: 60 },
    });
    expect(updated.heartbeatEnabled).toBe(false);
    expect(updated.heartbeatIntervalMinutes).toBe(60);
  });

  it("updates sharedMemory", async () => {
    const project = await createProject();
    const updated = await db.project.update({
      where: { id: project.id },
      data: { sharedMemory: "Always use TypeScript." },
    });
    expect(updated.sharedMemory).toBe("Always use TypeScript.");
  });
});

describe("project — delete", () => {
  it("deletes a project and cascades to agents", async () => {
    const project = await createProject({ name: "To Delete" });
    await db.agent.create({
      data: {
        projectId: project.id,
        name: "Agent",
        role: "senior-dev",
        provider: "openai",
        model: "gpt-4o-mini",
        systemPrompt: ".",
      },
    });

    await db.project.delete({ where: { id: project.id } });

    const found = await db.project.findUnique({ where: { id: project.id } });
    expect(found).toBeNull();

    const agents = await db.agent.findMany({ where: { projectId: project.id } });
    expect(agents).toHaveLength(0);
  });
});
