import type { PrismaClient } from "../../../generated/prisma";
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

  const planningPrompt = buildPlanningPrompt(
    input.prompt,
    selectedAgents.map((agent) => ({
      name: agent.name,
      role: agent.role,
    })),
    project.context ?? "",
    project.sharedMemory ?? "",
    input.mode ?? "user",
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

  const delegations = parseDelegations(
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

    // Wrap each agent's execution in try/catch so one failure doesn't kill the whole run
    try {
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
      response = await sendMessageToAgent(agentState, agentMessages);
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

    let changedFiles = workspaceRootPath
      ? await writeArtifactsToSession(sessionWorkspacePath, response)
      : [];
    let sessionStatus: "changes-ready" | "no-changes" | "idle" =
      workspaceRootPath && changedFiles.length === 0
        ? "no-changes"
        : changedFiles.length > 0
          ? "changes-ready"
          : "idle";

    if (workspaceRootPath && parseArtifactsFromMessage(response).length === 0) {
      const repairPrompt = buildArtifactRepairPrompt(
        delegation.task,
        input.prompt,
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
      );

      await persistAgentResponse({
        db,
        projectId: project.id,
        conversationId: input.conversationId,
        agentId: agent.id,
        targetAgentId: coordinator.id,
        content: repairResponse,
        metadata: "run-session-repair",
      });

      const repairArtifacts = parseArtifactsFromMessage(repairResponse);
      if (repairArtifacts.length > 0) {
        changedFiles = await writeArtifactsToSession(
          sessionWorkspacePath,
          repairResponse,
        );
        sessionStatus = changedFiles.length > 0 ? "changes-ready" : "no-changes";
      } else {
        sessionStatus = "no-changes";
        await appendRunEvent(db, {
          runId: input.runId,
          agentId: agent.id,
          sessionId: session.id,
          type: "run.no-changes",
          title: "No file artifacts returned",
          content:
            `${agent.name} replied, but no writable file blocks were returned after a repair pass.`,
        });
      }
    }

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
    } catch (agentError) {
      // Isolate the failure to this agent — mark session and task as failed,
      // log a run event, and let the remaining agents continue.
      const classified = classifyAIError(agentError, agent.provider ?? "unknown", agent.model ?? undefined);
      const errMsg = `[${classified.type}] ${classified.message}`;

      await appendRunEvent(db, {
        runId: input.runId,
        agentId: agent.id,
        sessionId: session.id,
        type: classified.type,
        title: `${agent.name} failed: ${classified.type}`,
        content: errMsg,
        payload: { provider: classified.provider, model: classified.model, retryable: classified.retryable, statusCode: classified.statusCode },
      });

      await db.agentSession.update({
        where: { id: session.id },
        data: {
          status: "idle",
          lastError: errMsg.slice(0, 500),
        },
      });

      await db.agentTask.updateMany({
        where: { sessionId: session.id, status: "in-progress" },
        data: {
          status: "failed",
          result: errMsg.slice(0, 500),
          completedAt: new Date(),
        },
      });

      console.warn(`[run] Agent ${agent.name} failed, continuing with other agents:`, classified.message);
    }
  }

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

        if (change.nextContent && workspaceRootPath) {
          await promoteSessionFile(
            session.workspacePath,
            workspaceRootPath,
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

  await settleRunTasks(db, input.runId, {
    status: "completed",
    result: rejectedCount > 0
      ? "Run completed with follow-up work pending."
      : "Run completed successfully.",
  });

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
  const classified = classifyAIError(error, "unknown");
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
) {
  return `You are the coordinator for a real coding run.

Use the persistent conversation above as the active project thread. The newest user request in that thread is the one that triggered this run.

PROJECT CONTEXT:
${projectContext || "No project context provided."}

SHARED PROJECT MEMORY:
${sharedMemory || "No shared memory recorded yet."}

TEAM:
${roster.map((agent) => `- ${agent.name} (${agent.role})`).join("\n")}

${mode === "heartbeat" ? "HEARTBEAT SNAPSHOT:" : "USER REQUEST:"}
${userPrompt}

You must:
1. Analyze the task
2. Assign concrete work to the right agents
3. If needed, spawn more agents using the coordinator directive JSON
4. If there is no meaningful work to trigger right now, return an empty delegations array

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

function buildArtifactRepairPrompt(task: string, originalPrompt: string) {
  return `Your previous response did not contain any parseable file blocks.

ORIGINAL USER REQUEST:
${originalPrompt}

YOUR TASK:
${task}

Respond in one of these two ways only:
1. Return concrete fenced file blocks for the files that should be created or edited.
2. Reply exactly NO_CHANGES if no files should be modified.

Do not include logs, explanations, or planning text outside the fenced code blocks.`;
}

async function settleRunTasks(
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
