import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { execFile as execFileCb } from "node:child_process";
import type { ToolHandler, ToolExecutionContext } from "./types";
import {
  listWorkspaceTree,
  readWorkspaceFile,
  runWorkspaceCommand,
} from "../../workbench/workspaceService";

const execFile = promisify(execFileCb);

function requireWorkspace(ctx: ToolExecutionContext): string {
  if (!ctx.workspacePath) {
    throw new Error("No workspace connected — this tool requires a project folder.");
  }
  return ctx.workspacePath;
}

/** Resolve a relative path safely within the workspace root (prevent traversal). */
function safeResolve(root: string, relative: string): string {
  const normalizedRoot = path.resolve(root);
  const absolute = path.resolve(normalizedRoot, relative || ".");
  if (
    absolute !== normalizedRoot &&
    !absolute.startsWith(`${normalizedRoot}${path.sep}`)
  ) {
    throw new Error("Path escapes the workspace root.");
  }
  return absolute;
}

// ── Read File ───────────────────────────────────────────────────────

export const readFileTool: ToolHandler = {
  definition: {
    name: "readFile",
    description:
      "Read the contents of a file in the project workspace. Returns the full file text.",
    parameters: [
      {
        name: "path",
        type: "string",
        description: "Relative file path within the workspace (e.g. src/index.ts)",
        required: true,
      },
    ],
  },
  permissions: ["filesystem.read"],
  async execute(args, ctx) {
    const root = requireWorkspace(ctx);
    const filePath = String(args.path ?? "");
    const content = await readWorkspaceFile(root, filePath);
    return content;
  },
};

// ── Write File ──────────────────────────────────────────────────────

export const writeFileTool: ToolHandler = {
  definition: {
    name: "writeFile",
    description:
      "Write or overwrite a file in the project workspace. Creates parent directories if needed.",
    parameters: [
      {
        name: "path",
        type: "string",
        description: "Relative file path within the workspace",
        required: true,
      },
      {
        name: "content",
        type: "string",
        description: "The full file content to write",
        required: true,
      },
    ],
  },
  permissions: ["filesystem.write"],
  async execute(args, ctx) {
    const root = requireWorkspace(ctx);
    const filePath = String(args.path ?? "");
    const content = String(args.content ?? "");
    const absolute = safeResolve(root, filePath);
    await fs.mkdir(path.dirname(absolute), { recursive: true });
    await fs.writeFile(absolute, content, "utf-8");
    return `Wrote ${content.length} characters to ${filePath}`;
  },
};

// ── List Directory ──────────────────────────────────────────────────

export const listDirectoryTool: ToolHandler = {
  definition: {
    name: "listDirectory",
    description:
      "List files and directories in the workspace. Returns a tree structure.",
    parameters: [
      {
        name: "path",
        type: "string",
        description: 'Relative directory path (use "" for root)',
        required: false,
      },
      {
        name: "depth",
        type: "number",
        description: "Max depth of tree (default 2)",
        required: false,
      },
    ],
  },
  permissions: ["filesystem.read"],
  async execute(args, ctx) {
    const root = requireWorkspace(ctx);
    const dirPath = String(args.path ?? "");
    const depth = typeof args.depth === "number" ? args.depth : 2;
    const tree = await listWorkspaceTree(root, dirPath, depth);

    function formatTree(
      nodes: { name: string; type: string; children?: unknown[] }[],
      indent: string,
    ): string {
      return nodes
        .map((n) => {
          const prefix = n.type === "directory" ? "📁 " : "📄 ";
          const line = `${indent}${prefix}${n.name}`;
          if (n.children && (n.children as unknown[]).length > 0) {
            return `${line}\n${formatTree(n.children as typeof nodes, indent + "  ")}`;
          }
          return line;
        })
        .join("\n");
    }

    return formatTree(tree as { name: string; type: string; children?: unknown[] }[], "");
  },
};

// ── Run Command ─────────────────────────────────────────────────────

const ALLOWED_COMMANDS = new Set([
  "npm", "npx", "node", "git", "tsc", "eslint", "prettier",
  "pnpm", "yarn", "bun", "cat", "ls", "wc", "head", "tail",
]);

export const runCommandTool: ToolHandler = {
  definition: {
    name: "runCommand",
    description:
      "Execute a shell command in the project workspace. Only allowed commands (npm, npx, git, tsc, eslint, etc.) are permitted.",
    parameters: [
      {
        name: "command",
        type: "string",
        description: "The command to run (e.g. 'npm test', 'npx tsc --noEmit')",
        required: true,
      },
    ],
  },
  permissions: ["command.execute"],
  async execute(args, ctx) {
    const root = requireWorkspace(ctx);
    const command = String(args.command ?? "");
    const bin = command.split(" ")[0];
    if (!bin || !ALLOWED_COMMANDS.has(bin)) {
      return `Command "${bin}" is not in the allowlist. Allowed: ${[...ALLOWED_COMMANDS].join(", ")}`;
    }
    const result = await runWorkspaceCommand(root, command);
    const output = result.output.slice(0, 8000);
    return `Exit code: ${result.exitCode}\n${output}${result.output.length > 8000 ? "\n... (truncated)" : ""}`;
  },
};

// ── Search Codebase ─────────────────────────────────────────────────

export const searchCodebaseTool: ToolHandler = {
  definition: {
    name: "searchCodebase",
    description:
      "Search for a text pattern in the project workspace using grep. Returns matching lines with file paths and line numbers.",
    parameters: [
      {
        name: "pattern",
        type: "string",
        description: "Search pattern (regex supported)",
        required: true,
      },
      {
        name: "fileGlob",
        type: "string",
        description: 'File glob filter (e.g. "*.ts", "src/**/*.tsx")',
        required: false,
      },
    ],
  },
  permissions: ["filesystem.read"],
  async execute(args, ctx) {
    const root = requireWorkspace(ctx);
    const pattern = String(args.pattern ?? "");
    const glob = args.fileGlob ? String(args.fileGlob) : undefined;

    const grepArgs = ["-rn", "--include", glob ?? "*", "-l", pattern, "."];
    if (glob) {
      grepArgs.splice(2, 2, "--include", glob);
    } else {
      grepArgs.splice(2, 2);
    }

    try {
      const { stdout } = await execFile("grep", ["-rn", ...(glob ? ["--include", glob] : []), pattern, "."], {
        cwd: root,
        timeout: 15_000,
        maxBuffer: 1024 * 512,
      });
      const truncated = stdout.slice(0, 6000);
      return truncated + (stdout.length > 6000 ? "\n... (truncated)" : "");
    } catch (e: any) {
      if (e.code === 1) return "No matches found.";
      return `Search error: ${e.message}`;
    }
  },
};

// ── All Built-in Tools ──────────────────────────────────────────────

export const ALL_BUILTIN_TOOLS: ToolHandler[] = [
  readFileTool,
  writeFileTool,
  listDirectoryTool,
  runCommandTool,
  searchCodebaseTool,
];
