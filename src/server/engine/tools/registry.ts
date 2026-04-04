import type { ToolDefinition, ToolResult } from "../../providers/base";
import type { ToolHandler, ToolExecutionContext } from "./types";
import { ALL_BUILTIN_TOOLS } from "./builtinTools";

export class ToolRegistry {
  private tools = new Map<string, ToolHandler>();

  register(handler: ToolHandler): void {
    this.tools.set(handler.definition.name, handler);
  }

  get(name: string): ToolHandler | undefined {
    return this.tools.get(name);
  }

  /** Get tool definitions, optionally filtered by an allowlist of names. */
  getToolDefinitions(allowedNames?: string[] | null): ToolDefinition[] {
    const entries = [...this.tools.values()];
    if (allowedNames && allowedNames.length > 0) {
      const allowed = new Set(allowedNames);
      return entries
        .filter((h) => allowed.has(h.definition.name))
        .map((h) => h.definition);
    }
    return entries.map((h) => h.definition);
  }

  /** Execute a tool by name and return a ToolResult. */
  async execute(
    toolCallId: string,
    name: string,
    args: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<ToolResult> {
    if (ctx.signal?.aborted) {
      return { toolCallId, content: "Task was cancelled.", isError: true };
    }

    const handler = this.tools.get(name);
    if (!handler) {
      return {
        toolCallId,
        content: `Unknown tool: ${name}. Available tools: ${[...this.tools.keys()].join(", ")}`,
        isError: true,
      };
    }

    const start = Date.now();
    try {
      const content = await handler.execute(args, ctx);
      return { toolCallId, content };
    } catch (e) {
      return {
        toolCallId,
        content: `Tool error: ${(e as Error).message}`,
        isError: true,
      };
    }
  }
}

/** Create a registry pre-loaded with all built-in tools. */
export function createDefaultToolRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  for (const tool of ALL_BUILTIN_TOOLS) {
    registry.register(tool);
  }
  return registry;
}
