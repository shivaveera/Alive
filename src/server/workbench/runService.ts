import type { PrismaClient } from "../../../generated/prisma";
import { assertProjectFeaturesEnabled } from "../engine/featureRuntime";
import { sendMessageToAgent } from "../engine/orchestrator";
import type { ProviderId } from "../providers/registry";
import { persistAgentResponse, touchConversation } from "../engine/postProcess";
import { appendRunEvent, normalizeRunEvent } from "./eventStreamService";
import {
  createAgentSessionWorkspace,
  detectProjectCommands,
  listWorkspaceTree,
  promoteSessionFile,
  readWorkspaceFile,
  runWorkspaceCommand,
  syncProjectWorkspaceStatus,
  validateWorkspacePath,
  writeArtifactsToSession,
} from "./workspaceService";

interface StartRunInput {
  projectId: string;
  prompt: string;
  initialAgentIds: string[];
  apiKeys: Record<string, string>;
  title?: string;
}

interface ExecuteRunInput extends StartRunInput {
  runId: string;
  conversationId: string;
  coordinatorId: string;
  selectedAgentIds: string[];
}

type AgentRecord = {
  id: string;
  name: string;
  role: string;
  provider: string;
  model: string;
  systemPrompt: string;
  projectId: string;
};

type ReviewDecision = {
  agentName: string;
  decision: "approve" | "revise";
  notes?: string;
};

export async function startRun(
  db: PrismaClient,
  input: StartRunInput,
) {
  const project = await db.project.findUniqueOrThrow({
    where: { id: input.projectId },
    include: {
      agents: { orderBy: { createdAt: "asc" } },
    },
  });

  const workspace = await syncProjectWorkspaceStatus(
    db,
    project.id,
    project.folderPath,
  );

  if (workspace.status !== "connected" || !workspace.rootPath) {
    throw new Error(workspace.error ?? "Project workspace is not connected.");
  }

  await assertProjectFeaturesEnabled(db, project.id, [
    {
      id: "agent-coordinator",
      message: "Coordinator Mode must be enabled for real coding runs.",
    },
    {
      id: "agent-tools",
      message: "Agent Tools must be enabled for real coding runs.",
    },
    {
      id: "git-integration",
      message: "Git Integration must be enabled for real coding runs.",
    },
    {
      id: "streaming-responses",
      message: "Streaming Responses must be enabled for live workbench runs.",
    },
  ]);

  const selectedAgents = selectInitialAgents(project.agents, input.initialAgentIds);
  const coordinator =
    selectedAgents.find((agent) => agent.role === "senior-dev") ??
    project.agents.find((agent) => agent.role === "senior-dev") ??
    selectedAgents[0];

  if (!coordinator) {
    throw new Error("A coordinator agent is required to start a run.");
  }

  const coordinatorKey = input.apiKeys[coordinator.provider];
  if (!coordinatorKey) {
    throw new Error(
      `Missing API key for coordinator provider "${coordinator.provider}".`,
    );
  }

  const conversation = await db.conversation.create({
    data: {
      projectId: project.id,
      title: input.title ?? input.prompt.slice(0, 60),
      type: "agent-agent",
    },
  });

  await db.message.create({
    data: {
      conversationId: conversation.id,
      senderType: "user",
      content: input.prompt,
      role: "user",
    },
  });
  await touchConversation(db, conversation.id);

  const run = await db.orchestrationRun.create({
    data: {
      projectId: project.id,
      conversationId: conversation.id,
      coordinatorAgentId: coordinator.id,
      title: input.title ?? input.prompt.slice(0, 60),
      prompt: input.prompt,
      status: "running",
      phase: "planning",
      agentCount: selectedAgents.length,
      integrationBranch: "workspace",
      startedAt: new Date(),
    },
  });

  await appendRunEvent(db, {
    runId: run.id,
    agentId: coordinator.id,
    type: "run.started",
    title: "Run started",
    content: input.prompt,
    payload: {
      projectId: project.id,
      initialAgentCount: selectedAgents.length,
    },
  });

  const executeInput: ExecuteRunInput = {
    ...input,
    runId: run.id,
    conversationId: conversation.id,
    coordinatorId: coordinator.id,
    selectedAgentIds: selectedAgents.map((agent) => agent.id),
  };

  globalThis.setTimeout(() => {
    void executeRunLifecycle(db, executeInput).catch((error) => {
      void handleRunFailure(db, run.id, coordinator.id, error);
    });
  }, 0);

  return getRunById(db, run.id);
}

async function executeRunLifecycle(
  db: PrismaClient,
  input: ExecuteRunInput,
) {
  const project = await db.project.findUniqueOrThrow({
    where: { id: input.projectId },
    include: {
      agents: { orderBy: { createdAt: "asc" } },
    },
  });

  const workspace = await syncProjectWorkspaceStatus(
    db,
    project.id,
    project.folderPath,
  );

  if (workspace.status !== "connected" || !workspace.rootPath) {
    throw new Error(workspace.error ?? "Project workspace is not connected.");
  }

  const selectedAgents = selectInitialAgents(project.agents, input.selectedAgentIds);
  const coordinator =
    project.agents.find((agent) => agent.id === input.coordinatorId) ??
    selectedAgents.find((agent) => agent.role === "senior-dev") ??
    selectedAgents[0];

  if (!coordinator) {
    throw new Error("A coordinator agent is required to execute a run.");
  }

  const coordinatorKey = input.apiKeys[coordinator.provider];
  if (!coordinatorKey) {
    throw new Error(
      `Missing API key for coordinator provider "${coordinator.provider}".`,
    );
  }

  const planningPrompt = buildPlanningPrompt(
    input.prompt,
    selectedAgents.map((agent) => ({
      name: agent.name,
      role: agent.role,
    })),
    project.context ?? "",
  );

  const planningStartedAt = Date.now();
  const planningResponse = await sendMessageToAgent(
    {
      id: coordinator.id,
      status: "thinking",
      provider: coordinator.provider as ProviderId,
      model: coordinator.model,
      systemPrompt: coordinator.systemPrompt,
      apiKey: coordinatorKey,
    },
    [{ role: "user", content: planningPrompt }],
  );

  const planningPersisted = await persistAgentResponse({
    db,
    projectId: project.id,
    conversationId: input.conversationId,
    agentId: coordinator.id,
    content: planningResponse,
    metadata: "run-plan",
    responseTimeMs: Date.now() - planningStartedAt,
  });

  await appendRunEvent(db, {
    runId: input.runId,
    agentId: coordinator.id,
    type: "coordinator.plan",
    title: "Coordinator created plan",
    content: planningResponse,
  });

  const spawnedAgentIds = planningPersisted.createdAgentIds;

  if (spawnedAgentIds.length > 0) {
    const spawnedAgents = await db.agent.findMany({
      where: { id: { in: spawnedAgentIds } },
      orderBy: { createdAt: "asc" },
    });

    for (const agent of spawnedAgents) {
      selectedAgents.push(agent);
      await appendRunEvent(db, {
        runId: input.runId,
        agentId: agent.id,
        type: "agent.spawned",
        title: `Spawned ${agent.name}`,
        content: `${agent.name} (${agent.role}) joined the run.`,
      });
    }

    await db.orchestrationRun.update({
      where: { id: input.runId },
      data: { agentCount: selectedAgents.length },
    });
  }

  const delegations = parseDelegations(
    planningResponse,
    selectedAgents.filter((agent) => agent.id !== coordinator.id),
    input.prompt,
  );

  await db.orchestrationRun.update({
    where: { id: input.runId },
    data: { phase: "execution", agentCount: selectedAgents.length },
  });

  const codingSessions = [];
  for (const delegation of delegations) {
    const agent = selectedAgents.find(
      (candidate) => candidate.name.toLowerCase() === delegation.agentName.toLowerCase(),
    );
    if (!agent) continue;

    const agentKey = input.apiKeys[agent.provider];
    if (!agentKey) {
      await appendRunEvent(db, {
        runId: input.runId,
        agentId: agent.id,
        type: "run.error",
        title: `Skipped ${agent.name}`,
        content: `Missing API key for provider "${agent.provider}".`,
      });
      continue;
    }

    if (agent.role === "qa-engineer") {
      await appendRunEvent(db, {
        runId: input.runId,
        agentId: agent.id,
        type: "task.assigned",
        title: `Reserved ${agent.name} for QA`,
        content: delegation.task,
      });
      continue;
    }

    const sessionWorkspace = await createAgentSessionWorkspace(
      workspace.rootPath,
      project.id,
      input.runId,
      agent.id,
    );

    const session = await db.agentSession.create({
      data: {
        runId: input.runId,
        agentId: agent.id,
        role: agent.role,
        workspacePath: sessionWorkspace.workspacePath,
        branchName: `ao/${input.runId}/${agent.id}`,
        baseRevision: sessionWorkspace.baseRevision,
        latestTask: delegation.task,
        status: "running",
      },
      include: { agent: true },
    });

    codingSessions.push(session);

    await db.agentTask.create({
      data: {
        agentId: agent.id,
        projectId: project.id,
        runId: input.runId,
        sessionId: session.id,
        title: delegation.task.slice(0, 120),
        description: delegation.task,
        status: "in-progress",
        priority: 2,
        assignedBy: coordinator.name,
        assignedByAgentId: coordinator.id,
      },
    });

    await appendRunEvent(db, {
      runId: input.runId,
      agentId: agent.id,
      sessionId: session.id,
      type: "task.assigned",
      title: `Assigned ${agent.name}`,
      content: delegation.task,
    });

    const codingPrompt = await buildCodingPrompt(
      workspace.rootPath,
      project.context ?? "",
      input.prompt,
      delegation.task,
    );

    const codingStartedAt = Date.now();
    const response = await sendMessageToAgent(
      {
        id: agent.id,
        status: "thinking",
        provider: agent.provider as ProviderId,
        model: agent.model,
        systemPrompt: agent.systemPrompt,
        apiKey: agentKey,
      },
      [{ role: "user", content: codingPrompt }],
    );

    await persistAgentResponse({
      db,
      projectId: project.id,
      conversationId: input.conversationId,
      agentId: agent.id,
      targetAgentId: coordinator.id,
      content: response,
      metadata: "run-session",
      responseTimeMs: Date.now() - codingStartedAt,
    });

    const changedFiles = await writeArtifactsToSession(session.workspacePath, response);

    let latestChangedFile: string | null = null;
    for (const changedFile of changedFiles) {
      latestChangedFile = changedFile.filePath;
      await db.fileChange.create({
        data: {
          projectId: project.id,
          runId: input.runId,
          sessionId: session.id,
          agentId: agent.id,
          filePath: changedFile.filePath,
          changeType: changedFile.changeType,
          diffText: changedFile.diffText,
          baseContent: changedFile.baseContent,
          nextContent: changedFile.nextContent,
          summary: `${agent.name} updated ${changedFile.filePath}`,
        },
      });

      await appendRunEvent(db, {
        runId: input.runId,
        agentId: agent.id,
        sessionId: session.id,
        type: "file.changed",
        title: changedFile.filePath,
        content: changedFile.diffText || `${changedFile.filePath} changed.`,
        payload: {
          filePath: changedFile.filePath,
          changeType: changedFile.changeType,
        },
      });

      await appendRunEvent(db, {
        runId: input.runId,
        agentId: agent.id,
        sessionId: session.id,
        type: "diff.updated",
        title: `Diff updated for ${changedFile.filePath}`,
        content: changedFile.diffText || `${changedFile.filePath} diff is ready.`,
        payload: {
          filePath: changedFile.filePath,
          changeType: changedFile.changeType,
        },
      });
    }

    await db.agentSession.update({
      where: { id: session.id },
      data: {
        status: changedFiles.length > 0 ? "changes-ready" : "idle",
        lastChangedFile: latestChangedFile,
      },
    });
  }

  const qaAgent =
    selectedAgents.find((agent) => agent.role === "qa-engineer") ?? coordinator;

  await db.orchestrationRun.update({
    where: { id: input.runId },
    data: { phase: "testing" },
  });

  for (const session of codingSessions) {
    const commands = await detectProjectCommands(session.workspacePath);
    for (const command of commands) {
      await appendRunEvent(db, {
        runId: input.runId,
        agentId: qaAgent.id,
        sessionId: session.id,
        type: "test.started",
        title: command,
        content: `${qaAgent.name} started checks.`,
      });

      const result = await runWorkspaceCommand(session.workspacePath, command);

      const testExecution = await db.testExecution.create({
        data: {
          projectId: project.id,
          runId: input.runId,
          sessionId: session.id,
          agentId: qaAgent.id,
          command,
          status: result.status,
          output: result.output,
          exitCode: result.exitCode,
          completedAt: new Date(),
        },
      });

      await appendRunEvent(db, {
        runId: input.runId,
        agentId: qaAgent.id,
        sessionId: session.id,
        type: "test.finished",
        title: `${command} (${result.status})`,
        content: result.output || `${command} completed with status ${result.status}.`,
      });

      if (result.status !== "passed") {
        await db.agentTask.create({
          data: {
            agentId: session.agentId,
            projectId: project.id,
            runId: input.runId,
            sessionId: session.id,
            title: `Fix failing check: ${command}`,
            description: result.output || `${command} failed in QA.`,
            priority: 3,
            status: "pending",
            assignedBy: qaAgent.name,
            assignedByAgentId: qaAgent.id,
            escalatedFromTestId: testExecution.id,
          },
        });

        await appendRunEvent(db, {
          runId: input.runId,
          agentId: qaAgent.id,
          sessionId: session.id,
          type: "task.assigned",
          title: `QA follow-up for ${session.agent.name}`,
          content: `${command} failed and was routed back for revision.`,
          payload: {
            testExecutionId: testExecution.id,
            command,
            ownerAgentId: session.agentId,
          },
        });
      }
    }
  }

  await db.orchestrationRun.update({
    where: { id: input.runId },
    data: { phase: "review" },
  });

  await appendRunEvent(db, {
    runId: input.runId,
    agentId: coordinator.id,
    type: "coordinator.review.requested",
    title: "Coordinator review started",
    content: `${coordinator.name} is reviewing the active sessions.`,
  });

  const decisions = await reviewSessions(
    db,
    input.runId,
    project.id,
    input.conversationId,
    coordinator,
    coordinatorKey,
  );

  for (const decision of decisions) {
    const session = codingSessions.find(
      (candidate) => candidate.agent.name.toLowerCase() === decision.agentName.toLowerCase(),
    );
    if (!session) continue;

    if (decision.decision === "approve") {
      const changes = await db.fileChange.findMany({
        where: { sessionId: session.id, status: "pending" },
      });

      for (const change of changes) {
        await db.fileChange.update({
          where: { id: change.id },
          data: {
            status: "approved",
            approvedAt: new Date(),
          },
        });

        await appendRunEvent(db, {
          runId: input.runId,
          agentId: session.agentId,
          sessionId: session.id,
          type: "coordinator.approved",
          title: `Approved ${change.filePath}`,
          content: decision.notes ?? `${session.agent.name}'s changes were approved.`,
        });

        if (change.nextContent) {
          await promoteSessionFile(
            session.workspacePath,
            workspace.rootPath,
            change.filePath,
          );
        }

        await db.fileChange.update({
          where: { id: change.id },
          data: {
            status: "promoted",
            approvedAt: new Date(),
            promotedAt: new Date(),
          },
        });

        await appendRunEvent(db, {
          runId: input.runId,
          agentId: session.agentId,
          sessionId: session.id,
          type: "promotion.applied",
          title: `Promoted ${change.filePath}`,
          content: decision.notes ?? `${session.agent.name}'s changes were promoted.`,
        });
      }

      await db.agentSession.update({
        where: { id: session.id },
        data: {
          status: "promoted",
        },
      });
    } else {
      await db.fileChange.updateMany({
        where: { sessionId: session.id, status: "pending" },
        data: {
          status: "rejected",
          rejectedAt: new Date(),
        },
      });

      await db.agentTask.create({
        data: {
          agentId: session.agentId,
          projectId: project.id,
          runId: input.runId,
          sessionId: session.id,
          title: `Follow-up: ${session.latestTask ?? session.agent.name}`,
          description: decision.notes ?? "Coordinator requested revisions.",
          priority: 3,
          status: "pending",
          assignedBy: coordinator.name,
          assignedByAgentId: coordinator.id,
        },
      });

      await db.agentSession.update({
        where: { id: session.id },
        data: { status: "review-needed" },
      });

      await appendRunEvent(db, {
        runId: input.runId,
        agentId: coordinator.id,
        sessionId: session.id,
        type: "coordinator.rejected",
        title: `Revisions requested for ${session.agent.name}`,
        content: decision.notes ?? "Coordinator requested changes.",
      });
    }
  }

  const rejectedCount = decisions.filter((decision) => decision.decision === "revise").length;

  await db.orchestrationRun.update({
    where: { id: input.runId },
    data: {
      status: rejectedCount > 0 ? "needs-attention" : "completed",
      phase: rejectedCount > 0 ? "needs-attention" : "completed",
      completedAt: new Date(),
      summary:
        rejectedCount > 0
          ? `${rejectedCount} session(s) need follow-up.`
          : "All approved changes were promoted to the integration workspace.",
    },
  });

  await appendRunEvent(db, {
    runId: input.runId,
    agentId: coordinator.id,
    type: "run.completed",
    title: rejectedCount > 0 ? "Run needs attention" : "Run completed",
    content:
      rejectedCount > 0
        ? `${rejectedCount} session(s) were routed back for revisions.`
        : "Approved changes were promoted into the integration workspace.",
  });
}

async function handleRunFailure(
  db: PrismaClient,
  runId: string,
  coordinatorId: string | null,
  error: unknown,
) {
  const message = error instanceof Error ? error.message : "Unknown run error";

  await db.orchestrationRun.update({
    where: { id: runId },
    data: {
      status: "failed",
      phase: "failed",
      error: message,
      completedAt: new Date(),
    },
  });

  await appendRunEvent(db, {
    runId,
    agentId: coordinatorId ?? undefined,
    type: "run.error",
    title: "Run failed",
    content: message,
  });
}

export async function getRunById(db: PrismaClient, runId: string) {
  const run = await db.orchestrationRun.findUniqueOrThrow({
    where: { id: runId },
    include: {
      coordinatorAgent: true,
      sessions: {
        include: {
          agent: true,
          fileChanges: {
            orderBy: { createdAt: "desc" },
          },
          testExecutions: {
            orderBy: { createdAt: "desc" },
          },
          tasks: {
            orderBy: { updatedAt: "desc" },
          },
        },
        orderBy: { createdAt: "asc" },
      },
      events: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      },
      fileChanges: {
        include: { agent: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      },
      testExecutions: {
        include: { agent: true },
        orderBy: { createdAt: "desc" },
      },
      conversation: {
        include: {
          messages: {
            include: {
              senderAgent: true,
              targetAgent: true,
            },
            orderBy: { createdAt: "asc" },
          },
        },
      },
      tasks: {
        include: {
          agent: true,
          session: true,
        },
        orderBy: [{ status: "asc" }, { priority: "desc" }, { updatedAt: "desc" }],
      },
    },
  });

  return {
    ...run,
    events: run.events.map(normalizeRunEvent),
  };
}

export async function listRunsByProject(
  db: PrismaClient,
  projectId: string,
) {
  return db.orchestrationRun.findMany({
    where: { projectId },
    include: {
      coordinatorAgent: true,
      sessions: {
        include: { agent: true },
        orderBy: { createdAt: "asc" },
      },
      _count: {
        select: {
          events: true,
          fileChanges: true,
          testExecutions: true,
        },
      },
    },
    orderBy: { updatedAt: "desc" },
    take: 30,
  });
}

export async function promoteFileChange(
  db: PrismaClient,
  fileChangeId: string,
) {
  const fileChange = await db.fileChange.findUniqueOrThrow({
    where: { id: fileChangeId },
    include: {
      project: true,
      session: true,
      agent: true,
      run: true,
    },
  });

  const workspace = await validateWorkspacePath(fileChange.project.folderPath);
  if (workspace.status !== "connected" || !workspace.rootPath) {
    throw new Error(workspace.error ?? "Project workspace is not connected.");
  }

  await promoteSessionFile(
    fileChange.session.workspacePath,
    workspace.rootPath,
    fileChange.filePath,
  );

  const updated = await db.fileChange.update({
    where: { id: fileChange.id },
    data: {
      status: "promoted",
      approvedAt: fileChange.approvedAt ?? new Date(),
      promotedAt: new Date(),
    },
  });

  await appendRunEvent(db, {
    runId: fileChange.runId,
    agentId: fileChange.agentId,
    sessionId: fileChange.sessionId,
    type: "promotion.applied",
    title: `Promoted ${fileChange.filePath}`,
    content: `${fileChange.agent.name}'s changes were promoted to the integration workspace.`,
  });

  return updated;
}

export async function approveFileChange(
  db: PrismaClient,
  fileChangeId: string,
) {
  const fileChange = await db.fileChange.update({
    where: { id: fileChangeId },
    data: {
      status: "approved",
      approvedAt: new Date(),
    },
  });

  await appendRunEvent(db, {
    runId: fileChange.runId,
    agentId: fileChange.agentId,
    sessionId: fileChange.sessionId,
    type: "coordinator.approved",
    title: `Approved ${fileChange.filePath}`,
    content: `${fileChange.filePath} is approved and ready to promote.`,
  });

  return fileChange;
}

export async function rejectFileChange(
  db: PrismaClient,
  fileChangeId: string,
  reason?: string,
) {
  const fileChange = await db.fileChange.update({
    where: { id: fileChangeId },
    data: {
      status: "rejected",
      rejectedAt: new Date(),
    },
  });

  await appendRunEvent(db, {
    runId: fileChange.runId,
    agentId: fileChange.agentId,
    sessionId: fileChange.sessionId,
    type: "coordinator.rejected",
    title: `Rejected ${fileChange.filePath}`,
    content: reason ?? `${fileChange.filePath} needs additional changes.`,
  });

  return fileChange;
}

export async function reassignRunTask(
  db: PrismaClient,
  input: {
    taskId: string;
    agentId: string;
    sessionId?: string;
    note?: string;
  },
) {
  const task = await db.agentTask.findUniqueOrThrow({
    where: { id: input.taskId },
    include: {
      agent: true,
      run: true,
    },
  });
  const nextAgent = await db.agent.findUniqueOrThrow({
    where: { id: input.agentId },
  });

  const updatedTask = await db.agentTask.update({
    where: { id: task.id },
    data: {
      agentId: nextAgent.id,
      sessionId: input.sessionId ?? null,
      status: "pending",
      assignedBy: "coordinator",
      assignedByAgentId: task.run?.coordinatorAgentId ?? null,
    },
    include: {
      agent: true,
      session: true,
    },
  });

  if (task.runId) {
    await appendRunEvent(db, {
      runId: task.runId,
      agentId: nextAgent.id,
      sessionId: input.sessionId,
      type: "task.reassigned",
      title: `Reassigned ${task.title}`,
      content:
        input.note ??
        `${task.title} moved from ${task.agent.name} to ${nextAgent.name}.`,
      payload: {
        taskId: task.id,
        previousAgentId: task.agentId,
        nextAgentId: nextAgent.id,
      },
    });
  }

  return updatedTask;
}

function selectInitialAgents(agents: AgentRecord[], initialAgentIds: string[]) {
  if (initialAgentIds.length === 0) return [...agents];

  const selected = agents.filter((agent) => initialAgentIds.includes(agent.id));
  return selected.length > 0 ? selected : [...agents];
}

function buildPlanningPrompt(
  userPrompt: string,
  roster: Array<{ name: string; role: string }>,
  projectContext: string,
) {
  return `You are the coordinator for a real coding run.

PROJECT CONTEXT:
${projectContext || "No project context provided."}

TEAM:
${roster.map((agent) => `- ${agent.name} (${agent.role})`).join("\n")}

USER REQUEST:
${userPrompt}

You must:
1. Analyze the task
2. Assign concrete work to the right agents
3. If needed, spawn more agents using the coordinator directive JSON

Respond with:
- A concise plan
- A \`\`\`json block with:
{
  "delegations": [
    { "agentName": "<exact name>", "task": "<specific file-oriented deliverable>" }
  ]
}

If you need more agents, include the coordinator JSON block for newAgents/instructionUpdates too.`;
}

async function buildCodingPrompt(
  workspaceRoot: string,
  projectContext: string,
  originalPrompt: string,
  task: string,
) {
  const tree = await listWorkspaceTree(workspaceRoot, "", 2);
  const packageJson = await readOptionalFile(workspaceRoot, "package.json");
  const packageSnippet = packageJson
    ? `PACKAGE.JSON:\n${packageJson.slice(0, 3000)}`
    : "PACKAGE.JSON: unavailable";

  return `You are working in a real codebase. You must edit files directly by returning full file contents in fenced code blocks.

PROJECT CONTEXT:
${projectContext || "No project context provided."}

ORIGINAL USER REQUEST:
${originalPrompt}

YOUR TASK:
${task}

WORKSPACE TREE:
${renderTree(tree)}

${packageSnippet}

Rules:
- Return concrete code, not descriptions
- Use fenced code blocks with file paths, for example: \`\`\`tsx:src/app/page.tsx
- Include the complete file contents for every changed file
- Limit changes to the files required for this task
- If you make no file changes, explain why in plain text`;
}

async function reviewSessions(
  db: PrismaClient,
  runId: string,
  projectId: string,
  conversationId: string,
  coordinator: AgentRecord,
  coordinatorKey: string,
) {
  const run = await getRunById(db, runId);
  const reviewPayload = run.sessions
    .map((session) => {
      const files = session.fileChanges.map((change) => change.filePath).join(", ") || "No files";
      const tests = session.testExecutions
        .map((test) => `${test.command}: ${test.status}`)
        .join("; ") || "No tests";

      return `- ${session.agent.name} (${session.agent.role})\n  Files: ${files}\n  Tests: ${tests}`;
    })
    .join("\n");

  const reviewPrompt = `You are the coordinator reviewing a coding run.

SESSIONS:
${reviewPayload}

Reply with a \`\`\`json block:
{
  "reviews": [
    { "agentName": "<exact name>", "decision": "approve|revise", "notes": "<short reason>" }
  ]
}`;

  const startedAt = Date.now();
  const reviewResponse = await sendMessageToAgent(
    {
      id: coordinator.id,
      status: "thinking",
      provider: coordinator.provider as ProviderId,
      model: coordinator.model,
      systemPrompt: coordinator.systemPrompt,
      apiKey: coordinatorKey,
    },
    [{ role: "user", content: reviewPrompt }],
  );

  await persistAgentResponse({
    db,
    projectId,
    conversationId,
    agentId: coordinator.id,
    content: reviewResponse,
    metadata: "run-review",
    responseTimeMs: Date.now() - startedAt,
  });

  const parsed = parseJsonBlock(reviewResponse) as {
    reviews?: ReviewDecision[];
  } | null;

  if (parsed?.reviews && parsed.reviews.length > 0) {
    return parsed.reviews;
  }

  return run.sessions.map((session) => {
    const hasFailingTest = session.testExecutions.some((test) => test.status !== "passed");
    return {
      agentName: session.agent.name,
      decision: hasFailingTest ? "revise" : "approve",
      notes: hasFailingTest
        ? "Automated checks failed and need follow-up."
        : "Automated checks passed.",
    } satisfies ReviewDecision;
  });
}

function parseDelegations(
  response: string,
  fallbackAgents: AgentRecord[],
  userPrompt: string,
) {
  const parsed = parseJsonBlock(response) as {
    delegations?: Array<{ agentName: string; task: string }>;
  } | null;

  if (parsed?.delegations && parsed.delegations.length > 0) {
    return parsed.delegations;
  }

  return fallbackAgents.map((agent) => ({
    agentName: agent.name,
    task: userPrompt,
  }));
}

function parseJsonBlock(content: string) {
  const match = content.match(/```json\s*([\s\S]*?)```/);
  if (!match?.[1]) return null;

  try {
    return JSON.parse(match[1]) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function renderTree(
  nodes: Awaited<ReturnType<typeof listWorkspaceTree>>,
  indent = "",
): string {
  return nodes
    .map((node) => {
      if (node.type === "directory") {
        return `${indent}${node.name}/\n${renderTree(node.children ?? [], `${indent}  `)}`;
      }
      return `${indent}${node.name}`;
    })
    .join("\n");
}

async function readOptionalFile(rootPath: string, filePath: string) {
  try {
    return await readWorkspaceFile(rootPath, filePath);
  } catch {
    return null;
  }
}
