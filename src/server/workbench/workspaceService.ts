import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { promisify } from "node:util";
import { execFile as execFileCb } from "node:child_process";
import type { PrismaClient } from "../../../generated/prisma";
import { parseArtifactsFromMessage } from "../engine/artifactParser";

const execFile = promisify(execFileCb);

const IGNORED_NAMES = new Set([
  ".git",
  ".next",
  "node_modules",
  ".turbo",
  ".cache",
]);

export type WorkspaceStatus =
  | "connected"
  | "missing"
  | "outside-repo"
  | "git-required"
  | "unconfigured"
  | "error";

export interface WorkspaceValidation {
  status: WorkspaceStatus;
  rootPath: string | null;
  repoRoot: string | null;
  error: string | null;
}

export interface WorkspaceTreeNode {
  path: string;
  name: string;
  type: "file" | "directory";
  children?: WorkspaceTreeNode[];
}

interface SessionWorkspace {
  workspacePath: string;
  repoRoot: string;
  baseRevision: string;
}

export async function validateWorkspacePath(
  folderPath?: string | null,
): Promise<WorkspaceValidation> {
  if (!folderPath) {
    return {
      status: "unconfigured",
      rootPath: null,
      repoRoot: null,
      error: "No workspace folder configured.",
    };
  }

  const rootPath = path.resolve(folderPath);

  try {
    const stat = await fs.stat(rootPath);
    if (!stat.isDirectory()) {
      return {
        status: "missing",
        rootPath,
        repoRoot: null,
        error: "Workspace path is not a directory.",
      };
    }

    const repoRoot = await resolveGitRepoRoot(rootPath);
    if (!repoRoot) {
      return {
        status: "git-required",
        rootPath,
        repoRoot: null,
        error: "Workspace must be inside a Git repository.",
      };
    }

    return {
      status: "connected",
      rootPath,
      repoRoot,
      error: null,
    };
  } catch (error) {
    return {
      status: "missing",
      rootPath,
      repoRoot: null,
      error: (error as Error).message,
    };
  }
}

export async function syncProjectWorkspaceStatus(
  db: PrismaClient,
  projectId: string,
  folderPath?: string | null,
) {
  const validation = await validateWorkspacePath(folderPath);

  await db.project.update({
    where: { id: projectId },
    data: {
      folderPath: validation.rootPath,
      workspaceStatus: validation.status,
      workspaceError: validation.error,
    },
  });

  return validation;
}

export async function getProjectWorkspace(
  db: PrismaClient,
  projectId: string,
  sessionId?: string | null,
) {
  const project = await db.project.findUniqueOrThrow({
    where: { id: projectId },
    select: {
      folderPath: true,
      workspaceStatus: true,
      workspaceError: true,
    },
  });

  const validation = await validateWorkspacePath(project.folderPath);

  if (validation.status !== "connected" || !validation.rootPath) {
    throw new Error(validation.error ?? "Project workspace is not connected.");
  }

  if (!sessionId) {
    return {
      rootPath: validation.rootPath,
      repoRoot: validation.repoRoot ?? validation.rootPath,
      status: validation.status,
    };
  }

  const session = await db.agentSession.findUniqueOrThrow({
    where: { id: sessionId },
    select: { workspacePath: true },
  });

  return {
    rootPath: session.workspacePath,
    repoRoot: validation.repoRoot ?? validation.rootPath,
    status: validation.status,
  };
}

export async function createAgentSessionWorkspace(
  projectFolderPath: string,
  projectId: string,
  runId: string,
  agentId: string,
): Promise<SessionWorkspace> {
  const validation = await validateWorkspacePath(projectFolderPath);
  if (validation.status !== "connected" || !validation.repoRoot) {
    throw new Error(validation.error ?? "Workspace is not connected.");
  }

  const repoRoot = validation.repoRoot;
  const baseRevision = await git(repoRoot, ["rev-parse", "HEAD"]);
  const sessionRoot = path.join(
    os.tmpdir(),
    "agent-orchestrator-worktrees",
    projectId,
    runId,
    agentId,
  );

  await fs.mkdir(path.dirname(sessionRoot), { recursive: true });

  try {
    await execFile("git", ["-C", repoRoot, "worktree", "remove", "--force", sessionRoot]);
  } catch {
    // Ignore missing worktrees.
  }

  await fs.rm(sessionRoot, { recursive: true, force: true });
  await execFile("git", [
    "-C",
    repoRoot,
    "worktree",
    "add",
    "--detach",
    sessionRoot,
    baseRevision,
  ]);

  return {
    workspacePath: sessionRoot,
    repoRoot,
    baseRevision,
  };
}

export async function listWorkspaceTree(
  rootPath: string,
  relativePath = "",
  depth = 3,
): Promise<WorkspaceTreeNode[]> {
  const absolutePath = resolveWithinRoot(rootPath, relativePath);
  return walkTree(rootPath, absolutePath, depth);
}

export async function readWorkspaceFile(
  rootPath: string,
  relativePath: string,
) {
  const absolutePath = resolveWithinRoot(rootPath, relativePath);
  return fs.readFile(absolutePath, "utf8");
}

export async function writeArtifactsToSession(
  rootPath: string,
  content: string,
) {
  const artifacts = parseArtifactsFromMessage(content);
  const changedFiles: Array<{
    filePath: string;
    baseContent: string | null;
    nextContent: string;
    diffText: string;
    changeType: string;
  }> = [];

  for (const artifact of artifacts) {
    const absolutePath = resolveWithinRoot(rootPath, artifact.filePath);
    await fs.mkdir(path.dirname(absolutePath), { recursive: true });

    let baseContent: string | null = null;
    try {
      baseContent = await fs.readFile(absolutePath, "utf8");
    } catch {
      baseContent = null;
    }

    await fs.writeFile(absolutePath, artifact.content, "utf8");

    const diffText = await git(rootPath, ["diff", "--no-color", "--", artifact.filePath]);
    changedFiles.push({
      filePath: artifact.filePath,
      baseContent,
      nextContent: artifact.content,
      diffText,
      changeType: baseContent === null ? "created" : "modified",
    });
  }

  return changedFiles;
}

export async function promoteSessionFile(
  sourceRoot: string,
  targetRoot: string,
  relativePath: string,
) {
  const sourcePath = resolveWithinRoot(sourceRoot, relativePath);
  const targetPath = resolveWithinRoot(targetRoot, relativePath);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  const content = await fs.readFile(sourcePath, "utf8");
  await fs.writeFile(targetPath, content, "utf8");
  return content;
}

export async function detectProjectCommands(rootPath: string) {
  const packageJsonPath = path.join(rootPath, "package.json");

  try {
    const pkg = JSON.parse(await fs.readFile(packageJsonPath, "utf8")) as {
      scripts?: Record<string, string>;
    };
    const scripts = pkg.scripts ?? {};
    const commands: string[] = [];

    if (scripts.typecheck) commands.push("npm run typecheck");
    if (scripts.build) commands.push("npm run build");

    return commands;
  } catch {
    return [];
  }
}

export async function runWorkspaceCommand(
  rootPath: string,
  command: string,
) {
  const [bin, ...args] = command.split(" ");
  const result = await execFile(bin!, args, {
    cwd: rootPath,
    timeout: 120_000,
    maxBuffer: 1024 * 1024 * 4,
  }).catch((error) => {
    const stdout = error.stdout ? String(error.stdout) : "";
    const stderr = error.stderr ? String(error.stderr) : "";

    return {
      stdout,
      stderr,
      exitCode: typeof error.code === "number" ? error.code : 1,
    };
  });

  const stdout = "stdout" in result ? result.stdout : "";
  const stderr = "stderr" in result ? result.stderr : "";
  const exitCode = "exitCode" in result ? result.exitCode : 0;

  return {
    output: [stdout, stderr].filter(Boolean).join("\n").trim(),
    exitCode,
    status: exitCode === 0 ? "passed" : "failed",
  };
}

async function walkTree(
  rootPath: string,
  currentPath: string,
  depth: number,
): Promise<WorkspaceTreeNode[]> {
  if (depth < 0) return [];

  const entries = await fs.readdir(currentPath, { withFileTypes: true });
  const nodes = await Promise.all(
    entries
      .filter((entry) => !IGNORED_NAMES.has(entry.name))
      .sort((left, right) => Number(right.isDirectory()) - Number(left.isDirectory()) || left.name.localeCompare(right.name))
      .map(async (entry) => {
        const absolutePath = path.join(currentPath, entry.name);
        const relative = path.relative(rootPath, absolutePath) || entry.name;

        if (entry.isDirectory()) {
          return {
            path: relative,
            name: entry.name,
            type: "directory" as const,
            children: depth === 0 ? [] : await walkTree(rootPath, absolutePath, depth - 1),
          };
        }

        return {
          path: relative,
          name: entry.name,
          type: "file" as const,
        };
      }),
  );

  return nodes;
}

function resolveWithinRoot(rootPath: string, relativePath: string) {
  const normalizedRoot = path.resolve(rootPath);
  const absolutePath = path.resolve(normalizedRoot, relativePath || ".");

  if (
    absolutePath !== normalizedRoot &&
    !absolutePath.startsWith(`${normalizedRoot}${path.sep}`)
  ) {
    throw new Error("Requested path escapes the project workspace.");
  }

  return absolutePath;
}

async function resolveGitRepoRoot(rootPath: string) {
  try {
    return await git(rootPath, ["rev-parse", "--show-toplevel"]);
  } catch {
    return null;
  }
}

async function git(cwd: string, args: string[]) {
  const { stdout } = await execFile("git", ["-C", cwd, ...args], {
    maxBuffer: 1024 * 1024 * 4,
  });
  return stdout.trim();
}
