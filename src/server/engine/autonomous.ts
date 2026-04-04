import type { PrismaClient } from "../../../generated/prisma";
import { extendSystemPromptWithProjectState } from "./agentRoles";
import { sendMessageToAgent } from "./orchestrator";
import type { ProviderId } from "../providers/registry";
import { persistAgentResponse } from "./postProcess";

interface AgentRecord {
  id: string;
  name: string;
  role: string;
  provider: string;
  model: string;
  systemPrompt: string;
  color: string;
}

interface AutonomousProgress {
  phase: string;
  round: number;
  totalRounds: number;
  currentAgent: string | null;
  /** Names of agents currently executing in parallel. */
  activeAgents: string[];
  status: "running" | "paused" | "completed" | "error";
  log: Array<{ timestamp: string; agent: string; phase: string; summary: string }>;
}

function agentState(agent: AgentRecord, apiKey: string) {
  return {
    id: agent.id,
    status: "thinking" as const,
    provider: agent.provider as ProviderId,
    model: agent.model,
    systemPrompt: agent.systemPrompt,
    apiKey,
  };
}

/**
 * Autonomous multi-round build loop.
 *
 * The SR Dev (lead) runs a planning loop:
 *   Round 1: Analyze the full conversation so far, create sprint plan
 *   Round 2-N: Delegate tasks to agents, collect results, decide next sprint
 *   Final: SR Dev produces a final integration summary
 *
 * Each round saves messages to the conversation so the UI can poll and display them.
 */
export async function runAutonomousBuild(
  db: PrismaClient,
  conversationId: string,
  projectContext: string,
  leadAgent: AgentRecord,
  teamAgents: AgentRecord[],
  apiKeys: Record<string, string>,
  maxRounds: number = 3,
  onProgress?: (progress: AutonomousProgress) => void,
): Promise<{ rounds: number; messagesCreated: number }> {
  let messagesCreated = 0;
  const conversation = await db.conversation.findUniqueOrThrow({
    where: { id: conversationId },
    select: { projectId: true },
  });
  const projectId = conversation.projectId;
  const project = await db.project.findUniqueOrThrow({
    where: { id: projectId },
    select: {
      context: true,
      sharedMemory: true,
      teamLeadAgentId: true,
      teamLead: { select: { name: true } },
    },
  });
  const leadKey = apiKeys[leadAgent.provider];
  if (!leadKey) throw new Error(`No API key for lead agent provider: ${leadAgent.provider}`);

  const progress: AutonomousProgress = {
    phase: "initializing",
    round: 0,
    totalRounds: maxRounds,
    currentAgent: null,
    activeAgents: [],
    status: "running",
    log: [],
  };

  const notify = () => onProgress?.(progress);

  // Gather all prior messages for context
  const getHistory = async () => {
    const msgs = await db.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: "asc" },
      include: {
        senderAgent: { select: { name: true, role: true } },
      },
    });
    return msgs
      .map((m) => {
        const prefix = m.senderType === "user"
          ? "[User]"
          : `[${m.senderAgent?.name ?? "Agent"} (${m.senderAgent?.role ?? "unknown"})]`;
        return `${prefix}: ${m.content}`;
      })
      .join("\n\n---\n\n");
  };

  const saveMsg = async (
    senderAgentId: string,
    content: string,
    metadata: string,
    targetAgentId?: string,
  ) => {
    const sender = senderAgentId === leadAgent.id
      ? leadAgent
      : teamAgents.find((agent) => agent.id === senderAgentId);

    if (!sender) {
      throw new Error(`Unknown sender for autonomous message: ${senderAgentId}`);
    }

    await persistAgentResponse({
      db,
      projectId,
      conversationId,
      agentId: senderAgentId,
      targetAgentId,
      content,
      metadata,
    });
    messagesCreated++;
  };

  const teamRoster = teamAgents
    .map((a) => `- **${a.name}** (${a.role})`)
    .join("\n");

  // ════════════════════════════════════════
  // ROUND LOOP
  // ════════════════════════════════════════
  for (let round = 1; round <= maxRounds; round++) {
    progress.round = round;
    progress.phase = `sprint-${round}-planning`;
    progress.currentAgent = leadAgent.name;
    notify();

    await db.agent.update({ where: { id: leadAgent.id }, data: { status: "thinking" } });

    const history = await getHistory();

    // ── SR Dev creates sprint plan ──
    const sprintPrompt = round === 1
      ? `You are ${leadAgent.name}, the Senior Developer and Team Lead running an autonomous build.

PROJECT CONTEXT:
${projectContext}

CONVERSATION SO FAR:
${history}

YOUR TEAM:
${teamRoster}

This is **Sprint ${round} of ${maxRounds}**. You are running autonomously — no user input between sprints.

Create a sprint plan. For each team member, define a SPECIFIC, CONCRETE task that produces actual code, schemas, or designs. Each task should build on the previous conversation.

Respond with:
1. A brief sprint goal (1-2 sentences)
2. A JSON block:
\`\`\`json
{
  "sprintGoal": "...",
  "delegations": [
    { "agentName": "<exact name>", "task": "<specific deliverable — must be actual code/files/schemas>" }
  ]
}
\`\`\``
      : `You are ${leadAgent.name}, the Senior Developer and Team Lead running sprint ${round} of ${maxRounds}.

FULL BUILD HISTORY:
${history}

YOUR TEAM:
${teamRoster}

Review what was built in previous sprints. Now plan Sprint ${round}.
- What's done? What's missing?
- What should each agent build NEXT?
- Each task must produce ACTUAL CODE or concrete output.
- Build on what exists — don't repeat work.

Respond with:
1. Brief review of progress so far (2-3 sentences)
2. Sprint ${round} goal
3. JSON:
\`\`\`json
{
  "sprintGoal": "...",
  "progressReview": "...",
  "delegations": [
    { "agentName": "<exact name>", "task": "<specific deliverable>" }
  ]
}
\`\`\``;

    const sprintPlan = await sendMessageToAgent(
      agentState(
        {
          ...leadAgent,
          systemPrompt: extendSystemPromptWithProjectState(leadAgent.systemPrompt, {
            projectContext: project.context,
            sharedMemory: project.sharedMemory,
            isTeamLead: leadAgent.id === project.teamLeadAgentId,
            teamLeadName: project.teamLead?.name ?? null,
          }),
        },
        leadKey,
      ),
      [{ role: "user", content: sprintPrompt }],
    );

    await saveMsg(leadAgent.id, sprintPlan, "auto-sprint-plan");
    progress.log.push({
      timestamp: new Date().toISOString(),
      agent: leadAgent.name,
      phase: `sprint-${round}-plan`,
      summary: `Sprint ${round} plan created`,
    });

    await db.agent.update({ where: { id: leadAgent.id }, data: { status: "waiting" } });

    // ── Parse delegations ──
    let delegations: Array<{ agentName: string; task: string }> = [];
    try {
      const jsonMatch = sprintPlan.match(/```json\s*([\s\S]*?)```/);
      if (jsonMatch?.[1]) {
        const parsed = JSON.parse(jsonMatch[1]) as {
          delegations: Array<{ agentName: string; task: string }>;
        };
        delegations = parsed.delegations;
      }
    } catch {
      // Fallback: give everyone the same general task
      delegations = teamAgents.map((a) => ({
        agentName: a.name,
        task: `Continue building the ${a.role} portion of the project. Review prior messages and produce the next piece of work.`,
      }));
    }

    // ── Execute delegated tasks in parallel ──
    progress.phase = `sprint-${round}-execution`;
    progress.currentAgent = null;
    progress.activeAgents = [];
    notify();

    // Snapshot history once before parallel dispatch — all agents see same state
    const sprintHistory = await getHistory();

    const sprintPromises = delegations.map(async (delegation) => {
      const agent = teamAgents.find(
        (a) => a.name.toLowerCase() === delegation.agentName.toLowerCase(),
      );
      if (!agent) return;

      const agentKey = apiKeys[agent.provider];
      if (!agentKey) return;

      progress.activeAgents.push(agent.name);
      notify();

      await db.agent.update({ where: { id: agent.id }, data: { status: "thinking" } });

      try {
        const taskPrompt = `You are ${agent.name} (${agent.role}) on a development team led by ${leadAgent.name}.
This is Sprint ${round} of ${maxRounds} in an AUTONOMOUS BUILD — no user input, just build.

FULL BUILD HISTORY:
${sprintHistory}

YOUR TASK FROM THE LEAD:
"${delegation.task}"

IMPORTANT RULES:
- Produce ACTUAL CODE, not descriptions of what you would do
- Include file paths as comments (e.g., // src/components/Dashboard.tsx)
- Build on what was already produced in previous sprints
- If you're a designer, output component JSX/CSS. If you're a backend dev, output API routes/schemas. etc.
- Be thorough — this runs autonomously, so produce complete, working code.`;

        const response = await sendMessageToAgent(
          agentState(
            {
              ...agent,
              systemPrompt: extendSystemPromptWithProjectState(agent.systemPrompt, {
                projectContext: project.context,
                sharedMemory: project.sharedMemory,
                isTeamLead: agent.id === project.teamLeadAgentId,
                teamLeadName: project.teamLead?.name ?? null,
              }),
            },
            agentKey,
          ),
          [{ role: "user", content: taskPrompt }],
        );

        await saveMsg(agent.id, response, "auto-delegation", leadAgent.id);
        progress.log.push({
          timestamp: new Date().toISOString(),
          agent: agent.name,
          phase: `sprint-${round}-task`,
          summary: delegation.task.slice(0, 80),
        });
      } catch (e) {
        const errMsg = `Error: ${(e as Error).message}`;
        await saveMsg(agent.id, errMsg, "auto-delegation-error", leadAgent.id);
      } finally {
        await db.agent.update({ where: { id: agent.id }, data: { status: "idle" } });
        progress.activeAgents = progress.activeAgents.filter((n) => n !== agent.name);
        notify();
      }
    });

    await Promise.allSettled(sprintPromises);

    // ── SR Dev sprint review ──
    progress.phase = `sprint-${round}-review`;
    progress.currentAgent = leadAgent.name;
    notify();

    await db.agent.update({ where: { id: leadAgent.id }, data: { status: "thinking" } });

    const reviewHistory = await getHistory();

    const isLastRound = round === maxRounds;

    const reviewPrompt = isLastRound
      ? `You are ${leadAgent.name}. This was the FINAL sprint (${round} of ${maxRounds}).

FULL BUILD HISTORY:
${reviewHistory}

Produce a **FINAL BUILD SUMMARY**:
1. What was built (list all files/components produced)
2. What's working and what needs manual attention
3. Integration notes — how the pieces fit together
4. Remaining TODOs the user should handle
5. A recommended next steps list

Be thorough — this is the deliverable the user will use.`
      : `You are ${leadAgent.name}. Sprint ${round} is complete.

FULL BUILD HISTORY:
${reviewHistory}

Write a brief sprint review (3-5 sentences):
- What was accomplished?
- Any issues or conflicts?
- What's the priority for sprint ${round + 1}?

Keep it concise — the next sprint plan will follow.`;

    const review = await sendMessageToAgent(
      agentState(
        {
          ...leadAgent,
          systemPrompt: extendSystemPromptWithProjectState(leadAgent.systemPrompt, {
            projectContext: project.context,
            sharedMemory: project.sharedMemory,
            isTeamLead: leadAgent.id === project.teamLeadAgentId,
            teamLeadName: project.teamLead?.name ?? null,
          }),
        },
        leadKey,
      ),
      [{ role: "user", content: reviewPrompt }],
    );

    await saveMsg(
      leadAgent.id,
      review,
      isLastRound ? "auto-final-summary" : "auto-sprint-review",
    );

    progress.log.push({
      timestamp: new Date().toISOString(),
      agent: leadAgent.name,
      phase: isLastRound ? "final-summary" : `sprint-${round}-review`,
      summary: isLastRound ? "Final build summary" : `Sprint ${round} review`,
    });

    await db.agent.update({ where: { id: leadAgent.id }, data: { status: "idle" } });
  }

  progress.status = "completed";
  progress.phase = "done";
  progress.currentAgent = null;
  notify();

  return { rounds: maxRounds, messagesCreated };
}
