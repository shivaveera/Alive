/**
 * Test database helpers — provides a fresh PrismaClient for each test
 * and utilities for creating commonly needed records.
 */
import { PrismaClient } from "../../../generated/prisma";

let _db: PrismaClient | null = null;

export function getTestDb(): PrismaClient {
  if (!_db) {
    _db = new PrismaClient({
      datasources: { db: { url: process.env.DATABASE_URL } },
      log: [],
    });
  }
  return _db;
}

export async function disconnectTestDb() {
  if (_db) {
    await _db.$disconnect();
    _db = null;
  }
}

/** Wipes all rows from every table in dependency order. */
export async function cleanDb() {
  const db = getTestDb();

  // Break the circular FK: Project.teamLeadAgentId → Agent before we delete agents
  await db.project.updateMany({ data: { teamLeadAgentId: null } });

  // Delete leaves-first so FK constraints are never violated
  await db.toolExecution.deleteMany();
  await db.runEvent.deleteMany();
  await db.testExecution.deleteMany();
  await db.fileChange.deleteMany();
  await db.agentTask.deleteMany();
  await db.agentSession.deleteMany();
  await db.orchestrationRun.deleteMany();
  await db.message.deleteMany();
  await db.conversation.deleteMany();
  await db.agentArtifact.deleteMany();
  await db.agentHealthLog.deleteMany();
  await db.agentScore.deleteMany();
  await db.agent.deleteMany();
  await db.projectFeature.deleteMany();
  await db.project.deleteMany();
  await db.apiKey.deleteMany();
  await db.user.deleteMany();
}

/** Creates a test user (or returns existing first user). */
export async function ensureUser() {
  const db = getTestDb();
  let user = await db.user.findFirst();
  if (!user) {
    user = await db.user.create({
      data: { name: "Test User", email: "test@local" },
    });
  }
  return user;
}

/** Creates a minimal project with no agents. */
export async function createTestProject(name = "Test Project") {
  const db = getTestDb();
  const user = await ensureUser();
  return db.project.create({
    data: { name, userId: user.id },
  });
}

/** Creates a project + a single agent. */
export async function createTestProjectWithAgent(opts?: {
  projectName?: string;
  agentName?: string;
  role?: string;
  provider?: string;
  model?: string;
}) {
  const db = getTestDb();
  const project = await createTestProject(opts?.projectName ?? "Test Project");
  const agent = await db.agent.create({
    data: {
      projectId: project.id,
      name: opts?.agentName ?? "Test Agent",
      role: opts?.role ?? "senior-dev",
      provider: opts?.provider ?? "openai",
      model: opts?.model ?? "gpt-4o-mini",
      systemPrompt: "You are a test agent.",
    },
  });
  return { project, agent };
}
