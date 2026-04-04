/**
 * Agent CRUD tests
 * Covers creation with role templates, system prompt generation,
 * update, position management, and deletion.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { cleanDb, getTestDb, disconnectTestDb, createTestProject } from "./helpers/db";
import { AGENT_ROLES, generateSystemPrompt } from "~/server/engine/agentRoles";

const db = getTestDb();

beforeEach(async () => {
  await cleanDb();
});

afterAll(async () => {
  await disconnectTestDb();
});

// ─── helpers ─────────────────────────────────────────────────────────────────

async function createAgent(projectId: string, overrides: Partial<{
  name: string;
  role: string;
  provider: string;
  model: string;
  systemPrompt: string;
  color: string;
  positionX: number;
  positionY: number;
}> = {}) {
  return db.agent.create({
    data: {
      projectId,
      name: overrides.name ?? "Test Agent",
      role: overrides.role ?? "senior-dev",
      provider: overrides.provider ?? "openai",
      model: overrides.model ?? "gpt-4o-mini",
      systemPrompt: overrides.systemPrompt ?? "You are helpful.",
      color: overrides.color ?? "#6366f1",
      positionX: overrides.positionX ?? 100,
      positionY: overrides.positionY ?? 100,
    },
  });
}

// ─── tests ───────────────────────────────────────────────────────────────────

describe("agent — role definitions", () => {
  it("AGENT_ROLES exports at least 5 roles", () => {
    expect(AGENT_ROLES.length).toBeGreaterThanOrEqual(5);
  });

  it("every role has name, role, description, defaultColor, systemPromptTemplate", () => {
    for (const r of AGENT_ROLES) {
      expect(r.name).toBeTruthy();
      expect(r.role).toBeTruthy();
      expect(r.description).toBeTruthy();
      expect(r.defaultColor).toMatch(/^#[0-9a-fA-F]{6}$/);
      expect(r.systemPromptTemplate).toBeTruthy();
    }
  });

  it("includes senior-dev, architect, frontend-dev, backend-dev, qa-engineer", () => {
    const roles = AGENT_ROLES.map((r) => r.role);
    expect(roles).toContain("senior-dev");
    expect(roles).toContain("architect");
    expect(roles).toContain("frontend-dev");
    expect(roles).toContain("backend-dev");
    expect(roles).toContain("qa-engineer");
  });
});

describe("generateSystemPrompt", () => {
  it("injects project context into the prompt", () => {
    const template = "You are a developer. {{PROJECT_CONTEXT}}";
    const prompt = generateSystemPrompt(template, "Use TypeScript.", "");
    expect(prompt).toContain("TypeScript");
  });

  it("returns the template unchanged when context is empty", () => {
    const template = "You are a helpful assistant.";
    const prompt = generateSystemPrompt(template, "", "");
    expect(prompt).toContain("helpful assistant");
  });
});

describe("agent — creation", () => {
  it("creates an agent with all fields", async () => {
    const project = await createTestProject();
    const agent = await createAgent(project.id, {
      name: "Alice",
      role: "frontend-dev",
      provider: "anthropic",
      model: "claude-haiku-4-5-20251001",
      color: "#f59e0b",
    });

    expect(agent.id).toBeTruthy();
    expect(agent.name).toBe("Alice");
    expect(agent.role).toBe("frontend-dev");
    expect(agent.provider).toBe("anthropic");
    expect(agent.model).toBe("claude-haiku-4-5-20251001");
    expect(agent.color).toBe("#f59e0b");
    expect(agent.status).toBe("idle");
  });

  it("defaults status to idle", async () => {
    const project = await createTestProject();
    const agent = await createAgent(project.id);
    expect(agent.status).toBe("idle");
  });

  it("stores positionX and positionY", async () => {
    const project = await createTestProject();
    const agent = await createAgent(project.id, { positionX: 250, positionY: 400 });
    expect(agent.positionX).toBe(250);
    expect(agent.positionY).toBe(400);
  });

  it("auto-assigns allowedTools as null by default", async () => {
    const project = await createTestProject();
    const agent = await createAgent(project.id);
    expect(agent.allowedTools).toBeNull();
  });
});

describe("agent — list", () => {
  it("lists all agents for a project", async () => {
    const project = await createTestProject();
    await createAgent(project.id, { name: "A1" });
    await createAgent(project.id, { name: "A2" });
    await createAgent(project.id, { name: "A3" });

    const agents = await db.agent.findMany({ where: { projectId: project.id } });
    expect(agents).toHaveLength(3);
  });

  it("does not return agents from other projects", async () => {
    const p1 = await createTestProject("P1");
    const p2 = await createTestProject("P2");
    await createAgent(p1.id, { name: "P1-Agent" });
    await createAgent(p2.id, { name: "P2-Agent" });

    const agents = await db.agent.findMany({ where: { projectId: p1.id } });
    expect(agents).toHaveLength(1);
    expect(agents[0]!.name).toBe("P1-Agent");
  });
});

describe("agent — spawn multiple (batch)", () => {
  it("creates multiple agents with auto-positions", async () => {
    const project = await createTestProject();
    const specs = [
      { name: "Lead", role: "senior-dev" },
      { name: "Arch", role: "architect" },
      { name: "FE", role: "frontend-dev" },
    ];

    const agents = await Promise.all(
      specs.map((s, i) =>
        db.agent.create({
          data: {
            projectId: project.id,
            name: s.name,
            role: s.role,
            provider: "openai",
            model: "gpt-4o-mini",
            systemPrompt: ".",
            positionX: 100 + (i % 3) * 250,
            positionY: 100 + Math.floor(i / 3) * 200,
          },
        })
      )
    );

    expect(agents).toHaveLength(3);
    expect(agents[0]!.positionX).toBe(100);
    expect(agents[1]!.positionX).toBe(350);
    expect(agents[2]!.positionX).toBe(600);
  });
});

describe("agent — update", () => {
  it("updates name, model, and color", async () => {
    const project = await createTestProject();
    const agent = await createAgent(project.id, { name: "Old Name" });

    const updated = await db.agent.update({
      where: { id: agent.id },
      data: { name: "New Name", model: "gpt-4o", color: "#10b981" },
    });

    expect(updated.name).toBe("New Name");
    expect(updated.model).toBe("gpt-4o");
    expect(updated.color).toBe("#10b981");
  });

  it("updates status to thinking", async () => {
    const project = await createTestProject();
    const agent = await createAgent(project.id);
    const updated = await db.agent.update({
      where: { id: agent.id },
      data: { status: "thinking" },
    });
    expect(updated.status).toBe("thinking");
  });

  it("updates position", async () => {
    const project = await createTestProject();
    const agent = await createAgent(project.id, { positionX: 100, positionY: 100 });
    const updated = await db.agent.update({
      where: { id: agent.id },
      data: { positionX: 500, positionY: 300 },
    });
    expect(updated.positionX).toBe(500);
    expect(updated.positionY).toBe(300);
  });

  it("can set allowedTools as a JSON string", async () => {
    const project = await createTestProject();
    const agent = await createAgent(project.id);
    const tools = JSON.stringify(["readFile", "writeFile"]);
    const updated = await db.agent.update({
      where: { id: agent.id },
      data: { allowedTools: tools },
    });
    const parsed = JSON.parse(updated.allowedTools!) as string[];
    expect(parsed).toContain("readFile");
    expect(parsed).toContain("writeFile");
  });
});

describe("agent — delete", () => {
  it("deletes an agent by id", async () => {
    const project = await createTestProject();
    const agent = await createAgent(project.id);
    await db.agent.delete({ where: { id: agent.id } });
    const found = await db.agent.findUnique({ where: { id: agent.id } });
    expect(found).toBeNull();
  });

  it("removing a team lead nullifies the project teamLeadAgentId", async () => {
    const project = await createTestProject();
    const lead = await createAgent(project.id, { name: "Lead", role: "senior-dev" });
    await db.project.update({ where: { id: project.id }, data: { teamLeadAgentId: lead.id } });

    await db.agent.delete({ where: { id: lead.id } });

    const updated = await db.project.findUnique({ where: { id: project.id } });
    // Prisma cascades: teamLeadAgentId should be nullified
    expect(updated?.teamLeadAgentId).toBeNull();
  });
});
