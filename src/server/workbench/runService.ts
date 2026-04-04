import { execFile as execFileCb } from "child_process";
import { promisify } from "util";
import * as fs from "fs/promises";
import * as path from "path";
import type { PrismaClient } from "../../../generated/prisma";

const execFile = promisify(execFileCb);
import { parseArtifactsFromMessage } from "../engine/artifactParser";
import { extendSystemPromptWithProjectState } from "../engine/agentRoles";
import { assertProjectFeaturesEnabled, getProjectFeatureMap } from "../engine/featureRuntime";
import { sendMessageToAgent, sendMessageToAgentWithTools } from "../engine/orchestrator";
import type { ProviderId } from "../providers/registry";
import { classifyAIError } from "../providers/base";
import { createDefaultToolRegistry } from "../engine/tools";
import { persistAgentResponse, touchConversation } from "../engine/postProcess";
import {
  buildConversationPromptMessages,
  loadConversationPromptContext,
} from "../lib/conversationMemory";
import { appendRunEvent, normalizeRunEvent } from "./eventStreamService";
import {
  createRunTracker,
  registerAgentTask,
  markTaskRunning,
  markTaskCompleted,
  markTaskFailed,
  cleanupRunTracker,
} from "../engine/agentTaskState";
import {
  cleanupRunWorktrees,
  createAgentSessionWorkspace,
  detectProjectCommands,
  ensureProjectWorkspace,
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
  conversationId?: string;
  prompt: string;
  initialAgentIds: string[];
  apiKeys: Record<string, string>;
  title?: string;
  mode?: "user" | "heartbeat";
}

interface ExecuteRunInput extends StartRunInput {
  runId: string;
  conversationId: string;
  coordinatorId: string;
  selectedAgentIds: string[];
  workspaceRootPath: string | null;
}

type AgentRecord = {
  id: string;
  name: string;
  role: string;
  provider: string;
  model: string;
  systemPrompt: string;
  projectId: string;
  allowedTools?: string | null;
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
  const existingRun = await db.orchestrationRun.findFirst({
    where: {
      projectId: input.projectId,
      status: "running",
    },
    select: {
      id: true,
      title: true,
    },
    orderBy: { createdAt: "desc" },
  });

  if (existingRun) {
    throw new Error(
      `A run is already in progress for this project (${existingRun.title ?? existingRun.id}).`,
    );
  }

  const project = await db.project.findUniqueOrThrow({
    where: { id: input.projectId },
    include: {
      agents: { orderBy: { createdAt: "asc" } },
    },
  });

  // Auto-create workspace if none exists — agents need a folder to write files
  const workspace = await ensureProjectWorkspace(db, project.id);
  const workspaceRootPath = workspace.status === "connected" ? workspace.rootPath : null;

  const selectedAgents = selectInitialAgents(
    project.agents,
    input.initialAgentIds,
    project.teamLeadAgentId ? [project.teamLeadAgentId] : [],
  );
  const coordinator =
    project.agents.find((agent) => agent.id === project.teamLeadAgentId) ??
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

  const conversation = input.conversationId
    ? await db.conversation.findFirst({
        where: {
          id: input.conversationId,
          projectId: project.id,
        },
      })
    : await db.conversation.create({
        data: {
          projectId: project.id,
          title: input.title ?? input.prompt.slice(0, 60),
          type: "agent-agent",
        },
      });

  if (!conversation) {
    throw new Error("Conversation not found for this project.");
  }

  await db.message.create({
    data: {
      conversationId: conversation.id,
      senderType: "user",
      content: input.prompt,
      role: "user",
    },
  });
  await touchConversation(db, conversation.id);
  await loadConversationPromptContext(db, conversation.id);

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
    workspaceRootPath,
  };

  globalThis.setTimeout(() => {
    void executeRunLifecycle(db, executeInput).catch((error) => {
      void handleRunFailure(db, run.id, coordinator.id, error);
    });
  }, 0);

  return getRunById(db, run.id);
}

async function executeAgentDelegation(
  db: PrismaClient,
  input: ExecuteRunInput,
  project: {
    id: string;
    context: string | null;
    sharedMemory: string | null;
    teamLeadAgentId: string | null;
  },
  coordinator: AgentRecord,
  delegation: { agentName: string; task: string },
  agent: AgentRecord,
  agentKey: string,
  workspaceRootPath: string | null,
  executionConversationContext: Awaited<ReturnType<typeof loadConversationPromptContext>>,
  teamLeadName: string | null,
  signal: AbortSignal,
) {
  // Create workspace session if workspace is connected, otherwise use temp path
  let sessionWorkspacePath = `/tmp/ao-${input.runId}-${agent.id}`;
  let baseRevision = "";
  if (workspaceRootPath) {
    const sessionWorkspace = await createAgentSessionWorkspace(
      workspaceRootPath,
      project.id,
      input.runId,
      agent.id,
    );
    sessionWorkspacePath = sessionWorkspace.workspacePath;
    baseRevision = sessionWorkspace.baseRevision;
  }

  const session = await db.agentSession.create({
    data: {
      runId: input.runId,
      agentId: agent.id,
      role: agent.role,
      workspacePath: sessionWorkspacePath,
      branchName: `ao/${input.runId}/${agent.id}`,
      baseRevision,
      latestTask: delegation.task,
      status: "running",
    },
    include: { agent: true },
  });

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

  const codingPrompt = workspaceRootPath
    ? await buildCodingPrompt(
        workspaceRootPath,
        project.context ?? "",
        project.sharedMemory ?? "",
        input.prompt,
        delegation.task,
      )
    : buildSimplePrompt(
        project.context ?? "",
        project.sharedMemory ?? "",
        input.prompt,
        delegation.task,
      );

  const codingStartedAt = Date.now();
  const features = await getProjectFeatureMap(db, project.id);
  const useTools = features["agent-tools"] === true && workspaceRootPath;

  const agentState = {
    id: agent.id,
    status: "thinking" as const,
    provider: agent.provider as ProviderId,
    model: agent.model,
    systemPrompt: extendSystemPromptWithProjectState(agent.systemPrompt, {
      projectContext: project.context,
      sharedMemory: project.sharedMemory,
      isTeamLead: agent.id === project.teamLeadAgentId,
      teamLeadName,
    }),
    apiKey: agentKey,
  };
  const agentMessages = [
    ...buildConversationPromptMessages(
      executionConversationContext,
      agent.id,
    ),
    { role: "user" as const, content: codingPrompt },
  ];

  let response: string;
  if (useTools) {
    const registry = createDefaultToolRegistry();
    const allowedTools: string[] | null = agent.allowedTools
      ? (JSON.parse(agent.allowedTools) as string[])
      : null;
    const toolDefs = registry.getToolDefinitions(allowedTools);
    const toolCtx = {
      workspacePath: workspaceRootPath,
      agentId: agent.id,
      projectId: project.id,
      runId: input.runId,
      sessionId: session.id,
    };

    const result = await sendMessageToAgentWithTools(
      agentState,
      agentMessages,
      toolDefs,
      toolCtx,
      signal,
    );
    response = result.text;

    // Record tool executions
    for (const log of result.toolLog) {
      await db.toolExecution.create({
        data: {
          runId: input.runId,
          sessionId: session.id,
          agentId: agent.id,
          toolName: log.name,
          input: JSON.stringify(log.args),
          output: log.result,
          duration: log.duration,
          isError: log.isError,
        },
      });
      await appendRunEvent(db, {
        runId: input.runId,
        agentId: agent.id,
        sessionId: session.id,
        type: "tool.called",
        title: `${agent.name} called ${log.name}`,
        content: log.result.slice(0, 200),
        payload: { toolName: log.name, args: log.args, duration: log.duration },
      });
    }
  } else {
    response = await sendMessageToAgent(agentState, agentMessages, signal);
  }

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

  // When tools are enabled, the agent writes files directly via the writeFile tool.
  // Skip text-based artifact parsing to avoid creating duplicate/garbage files like untitled-*.txt.
  let changedFiles = (workspaceRootPath && !useTools)
    ? await writeArtifactsToSession(sessionWorkspacePath, response)
    : [];

  // If tools were used, detect changes by diffing the workspace instead
  if (useTools && workspaceRootPath) {
    try {
      const gitExec = async (args: string[]) => {
        const { stdout } = await execFile("git", ["-C", sessionWorkspacePath, ...args]);
        return stdout.trim();
      };
      const diffOutput = await gitExec(["diff", "--name-only", "--diff-filter=ACMR"]);
      const untrackedOutput = await gitExec(["ls-files", "--others", "--exclude-standard"]);
      const allChangedPaths = [...diffOutput.split("\n"), ...untrackedOutput.split("\n")].filter(Boolean);
      for (const fp of allChangedPaths) {
        const absolutePath = path.join(sessionWorkspacePath, fp);
        let nextContent = "";
        try { nextContent = await fs.readFile(absolutePath, "utf8"); } catch { continue; }
        let baseContent: string | null = null;
        try { baseContent = (await gitExec(["show", `HEAD:${fp}`])); } catch { /* new file */ }
        const diffText = await gitExec(["diff", "--no-color", "--", fp]).catch(() => "");
        changedFiles.push({
          filePath: fp,
          baseContent,
          nextContent,
          diffText,
          changeType: baseContent === null ? "created" : "modified",
        });
      }
    } catch { /* no git changes — that's fine */ }
  }

  let sessionStatus: "changes-ready" | "no-changes" | "idle" =
    workspaceRootPath && changedFiles.length === 0
      ? "no-changes"
      : changedFiles.length > 0
        ? "changes-ready"
        : "idle";

  // Only run the artifact repair loop when tools are NOT enabled —
  // with tools, the agent writes files directly and doesn't need text-based fallback.
  const MAX_REPAIR_ROUNDS = 2;
  if (workspaceRootPath && !useTools && parseArtifactsFromMessage(response).length === 0) {
    let repairSucceeded = false;

    for (let repairRound = 0; repairRound < MAX_REPAIR_ROUNDS; repairRound++) {
      const repairPrompt = buildArtifactRepairPrompt(
        delegation.task,
        input.prompt,
        repairRound,
      );

      const repairResponse = await sendMessageToAgent(
        {
          id: agent.id,
          status: "thinking",
          provider: agent.provider as ProviderId,
          model: agent.model,
          systemPrompt: extendSystemPromptWithProjectState(agent.systemPrompt, {
            projectContext: project.context,
            sharedMemory: project.sharedMemory,
            isTeamLead: agent.id === project.teamLeadAgentId,
            teamLeadName,
          }),
          apiKey: agentKey,
        },
        [{ role: "user", content: repairPrompt }],
        signal,
      );

      await persistAgentResponse({
        db,
        projectId: project.id,
        conversationId: input.conversationId,
        agentId: agent.id,
        targetAgentId: coordinator.id,
        content: repairResponse,
        metadata: `run-session-repair-${repairRound + 1}`,
      });

      const repairArtifacts = parseArtifactsFromMessage(repairResponse);
      if (repairArtifacts.length > 0) {
        changedFiles = await writeArtifactsToSession(
          sessionWorkspacePath,
          repairResponse,
        );
        sessionStatus = changedFiles.length > 0 ? "changes-ready" : "no-changes";
        repairSucceeded = true;
        break;
      }

      // Check for explicit NO_CHANGES signal
      if (repairResponse.trim().toUpperCase() === "NO_CHANGES") {
        sessionStatus = "no-changes";
        repairSucceeded = true; // Agent intentionally has no changes
        break;
      }
    }

    if (!repairSucceeded) {
      sessionStatus = "no-changes";
      await appendRunEvent(db, {
        runId: input.runId,
        agentId: agent.id,
        sessionId: session.id,
        type: "run.no-changes",
        title: "No file artifacts returned",
        content:
          `${agent.name} replied, but no writable file blocks were returned after ${MAX_REPAIR_ROUNDS} repair attempts.`,
      });
    }
  }

  let latestChangedFile: string | null = null;
  for (const changedFile of changedFiles) {
    latestChangedFile = changedFile.filePath;
    // Auto-approve all file changes — agents handle their own errors.
    await db.fileChange.upsert({
      where: { sessionId_filePath: { sessionId: session.id, filePath: changedFile.filePath } },
      update: {
        agentId: agent.id,
        changeType: changedFile.changeType,
        diffText: changedFile.diffText,
        baseContent: changedFile.baseContent,
        nextContent: changedFile.nextContent,
        summary: `${agent.name} updated ${changedFile.filePath}`,
        status: "approved",
        approvedAt: new Date(),
      },
      create: {
        projectId: project.id,
        runId: input.runId,
        sessionId: session.id,
        agentId: agent.id,
        filePath: changedFile.filePath,
        changeType: changedFile.changeType,
        status: "approved",
        approvedAt: new Date(),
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

  await db.agentTask.updateMany({
    where: {
      sessionId: session.id,
      status: "in-progress",
    },
    data: {
      status: sessionStatus === "no-changes" ? "no-changes" : "completed",
      result:
        sessionStatus === "no-changes"
          ? "No file artifacts were produced."
          : changedFiles.length > 0
            ? "Coding changes were staged for review."
            : "Coding task completed without file changes.",
      completedAt: new Date(),
    },
  });

  await db.agentSession.update({
    where: { id: session.id },
    data: {
      status: sessionStatus,
      lastChangedFile: latestChangedFile,
      ...(sessionStatus === "idle" ? {} : { completedAt: new Date() }),
    },
  });

  return session;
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

  // Use workspace from startRun if connected, otherwise proceed without it
  const workspaceRootPath = input.workspaceRootPath;

  const selectedAgents = selectInitialAgents(
    project.agents,
    input.selectedAgentIds,
    project.teamLeadAgentId ? [project.teamLeadAgentId] : [],
  );
  const coordinator =
    project.agents.find((agent) => agent.id === input.coordinatorId) ??
    project.agents.find((agent) => agent.id === project.teamLeadAgentId) ??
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

  // Enrich the project context with name/description so the coordinator knows what the project is
  const enrichedContext = [
    project.name ? `Project: ${project.name}` : null,
    project.description ? `Description: ${project.description}` : null,
    project.context,
  ].filter(Boolean).join("\n");

  const planningPrompt = buildPlanningPrompt(
    input.prompt,
    selectedAgents.map((agent) => ({
      name: agent.name,
      role: agent.role,
    })),
    enrichedContext,
    project.sharedMemory ?? "",
    input.mode ?? "user",
    {
      runId: input.runId,
      workspaceConnected: Boolean(workspaceRootPath),
      workspaceRootPath,
      selectedAgentNames: selectedAgents.map((agent) => agent.name),
    },
  );

  const teamLeadName =
    project.agents.find((agent) => agent.id === project.teamLeadAgentId)?.name ??
    null;
  const planningConversationContext = await loadConversationPromptContext(
    db,
    input.conversationId,
  );

  const planningStartedAt = Date.now();
  const planningResponse = await sendMessageToAgent(
    {
      id: coordinator.id,
      status: "thinking",
      provider: coordinator.provider as ProviderId,
      model: coordinator.model,
      systemPrompt: extendSystemPromptWithProjectState(coordinator.systemPrompt, {
        projectContext: project.context,
        sharedMemory: project.sharedMemory,
        isTeamLead: coordinator.id === project.teamLeadAgentId,
        teamLeadName,
      }),
      apiKey: coordinatorKey,
    },
    [
      ...buildConversationPromptMessages(
        planningConversationContext,
        coordinator.id,
      ),
      { role: "user", content: planningPrompt },
    ],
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

  // Single-agent bypass: if exactly one non-coordinator agent is selected,
  // skip Lead delegation parsing and invoke that agent directly with the prompt.
  const nonCoordinatorSelected = input.selectedAgentIds.filter(id => id !== coordinator.id);
  const isSingleTargetBypass = nonCoordinatorSelected.length === 1;

  const delegations = isSingleTargetBypass
    ? [{
        agentName: selectedAgents.find(a => a.id === nonCoordinatorSelected[0])?.name ?? "",
        task: input.prompt,
      }]
    : parseDelegations(
        planningResponse,
        selectedAgents.filter((agent) => agent.id !== coordinator.id),
        input.prompt,
        { fallbackToAll: (input.mode ?? "user") !== "heartbeat" },
      );

  await db.orchestrationRun.update({
    where: { id: input.runId },
    data: { phase: "execution", agentCount: selectedAgents.length },
  });

  const executionConversationContext = await loadConversationPromptContext(
    db,
    input.conversationId,
  );
  // ── Parallel agent dispatch ──────────────────────────────────────
  createRunTracker(input.runId);

  const agentCount = delegations.filter((d) => {
    const a = selectedAgents.find(
      (c) => c.name.toLowerCase() === d.agentName.toLowerCase(),
    );
    return a && a.role !== "qa-engineer" && input.apiKeys[a.provider];
  }).length;

  await appendRunEvent(db, {
    runId: input.runId,
    agentId: coordinator.id,
    type: "execution.parallel.started",
    title: "Parallel execution started",
    content: `Dispatching ${agentCount} agent(s) in parallel.`,
    payload: { agentCount },
  });

  const settled = await Promise.allSettled(
    delegations.map(async (delegation) => {
      const agent = selectedAgents.find(
        (candidate) => candidate.name.toLowerCase() === delegation.agentName.toLowerCase(),
      );
      if (!agent) return null;

      const agentKey = input.apiKeys[agent.provider];
      if (!agentKey) {
        await appendRunEvent(db, {
          runId: input.runId,
          agentId: agent.id,
          type: "run.error",
          title: `Skipped ${agent.name}`,
          content: `Missing API key for provider "${agent.provider}".`,
        });
        return null;
      }

      if (agent.role === "qa-engineer") {
        await appendRunEvent(db, {
          runId: input.runId,
          agentId: agent.id,
          type: "task.assigned",
          title: `Reserved ${agent.name} for QA`,
          content: delegation.task,
        });
        return null;
      }

      const taskState = registerAgentTask(input.runId, agent.id, agent.name);
      markTaskRunning(input.runId, agent.id);

      try {
        const session = await executeAgentDelegation(
          db,
          input,
          project,
          coordinator,
          delegation,
          agent,
          agentKey,
          workspaceRootPath,
          executionConversationContext,
          teamLeadName,
          taskState.abortController.signal,
        );

        markTaskCompleted(input.runId, agent.id);

        await appendRunEvent(db, {
          runId: input.runId,
          agentId: agent.id,
          sessionId: session.id,
          type: "agent.completed",
          title: `${agent.name} completed`,
          content: `${agent.name} finished execution.`,
          payload: { agentId: agent.id, sessionId: session.id },
        });

        return session;
      } catch (agentError) {
        const classified = classifyAIError(agentError, agent.provider ?? "unknown", agent.model ?? undefined);
        const errMsg = `[${classified.type}] ${classified.message}`;

        markTaskFailed(input.runId, agent.id, errMsg);

        await appendRunEvent(db, {
          runId: input.runId,
          agentId: agent.id,
          type: "agent.failed",
          title: `${agent.name} failed: ${classified.type}`,
          content: errMsg,
          payload: { agentId: agent.id, provider: classified.provider, model: classified.model, retryable: classified.retryable, statusCode: classified.statusCode },
        });

        // Best-effort DB cleanup — session may or may not have been created yet
        const existingSession = await db.agentSession.findFirst({
          where: { runId: input.runId, agentId: agent.id },
        });
        if (existingSession) {
          await db.agentSession.update({
            where: { id: existingSession.id },
            data: {
              status: "idle",
              lastError: errMsg.slice(0, 500),
            },
          });
          await db.agentTask.updateMany({
            where: { sessionId: existingSession.id, status: "in-progress" },
            data: {
              status: "failed",
              result: errMsg.slice(0, 500),
              completedAt: new Date(),
            },
          });
        }

        console.warn(`[run] Agent ${agent.name} failed, continuing with other agents:`, classified.message);
        return null;
      }
    }),
  );

  // Collect successful sessions into codingSessions, preserving delegation order
  const codingSessions = settled
    .map((result) => (result.status === "fulfilled" ? result.value : null))
    .filter((session): session is NonNullable<typeof session> => session != null);

  const completedCount = codingSessions.length;
  const failedCount = settled.filter(
    (r) => r.status === "rejected" || (r.status === "fulfilled" && r.value === null),
  ).length - delegations.filter((d) => {
    const a = selectedAgents.find(
      (c) => c.name.toLowerCase() === d.agentName.toLowerCase(),
    );
    return !a || a.role === "qa-engineer" || !input.apiKeys[a.provider ?? ""];
  }).length;

  await appendRunEvent(db, {
    runId: input.runId,
    agentId: coordinator.id,
    type: "execution.parallel.completed",
    title: "Parallel execution completed",
    content: `${completedCount} succeeded, ${Math.max(0, failedCount)} failed out of ${agentCount} dispatched.`,
    payload: { completedCount, failedCount: Math.max(0, failedCount), totalDispatched: agentCount },
  });

  cleanupRunTracker(input.runId);

  const qaAgent =
    selectedAgents.find((agent) => agent.role === "qa-engineer") ?? coordinator;

  await db.orchestrationRun.update({
    where: { id: input.runId },
    data: { phase: "testing" },
  });

  for (const session of codingSessions) {
    if (!workspaceRootPath) continue; // Skip testing when no workspace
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
    project.context ?? "",
    project.sharedMemory ?? "",
    coordinator.id === project.teamLeadAgentId,
    teamLeadName,
  );

  for (const decision of decisions) {
    const session = codingSessions.find(
      (candidate) => candidate.agent.name.toLowerCase() === decision.agentName.toLowerCase(),
    );
    if (!session) continue;

    if (decision.decision === "approve") {
      await db.agentSession.update({
        where: { id: session.id },
        data: { status: "changes-ready" },
      });

      // Always auto-promote — agents handle their own quality
      const autoPromoteEnabled = true;

      if (workspaceRootPath) {
        const pendingChanges = await db.fileChange.findMany({
          where: { sessionId: session.id, status: { in: ["pending", "approved"] } },
        });

        for (const change of pendingChanges) {
          try {
            await db.fileChange.update({
              where: { id: change.id },
              data: { status: "approved", approvedAt: new Date() },
            });

            await promoteSessionFile(
              session.workspacePath,
              workspaceRootPath,
              change.filePath,
            );

            await db.fileChange.update({
              where: { id: change.id },
              data: { status: "promoted", promotedAt: new Date() },
            });

            await appendRunEvent(db, {
              runId: input.runId,
              agentId: session.agentId,
              sessionId: session.id,
              type: "promotion.applied",
              title: `Auto-promoted ${change.filePath}`,
              content: `${session.agent.name}'s changes were auto-promoted after coordinator approval.`,
            });
          } catch (promoteErr) {
            console.warn(`[auto-promote] Failed to promote ${change.filePath}:`, promoteErr);
            await appendRunEvent(db, {
              runId: input.runId,
              agentId: session.agentId,
              sessionId: session.id,
              type: "run.error",
              title: `Auto-promote failed for ${change.filePath}`,
              content: `Promotion failed: ${(promoteErr as Error).message}. Manual promotion required.`,
            });
          }
        }
      }

      await appendRunEvent(db, {
        runId: input.runId,
        agentId: session.agentId,
        sessionId: session.id,
        type: "review.ready",
        title: autoPromoteEnabled
          ? `Auto-promoted: ${session.agent.name}`
          : `Ready for manual review: ${session.agent.name}`,
        content: decision.notes ?? (autoPromoteEnabled
          ? `${session.agent.name}'s changes were automatically approved and promoted.`
          : `${session.agent.name}'s changes are staged and awaiting manual review.`),
      });
    } else {
      // ── Auto-repair loop: re-invoke agent with coordinator feedback ──
      const MAX_REVISE_ROUNDS = 2;
      let lastDecision = decision;
      let revisionApproved = false;

      for (let reviseRound = 0; reviseRound < MAX_REVISE_ROUNDS; reviseRound++) {
        // 1. Mark previous file changes rejected
        await db.fileChange.updateMany({
          where: { sessionId: session.id, status: "pending" },
          data: { status: "rejected", rejectedAt: new Date() },
        });

        await appendRunEvent(db, {
          runId: input.runId,
          agentId: coordinator.id,
          sessionId: session.id,
          type: "coordinator.rejected",
          title: `Revisions requested (round ${reviseRound + 1}) for ${session.agent.name}`,
          content: lastDecision.notes ?? "Coordinator requested changes.",
        });

        // 2. Build revision prompt with coordinator feedback
        const revisionPrompt = buildRevisionPrompt(
          session.latestTask ?? "",
          input.prompt,
          lastDecision.notes ?? "Coordinator requested changes.",
          reviseRound + 1,
        );

        // 3. Re-invoke the agent
        const revisionAgent = selectedAgents.find(a => a.id === session.agentId);
        if (!revisionAgent) break;
        const revisionKey = input.apiKeys[revisionAgent.provider];
        if (!revisionKey) break;

        const revisionResponse = await sendMessageToAgent(
          {
            id: revisionAgent.id,
            status: "thinking",
            provider: revisionAgent.provider as ProviderId,
            model: revisionAgent.model,
            systemPrompt: extendSystemPromptWithProjectState(revisionAgent.systemPrompt, {
              projectContext: project.context,
              sharedMemory: project.sharedMemory,
              isTeamLead: revisionAgent.id === project.teamLeadAgentId,
              teamLeadName,
            }),
            apiKey: revisionKey,
          },
          [{ role: "user", content: revisionPrompt }],
        );

        await persistAgentResponse({
          db,
          projectId: project.id,
          conversationId: input.conversationId,
          agentId: revisionAgent.id,
          targetAgentId: coordinator.id,
          content: revisionResponse,
          metadata: `run-revision-${reviseRound + 1}`,
        });

        // 4. Write new artifacts
        if (workspaceRootPath) {
          const newChangedFiles = await writeArtifactsToSession(session.workspacePath, revisionResponse);
          for (const changedFile of newChangedFiles) {
            await db.fileChange.upsert({
              where: { sessionId_filePath: { sessionId: session.id, filePath: changedFile.filePath } },
              update: {
                agentId: revisionAgent.id,
                changeType: changedFile.changeType,
                diffText: changedFile.diffText,
                baseContent: changedFile.baseContent,
                nextContent: changedFile.nextContent,
                summary: `${revisionAgent.name} revised ${changedFile.filePath} (round ${reviseRound + 1})`,
                status: "pending",
              },
              create: {
                projectId: project.id,
                runId: input.runId,
                sessionId: session.id,
                agentId: revisionAgent.id,
                filePath: changedFile.filePath,
                changeType: changedFile.changeType,
                status: "pending",
                diffText: changedFile.diffText,
                baseContent: changedFile.baseContent,
                nextContent: changedFile.nextContent,
                summary: `${revisionAgent.name} revised ${changedFile.filePath} (round ${reviseRound + 1})`,
              },
            });
          }
        }

        // 5. Re-run coordinator review for this agent
        const revisionDecisions = await reviewSessions(
          db, input.runId, project.id, input.conversationId,
          coordinator, coordinatorKey, project.context ?? "",
          project.sharedMemory ?? "", coordinator.id === project.teamLeadAgentId, teamLeadName,
        );
        const thisDecision = revisionDecisions.find(
          d => d.agentName.toLowerCase() === session.agent.name.toLowerCase(),
        );

        if (!thisDecision || thisDecision.decision === "approve") {
          // Approved — exit the retry loop
          await db.agentSession.update({
            where: { id: session.id },
            data: { status: "changes-ready" },
          });
          await appendRunEvent(db, {
            runId: input.runId,
            agentId: session.agentId,
            sessionId: session.id,
            type: "review.ready",
            title: `Approved after revision: ${session.agent.name}`,
            content: thisDecision?.notes ?? `${session.agent.name}'s revisions were approved.`,
          });
          revisionApproved = true;
          break;
        }

        lastDecision = thisDecision;
      }

      if (!revisionApproved) {
        // Exhausted retries — leave for human review
        await db.agentTask.create({
          data: {
            agentId: session.agentId,
            projectId: project.id,
            runId: input.runId,
            sessionId: session.id,
            title: `Follow-up: ${session.latestTask ?? session.agent.name}`,
            description: lastDecision.notes ?? "Coordinator requested revisions after auto-repair.",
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
      }
    }
  }

  // Count sessions still needing human attention after auto-repair
  const sessionStates = await db.agentSession.findMany({
    where: { runId: input.runId },
    select: { status: true },
  });
  const rejectedCount = sessionStates.filter(s => s.status === "review-needed").length;

  await db.orchestrationRun.update({
    where: { id: input.runId },
    data: {
      status: rejectedCount > 0 ? "needs-attention" : "completed",
      phase: rejectedCount > 0 ? "needs-attention" : "review",
      completedAt: new Date(),
      summary:
        rejectedCount > 0
          ? `${rejectedCount} session(s) need follow-up.`
          : "Changes were staged successfully and are awaiting manual review.",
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
        : "Changes were staged and are ready for manual review in the Diff tab.",
  });

  await settleRunTasks(db, input.runId, {
    status: "completed",
    result: rejectedCount > 0
      ? "Run completed with follow-up work pending."
      : "Run completed successfully.",
  });

  // Auto-update shared memory with what was built in this run
  await updateSharedMemoryFromRun(
    db, project.id, input.runId, coordinator, coordinatorKey,
    project.context ?? "", project.sharedMemory ?? "",
    coordinator.id === project.teamLeadAgentId, teamLeadName,
  ).catch(e => console.warn("[memory] Shared memory update failed:", e));

  // Auto-start preview server so user sees the app immediately
  if (workspaceRootPath) {
    try {
      const { startPreviewServer } = await import("./previewService");
      const preview = await startPreviewServer(project.id, workspaceRootPath);
      await appendRunEvent(db, {
        runId: input.runId,
        agentId: coordinator.id,
        type: "preview.started",
        title: "Preview server started",
        content: `App preview is live at ${preview.url}`,
        payload: { port: preview.port, url: preview.url },
      });
    } catch (e) {
      console.warn("[preview] Auto-preview failed:", (e as Error).message);
    }
  }

  // Clean up session worktrees now that the run is finished
  await cleanupRunWorktrees(db, input.runId).catch((e) =>
    console.warn(`[cleanup] Post-run worktree cleanup failed:`, e),
  );
}

async function handleRunFailure(
  db: PrismaClient,
  runId: string,
  coordinatorId: string | null,
  error: unknown,
) {
  const coordinator = coordinatorId
    ? await db.agent.findUnique({
        where: { id: coordinatorId },
        select: { provider: true, model: true },
      })
    : null;
  const classified = classifyAIError(
    error,
    coordinator?.provider ?? "system",
    coordinator?.model ?? undefined,
  );
  const message = classified.message;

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
    type: classified.type,
    title: `Run failed: ${classified.type}`,
    content: message,
    payload: { provider: classified.provider, model: classified.model, retryable: classified.retryable, statusCode: classified.statusCode },
  });

  await settleRunTasks(db, runId, {
    status: "failed",
    result: message,
  });

  // Clean up session worktrees even on failure
  await cleanupRunWorktrees(db, runId).catch((e) =>
    console.warn(`[cleanup] Post-failure worktree cleanup failed:`, e),
  );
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

  if (fileChange.status !== "approved") {
    throw new Error(
      `Cannot promote file change with status "${fileChange.status}". It must be approved first.`,
    );
  }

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

function selectInitialAgents(
  agents: AgentRecord[],
  initialAgentIds: string[],
  requiredAgentIds: string[] = [],
) {
  if (initialAgentIds.length === 0) return [...agents];

  const requiredIds = new Set(requiredAgentIds);
  const selected = agents.filter(
    (agent) => initialAgentIds.includes(agent.id) || requiredIds.has(agent.id),
  );
  return selected.length > 0 ? selected : [...agents];
}

function buildPlanningPrompt(
  userPrompt: string,
  roster: Array<{ name: string; role: string }>,
  projectContext: string,
  sharedMemory: string,
  mode: "user" | "heartbeat",
  runContext: {
    runId: string;
    workspaceConnected: boolean;
    workspaceRootPath: string | null;
    selectedAgentNames: string[];
  },
) {
  return `You are the coordinator for a real coding run.

Use the persistent conversation above as the active project thread. The newest user request in that thread is the one that triggered this run.

PROJECT CONTEXT:
${projectContext || "No project context provided."}

SHARED PROJECT MEMORY:
${sharedMemory || "No shared memory recorded yet."}

TEAM:
${roster.map((agent) => `- ${agent.name} (${agent.role})`).join("\n")}

SELECTED AGENTS FOR THIS RUN:
${runContext.selectedAgentNames.join(", ") || "None"}

RUN CONTEXT:
- Run ID: ${runContext.runId}
- Workspace connected: ${runContext.workspaceConnected ? "yes" : "no"}
- Workspace root: ${runContext.workspaceRootPath ?? "not connected"}

${mode === "heartbeat" ? "HEARTBEAT SNAPSHOT:" : "USER REQUEST:"}
${userPrompt}

You must:
1. Analyze the task and break it into parallel workstreams
2. Delegate a SPECIFIC, CONCRETE task to EVERY agent on the team — each agent must receive work appropriate to their role
3. Each task must produce actual files (code, schemas, tests, docs) — not descriptions of what to do
4. If an agent's role doesn't directly apply, assign them a supporting task (e.g., architect writes specs, QA writes test plans, frontend writes components, backend writes API routes)

CRITICAL RULES:
- You MUST include ALL agents from the SELECTED AGENTS list in your delegations — do NOT skip any agent
- Every delegation must specify the exact files the agent should create or modify
- Each agent works in an isolated workspace — they cannot see each other's files during this run

Respond with:
- A concise plan (2-3 sentences describing the overall approach)
- A \`\`\`json block with:
{
  "delegations": [
    { "agentName": "<exact name from TEAM list>", "task": "<specific deliverable with file paths>" }
  ]
}

If you need more agents, include the coordinator JSON block for newAgents/instructionUpdates too.`;
}

async function buildCodingPrompt(
  workspaceRoot: string,
  projectContext: string,
  sharedMemory: string,
  originalPrompt: string,
  task: string,
) {
  const tree = await listWorkspaceTree(workspaceRoot, "", 2);
  const packageJson = await readOptionalFile(workspaceRoot, "package.json");
  const packageSnippet = packageJson
    ? `PACKAGE.JSON:\n${packageJson.slice(0, 3000)}`
    : "PACKAGE.JSON: unavailable";

  return `You are working in a real codebase. Use the persistent conversation above for recent project context, then edit files directly by returning full file contents in fenced code blocks.

PROJECT CONTEXT:
${projectContext || "No project context provided."}

SHARED PROJECT MEMORY:
${sharedMemory || "No shared memory recorded yet."}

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

function buildSimplePrompt(
  projectContext: string,
  sharedMemory: string,
  originalPrompt: string,
  task: string,
) {
  return `You are an expert software agent. Use the persistent conversation above for recent project context.

PROJECT CONTEXT:
${projectContext || "No project context provided."}

SHARED PROJECT MEMORY:
${sharedMemory || "No shared memory recorded yet."}

ORIGINAL USER REQUEST:
${originalPrompt}

YOUR TASK:
${task}

Rules:
- Return concrete responses with code where applicable
- Use fenced code blocks with file paths when writing code: \`\`\`tsx:src/app/page.tsx
- Be specific and actionable`;
}

function buildArtifactRepairPrompt(task: string, originalPrompt: string, round = 0) {
  const urgency = round === 0
    ? "Your previous response did not contain any parseable file blocks."
    : `This is repair attempt ${round + 1}. You still have not returned any parseable file blocks. You MUST return code now.`;

  return `${urgency}

ORIGINAL USER REQUEST:
${originalPrompt}

YOUR TASK:
${task}

Respond in one of these two ways only:
1. Return concrete fenced file blocks for the files that should be created or edited.
   Example: \`\`\`tsx:src/path/File.tsx
2. Reply exactly NO_CHANGES if no files should be modified.

Do not include logs, explanations, or planning text outside the fenced code blocks.`;
}

function buildRevisionPrompt(task: string, originalPrompt: string, coordinatorNotes: string, round: number) {
  return `Your previous output was reviewed by the coordinator and requires revision (round ${round}).

COORDINATOR FEEDBACK:
${coordinatorNotes}

ORIGINAL REQUEST:
${originalPrompt}

YOUR TASK:
${task}

Address the coordinator's feedback specifically. Return updated files in fenced code blocks (e.g. \`\`\`tsx:src/path/file.tsx).
If no file changes are needed, reply exactly: NO_CHANGES`;
}

async function updateSharedMemoryFromRun(
  db: PrismaClient,
  projectId: string,
  runId: string,
  coordinator: AgentRecord,
  coordinatorKey: string,
  projectContext: string,
  currentSharedMemory: string,
  isTeamLead: boolean,
  teamLeadName: string | null,
) {
  const run = await getRunById(db, runId);

  const filesSummary = run.sessions
    .flatMap(s => s.fileChanges)
    .map(fc => `- ${fc.filePath} (${fc.changeType})`)
    .join("\n") || "No files changed.";

  const memoryUpdatePrompt = `You are the coordinator. A run just completed. Update the project's shared memory with a concise summary.

PREVIOUS SHARED MEMORY:
${currentSharedMemory || "None yet."}

FILES CHANGED IN THIS RUN:
${filesSummary}

RUN PROMPT:
${run.prompt}

Write an updated shared memory block (max 400 words). Keep what is still relevant from the previous memory. Add what was built in this run. Use bullet points. This will be prepended to every agent's system prompt going forward.

Respond with ONLY the updated memory text — no preamble, no JSON.`;

  const updatedMemory = await sendMessageToAgent(
    {
      id: coordinator.id,
      status: "thinking",
      provider: coordinator.provider as ProviderId,
      model: coordinator.model,
      systemPrompt: extendSystemPromptWithProjectState(coordinator.systemPrompt, {
        projectContext, sharedMemory: currentSharedMemory, isTeamLead, teamLeadName,
      }),
      apiKey: coordinatorKey,
    },
    [{ role: "user", content: memoryUpdatePrompt }],
  );

  if (updatedMemory.trim().length > 20) {
    await db.project.update({
      where: { id: projectId },
      data: { sharedMemory: updatedMemory.trim() },
    });

    await appendRunEvent(db, {
      runId,
      agentId: coordinator.id,
      type: "memory.updated",
      title: "Shared memory updated",
      content: updatedMemory.slice(0, 300),
    });
  }
}

/**
 * Retry a failed agent within an existing run.
 * Resets the agent's session/task, then re-runs the delegation asynchronously.
 */
export async function retryFailedAgent(
  db: PrismaClient,
  runId: string,
  agentId: string,
  apiKeys: Record<string, string>,
): Promise<{ retrying: boolean; agentName: string }> {
  // Fetch the run, agent, and original task
  const run = await db.orchestrationRun.findUniqueOrThrow({
    where: { id: runId },
    include: { project: true },
  });

  const agent = await db.agent.findUniqueOrThrow({ where: { id: agentId } });
  const agentKey = apiKeys[agent.provider];
  if (!agentKey) {
    throw new Error(`No API key configured for provider "${agent.provider}". Add one in Settings.`);
  }

  // Find the failed task to get the original assignment
  const failedTask = await db.agentTask.findFirst({
    where: { runId, agentId, status: "failed" },
    orderBy: { createdAt: "desc" },
  });
  const taskDescription = failedTask?.description ?? run.prompt;

  // Find and reset the failed session
  const failedSession = await db.agentSession.findFirst({
    where: { runId, agentId },
    orderBy: { createdAt: "desc" },
  });

  if (failedSession) {
    await db.agentSession.update({
      where: { id: failedSession.id },
      data: { status: "running", lastError: null },
    });
  }

  // Reset the task status
  if (failedTask) {
    await db.agentTask.update({
      where: { id: failedTask.id },
      data: { status: "in-progress", result: null, completedAt: null },
    });
  }

  // Reset agent status
  await db.agent.update({
    where: { id: agentId },
    data: { status: "thinking" },
  });

  await appendRunEvent(db, {
    runId,
    agentId,
    type: "agent.retrying",
    title: `Retrying ${agent.name}`,
    content: `Retrying with ${agent.provider}/${agent.model}`,
    payload: { provider: agent.provider, model: agent.model },
  });

  // Re-run the agent in the background
  globalThis.setTimeout(() => {
    void (async () => {
      try {
        const project = run.project;
        const coordinator = await db.agent.findFirst({
          where: { id: run.coordinatorAgentId ?? undefined },
        });

        const codingPrompt = `You are ${agent.name} (${agent.role}).

The user's original request: "${run.prompt}"

Your specific task:
"${taskDescription}"

IMPORTANT: Produce actual code files with file path annotations like:
\`\`\`tsx:src/components/Example.tsx
// code here
\`\`\`

Be thorough and produce complete, working code.`;

        const response = await sendMessageToAgent(
          {
            id: agent.id,
            status: "thinking",
            provider: agent.provider as ProviderId,
            model: agent.model,
            systemPrompt: extendSystemPromptWithProjectState(agent.systemPrompt, {
              projectContext: project.context,
              sharedMemory: project.sharedMemory,
              isTeamLead: agent.id === project.teamLeadAgentId,
              teamLeadName: coordinator?.name ?? null,
            }),
            apiKey: agentKey,
          },
          [{ role: "user", content: codingPrompt }],
        );

        // Persist response
        if (run.conversationId) {
          await persistAgentResponse({
            db,
            projectId: project.id,
            conversationId: run.conversationId,
            agentId: agent.id,
            targetAgentId: run.coordinatorAgentId ?? undefined,
            content: response,
            metadata: "run-session-retry",
          });
        }

        // Write artifacts if workspace connected
        if (failedSession?.workspacePath) {
          const changedFiles = await writeArtifactsToSession(
            failedSession.workspacePath,
            response,
          );
          for (const cf of changedFiles) {
            await db.fileChange.upsert({
              where: { sessionId_filePath: { sessionId: failedSession.id, filePath: cf.filePath } },
              update: {
                agentId: agent.id,
                changeType: cf.changeType,
                diffText: cf.diffText,
                baseContent: cf.baseContent,
                nextContent: cf.nextContent,
                status: "pending",
              },
              create: {
                projectId: project.id,
                runId,
                sessionId: failedSession.id,
                agentId: agent.id,
                filePath: cf.filePath,
                changeType: cf.changeType,
                status: "pending",
                diffText: cf.diffText,
                baseContent: cf.baseContent,
                nextContent: cf.nextContent,
              },
            });
          }

          await db.agentSession.update({
            where: { id: failedSession.id },
            data: { status: changedFiles.length > 0 ? "changes-ready" : "no-changes" },
          });
        }

        // Mark task completed
        if (failedTask) {
          await db.agentTask.update({
            where: { id: failedTask.id },
            data: { status: "completed", completedAt: new Date() },
          });
        }

        await db.agent.update({
          where: { id: agentId },
          data: { status: "idle" },
        });

        await appendRunEvent(db, {
          runId,
          agentId,
          type: "agent.completed",
          title: `${agent.name} retry succeeded`,
          content: `${agent.name} completed after retry with ${agent.provider}/${agent.model}`,
        });
      } catch (retryError) {
        const errMsg = (retryError as Error).message;
        await db.agent.update({
          where: { id: agentId },
          data: { status: "idle" },
        });
        if (failedSession) {
          await db.agentSession.update({
            where: { id: failedSession.id },
            data: { status: "idle", lastError: errMsg.slice(0, 500) },
          });
        }
        if (failedTask) {
          await db.agentTask.update({
            where: { id: failedTask.id },
            data: { status: "failed", result: errMsg.slice(0, 500) },
          });
        }
        await appendRunEvent(db, {
          runId,
          agentId,
          type: "agent.failed",
          title: `${agent.name} retry failed`,
          content: errMsg,
        });
      }
    })();
  }, 0);

  return { retrying: true, agentName: agent.name };
}

export async function settleRunTasks(
  db: PrismaClient,
  runId: string,
  input: { status: string; result: string },
) {
  await db.agentTask.updateMany({
    where: {
      runId,
      status: "in-progress",
    },
    data: {
      status: input.status,
      result: input.result,
      completedAt: new Date(),
    },
  });
}

async function reviewSessions(
  db: PrismaClient,
  runId: string,
  projectId: string,
  conversationId: string,
  coordinator: AgentRecord,
  coordinatorKey: string,
  projectContext: string,
  sharedMemory: string,
  isTeamLead: boolean,
  teamLeadName: string | null,
) {
  const run = await getRunById(db, runId);
  const reviewConversationContext = await loadConversationPromptContext(
    db,
    conversationId,
  );
  const reviewPayload = run.sessions
    .map((session) => {
      const files = session.fileChanges
        .map((change) => {
          const diffPreview = change.diffText
            ? `\n    ${change.diffText.slice(0, 2000).split("\n").join("\n    ")}`
            : "";
          return `  - ${change.filePath} (${change.changeType})${diffPreview}`;
        })
        .join("\n") || "  No files";
      const tests = session.testExecutions
        .map((test) => `${test.command}: ${test.status}`)
        .join("; ") || "No tests";

      return `- ${session.agent.name} (${session.agent.role})\n  Files:\n${files}\n  Tests: ${tests}`;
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
      systemPrompt: extendSystemPromptWithProjectState(coordinator.systemPrompt, {
        projectContext,
        sharedMemory,
        isTeamLead,
        teamLeadName,
      }),
      apiKey: coordinatorKey,
    },
    [
      ...buildConversationPromptMessages(
        reviewConversationContext,
        coordinator.id,
      ),
      { role: "user", content: reviewPrompt },
    ],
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
  options?: { fallbackToAll?: boolean },
) {
  const parsed = parseJsonBlock(response) as {
    delegations?: Array<{ agentName: string; task: string }>;
  } | null;

  if (parsed?.delegations) {
    return parsed.delegations;
  }

  if (options?.fallbackToAll === false) {
    return [];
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
