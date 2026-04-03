import type { PrismaClient } from "../../../generated/prisma";
import { extendSystemPromptWithProjectState } from "./agentRoles";
import { getProvider, type ProviderId } from "../providers/registry";
import type { ChatMessage, ToolDefinition, ToolResult } from "../providers/base";
import { isToolCallableProvider, classifyAIError } from "../providers/base";
import { persistAgentResponse, touchConversation } from "./postProcess";
import { createDefaultToolRegistry, type ToolExecutionContext } from "./tools";

export type AgentStatus = "idle" | "thinking" | "responding" | "waiting" | "error";

interface AgentState {
  id: string;
  status: AgentStatus;
  provider: ProviderId;
  model: string;
  systemPrompt: string;
  apiKey: string;
}

export async function sendMessageToAgent(
  agent: AgentState,
  messages: ChatMessage[],
): Promise<string> {
  const provider = getProvider(agent.provider, agent.apiKey);
  return provider.sendMessage({
    messages,
    model: agent.model,
    systemPrompt: agent.systemPrompt,
  });
}

export async function* streamMessageToAgent(
  agent: AgentState,
  messages: ChatMessage[],
) {
  const provider = getProvider(agent.provider, agent.apiKey);
  yield* provider.streamMessage({
    messages,
    model: agent.model,
    systemPrompt: agent.systemPrompt,
  });
}

const MAX_TOOL_ITERATIONS = 10;

/**
 * Send a message to an agent with tool-calling support.
 * If the provider supports tools (Anthropic, OpenAI), enters a tool execution loop.
 * Otherwise, falls back to plain sendMessage().
 *
 * Returns the final text response after all tool calls are resolved.
 * Also returns a log of all tool invocations for event tracking.
 */
export async function sendMessageToAgentWithTools(
  agent: AgentState,
  messages: ChatMessage[],
  toolDefs: ToolDefinition[],
  ctx: ToolExecutionContext,
): Promise<{ text: string; toolLog: Array<{ name: string; args: Record<string, unknown>; result: string; duration: number; isError: boolean }> }> {
  const provider = getProvider(agent.provider, agent.apiKey);

  if (!isToolCallableProvider(provider) || toolDefs.length === 0) {
    const text = await provider.sendMessage({
      messages,
      model: agent.model,
      systemPrompt: agent.systemPrompt,
    });
    return { text, toolLog: [] };
  }

  const registry = createDefaultToolRegistry();
  const toolLog: Array<{ name: string; args: Record<string, unknown>; result: string; duration: number; isError: boolean }> = [];
  let allText = "";
  let toolResults: ToolResult[] | undefined;

  for (let i = 0; i < MAX_TOOL_ITERATIONS; i++) {
    const response = await provider.sendMessageWithTools({
      messages,
      model: agent.model,
      systemPrompt: agent.systemPrompt,
      tools: toolDefs,
      toolResults,
    });

    allText += response.text;

    if (response.stopReason === "end_turn" || response.toolCalls.length === 0) {
      break;
    }

    // Execute each tool call
    const results: ToolResult[] = [];
    for (const tc of response.toolCalls) {
      const start = Date.now();
      const result = await registry.execute(tc.id, tc.name, tc.arguments, ctx);
      const duration = Date.now() - start;

      toolLog.push({
        name: tc.name,
        args: tc.arguments,
        result: result.content.slice(0, 500),
        duration,
        isError: result.isError ?? false,
      });

      results.push(result);
    }

    toolResults = results;

    // For the next iteration, we need to add the assistant's tool-use response
    // and the tool results to the message history. The provider handles this
    // internally via toolResults, so we just continue the loop.
  }

  return { text: allText, toolLog };
}

function agentState(
  agent: { id: string; provider: string; model: string; systemPrompt: string },
  apiKey: string,
): AgentState {
  return {
    id: agent.id,
    status: "thinking",
    provider: agent.provider as ProviderId,
    model: agent.model,
    systemPrompt: agent.systemPrompt,
    apiKey,
  };
}

/**
 * Team delegation flow:
 * 1. User sends prompt
 * 2. Lead agent (SR Dev) analyzes and creates a delegation plan
 * 3. Each delegated agent receives their specific task
 * 4. Lead agent collects all responses and produces a final summary
 */
export async function runTeamDelegation(
  db: PrismaClient,
  conversationId: string,
  userPrompt: string,
  leadAgentId: string,
  teamAgentIds: string[],
  apiKeys: Record<string, string>,
): Promise<{
  messages: Array<{ agentId: string; agentName: string; content: string; phase: string }>;
}> {
  const lead = await db.agent.findUniqueOrThrow({ where: { id: leadAgentId } });
  const teamAgents = await db.agent.findMany({ where: { id: { in: teamAgentIds } } });
  const project = await db.project.findUniqueOrThrow({
    where: { id: lead.projectId },
    select: {
      context: true,
      sharedMemory: true,
      teamLeadAgentId: true,
      teamLead: { select: { name: true } },
    },
  });
  const results: Array<{ agentId: string; agentName: string; content: string; phase: string }> = [];

  const leadKey = apiKeys[lead.provider];
  if (!leadKey) {
    // Collect all missing providers for a helpful error
    const allProviders = new Set([lead.provider, ...teamAgents.map((a) => a.provider)]);
    const missing = [...allProviders].filter((p) => !apiKeys[p]);
    throw new Error(
      `Missing API keys for: ${missing.join(", ")}. Go to Settings and add them before chatting.`,
    );
  }

  // Save user message
  await db.message.create({
    data: {
      conversationId,
      senderType: "user",
      content: userPrompt,
      role: "user",
    },
  });
  await touchConversation(db, conversationId);

  // ── Phase 1: Lead analyzes and creates delegation plan ──
  await db.agent.update({ where: { id: leadAgentId }, data: { status: "thinking" } });

  const teamRoster = teamAgents.map((a) => `- ${a.name} (${a.role})`).join("\n");

  const planPrompt = `You are the Senior Developer leading this team. A user has made a request.
Your job is to:
1. Analyze the request
2. Break it into specific tasks for each team member
3. Output a JSON block with delegations

Your team:
${teamRoster}

User request: "${userPrompt}"

Respond with TWO parts:
FIRST: A brief analysis of the request (2-3 sentences).
THEN: A JSON block (wrapped in \`\`\`json ... \`\`\`) with this structure:
\`\`\`json
{
  "delegations": [
    { "agentName": "<name>", "task": "<specific task description>" }
  ]
}
\`\`\`

Be specific in each task. Tell each agent exactly what they need to produce.`;

  const leadAnalysis = await sendMessageToAgent(
    agentState(
      {
        ...lead,
        systemPrompt: extendSystemPromptWithProjectState(lead.systemPrompt, {
          projectContext: project.context,
          sharedMemory: project.sharedMemory,
          isTeamLead: lead.id === project.teamLeadAgentId,
          teamLeadName: project.teamLead?.name ?? null,
        }),
      },
      leadKey,
    ),
    [{ role: "user", content: planPrompt }],
  );

  await persistAgentResponse({
    db,
    projectId: lead.projectId,
    conversationId,
    agentId: leadAgentId,
    content: leadAnalysis,
    metadata: "lead-plan",
  });

  results.push({ agentId: leadAgentId, agentName: lead.name, content: leadAnalysis, phase: "plan" });
  await db.agent.update({ where: { id: leadAgentId }, data: { status: "waiting" } });

  // ── Phase 2: Parse delegations and dispatch to team ──
  let delegations: Array<{ agentName: string; task: string }> = [];
  try {
    const jsonMatch = leadAnalysis.match(/```json\s*([\s\S]*?)```/);
    if (jsonMatch?.[1]) {
      const parsed = JSON.parse(jsonMatch[1]) as { delegations: Array<{ agentName: string; task: string }> };
      delegations = parsed.delegations;
    }
  } catch {
    // If JSON parsing fails, send the full prompt to all agents
    delegations = teamAgents.map((a) => ({
      agentName: a.name,
      task: userPrompt,
    }));
  }

  // Execute delegated tasks
  for (const delegation of delegations) {
    const agent = teamAgents.find(
      (a) => a.name.toLowerCase() === delegation.agentName.toLowerCase(),
    );
    if (!agent) continue;

    const agentKey = apiKeys[agent.provider];
    if (!agentKey) continue;

    await db.agent.update({ where: { id: agent.id }, data: { status: "thinking" } });

    try {
      const taskPrompt = `You are ${agent.name} (${agent.role}) on a development team led by ${lead.name} (Senior Developer).

The user's original request: "${userPrompt}"

${lead.name} has delegated this specific task to you:
"${delegation.task}"

Complete your task thoroughly. Be specific and produce concrete output (code, designs, specs, etc).
Address your response back to the team.`;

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

      await persistAgentResponse({
        db,
        projectId: agent.projectId,
        conversationId,
        agentId: agent.id,
        targetAgentId: leadAgentId,
        content: response,
        metadata: "delegation",
      });

      results.push({ agentId: agent.id, agentName: agent.name, content: response, phase: "delegation" });
    } catch (e) {
      const classified = classifyAIError(e, agent.provider ?? "unknown", agent.model ?? undefined);
      const errMsg = `[${classified.type}] ${classified.message}`;
      await persistAgentResponse({
        db,
        projectId: agent.projectId,
        conversationId,
        agentId: agent.id,
        targetAgentId: leadAgentId,
        content: errMsg,
        metadata: "delegation",
      });
      // Emit structured error event if we have a runId in context
      try {
        await db.runEvent.create({
          data: {
            runId: conversationId, // best-effort: use conversationId as fallback
            type: classified.type,
            title: `${agent.name}: ${classified.type}`,
            content: classified.message,
            agentId: agent.id,
            payload: JSON.stringify({ provider: classified.provider, model: classified.model, retryable: classified.retryable, statusCode: classified.statusCode }),
          },
        });
      } catch { /* ignore if runEvent table doesn't have this run */ }
      results.push({ agentId: agent.id, agentName: agent.name, content: errMsg, phase: "delegation" });
    } finally {
      await db.agent.update({ where: { id: agent.id }, data: { status: "idle" } });
    }
  }

  // ── Phase 3: Lead collects and summarizes ──
  await db.agent.update({ where: { id: leadAgentId }, data: { status: "thinking" } });

  const teamResponses = results
    .filter((r) => r.phase === "delegation")
    .map((r) => `### ${r.agentName}\n${r.content}`)
    .join("\n\n---\n\n");

  const summaryPrompt = `You are ${lead.name}, the Senior Developer leading this team.

The user originally asked: "${userPrompt}"

Your team has completed their tasks. Here are their responses:

${teamResponses}

Now produce a final summary that:
1. Synthesizes all the work done
2. Highlights key decisions and outputs
3. Notes any conflicts or gaps between team members' work
4. Provides next steps or action items

Be concise but thorough. This is the final deliverable to the user.`;

  const summary = await sendMessageToAgent(
    agentState(
      {
        ...lead,
        systemPrompt: extendSystemPromptWithProjectState(lead.systemPrompt, {
          projectContext: project.context,
          sharedMemory: project.sharedMemory,
          isTeamLead: lead.id === project.teamLeadAgentId,
          teamLeadName: project.teamLead?.name ?? null,
        }),
      },
      leadKey,
    ),
    [{ role: "user", content: summaryPrompt }],
  );

  await persistAgentResponse({
    db,
    projectId: lead.projectId,
    conversationId,
    agentId: leadAgentId,
    content: summary,
    metadata: "lead-summary",
  });

  results.push({ agentId: leadAgentId, agentName: lead.name, content: summary, phase: "summary" });
  await db.agent.update({ where: { id: leadAgentId }, data: { status: "idle" } });

  return { messages: results };
}

export async function runInterAgentConversation(
  db: PrismaClient,
  conversationId: string,
  initiatorAgentId: string,
  targetAgentId: string,
  prompt: string,
  apiKeys: Record<string, string>,
): Promise<{ messages: Array<{ agentId: string; content: string }> }> {
  const initiator = await db.agent.findUniqueOrThrow({ where: { id: initiatorAgentId } });
  const target = await db.agent.findUniqueOrThrow({ where: { id: targetAgentId } });
  const project = await db.project.findUniqueOrThrow({
    where: { id: initiator.projectId },
    select: {
      context: true,
      sharedMemory: true,
      teamLeadAgentId: true,
      teamLead: { select: { name: true } },
    },
  });
  const results: Array<{ agentId: string; content: string }> = [];

  const initiatorKey = apiKeys[initiator.provider];
  if (!initiatorKey) throw new Error(`No API key for provider: ${initiator.provider}`);

  await db.agent.update({ where: { id: initiatorAgentId }, data: { status: "thinking" } });

  const initiatorResponse = await sendMessageToAgent(
    agentState(
      {
        ...initiator,
        systemPrompt: extendSystemPromptWithProjectState(initiator.systemPrompt, {
          projectContext: project.context,
          sharedMemory: project.sharedMemory,
          isTeamLead: initiator.id === project.teamLeadAgentId,
          teamLeadName: project.teamLead?.name ?? null,
        }),
      },
      initiatorKey,
    ),
    [{ role: "user", content: prompt }],
  );

  await persistAgentResponse({
    db,
    projectId: initiator.projectId,
    conversationId,
    agentId: initiatorAgentId,
    targetAgentId,
    content: initiatorResponse,
  });

  results.push({ agentId: initiatorAgentId, content: initiatorResponse });
  await db.agent.update({ where: { id: initiatorAgentId }, data: { status: "idle" } });

  // Target responds
  const targetKey = apiKeys[target.provider];
  if (!targetKey) throw new Error(`No API key for provider: ${target.provider}`);

  await db.agent.update({ where: { id: targetAgentId }, data: { status: "thinking" } });

  const targetResponse = await sendMessageToAgent(
    agentState(
      {
        ...target,
        systemPrompt: extendSystemPromptWithProjectState(target.systemPrompt, {
          projectContext: project.context,
          sharedMemory: project.sharedMemory,
          isTeamLead: target.id === project.teamLeadAgentId,
          teamLeadName: project.teamLead?.name ?? null,
        }),
      },
      targetKey,
    ),
    [{ role: "user", content: `Message from ${initiator.name} (${initiator.role}):\n\n${initiatorResponse}` }],
  );

  await persistAgentResponse({
    db,
    projectId: target.projectId,
    conversationId,
    agentId: targetAgentId,
    targetAgentId: initiatorAgentId,
    content: targetResponse,
  });

  results.push({ agentId: targetAgentId, content: targetResponse });
  await db.agent.update({ where: { id: targetAgentId }, data: { status: "idle" } });

  return { messages: results };
}
