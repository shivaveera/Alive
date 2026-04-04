import type { ToolDefinition, ToolResult } from "../../providers/base";

export interface ToolExecutionContext {
  workspacePath: string | null;
  agentId: string;
  projectId: string;
  runId?: string;
  sessionId?: string;
  /** Optional abort signal for cancellation support. */
  signal?: AbortSignal;
}

export interface ToolHandler {
  definition: ToolDefinition;
  /** Execute the tool and return a text result. */
  execute(
    args: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<string>;
  /** Permission categories required (e.g. "filesystem.read", "command.execute"). */
  permissions?: string[];
}

export type { ToolDefinition, ToolResult };
