import type { PrismaClient } from "../../../generated/prisma";
import { getProvider, type ProviderId } from "../providers/registry";
import type { ChatMessage } from "../providers/base";
import { persistAgentResponse, touchConversation } from "./postProcess";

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
    agentState(lead, leadKey),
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
        agentState(agent, agentKey),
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
      const errMsg = `Error executing task: ${(e as Error).message}`;
      await persistAgentResponse({
        db,
        projectId: agent.projectId,
        conversationId,
        agentId: agent.id,
        targetAgentId: leadAgentId,
        content: errMsg,
        metadata: "delegation",
      });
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
    agentState(lead, leadKey),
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
  const results: Array<{ agentId: string; content: string }> = [];

  const initiatorKey = apiKeys[initiator.provider];
  if (!initiatorKey) throw new Error(`No API key for provider: ${initiator.provider}`);

  await db.agent.update({ where: { id: initiatorAgentId }, data: { status: "thinking" } });

  const initiatorResponse = await sendMessageToAgent(
    agentState(initiator, initiatorKey),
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
    agentState(target, targetKey),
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
