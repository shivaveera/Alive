import type { AgentScore } from "../../../generated/prisma";

interface AgentTaskInfo {
  title: string;
  status: string;
  priority: number;
}

/**
 * Build a scored instruction prompt that prepends scoring rules ("top north")
 * to the agent's existing system prompt.
 */
export function buildScoredPrompt(
  agentName: string,
  role: string,
  existingSystemPrompt: string,
  score: AgentScore | null,
  tasks: AgentTaskInfo[],
  teamRankings?: Array<{ name: string; totalPoints: number }>,
): string {
  const currentPoints = score?.totalPoints ?? 0;
  const rank = teamRankings
    ? teamRankings.findIndex((r) => r.name === agentName) + 1
    : null;
  const totalAgents = teamRankings?.length ?? 0;

  const pendingTasks = tasks.filter((t) => t.status === "pending" || t.status === "in-progress");

  const scoringBlock = `
=== PERFORMANCE SCORING (READ THIS FIRST) ===

You are ${agentName} (${role}). You earn points for every action:
  +10 pts  Task completed successfully
  +5 pts   Fast response (under 10 seconds)
  +1-5 pts Quality bonus (clean code, thorough work)
  -2 pts   Slow response
  -5 pts   Failure or incomplete work

Current Score: ${currentPoints} pts${rank ? ` | Rank: #${rank} of ${totalAgents}` : ""}
Tasks Completed: ${score?.tasksCompleted ?? 0}

HIGH SCORERS GET PRIORITY TASKS. Work fast, work well, earn points.

=== COMMUNICATION RULES ===
Keep chat focused on: tests, planning, work quality, task management.
No off-topic discussion. Be concise and action-oriented.

${pendingTasks.length > 0 ? `=== YOUR CURRENT TASKS ===\n${pendingTasks.map((t, i) => `${i + 1}. [${t.status.toUpperCase()}] ${t.title}`).join("\n")}\n` : ""}
=== YOUR ROLE & INSTRUCTIONS ===
`.trim();

  return `${scoringBlock}\n\n${existingSystemPrompt}`;
}
