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

export interface WorkspaceFolderEntry {
  path: string;
  name: string;
  type: "file" | "directory";
  hasChildren?: boolean;
}

export interface WorkspaceFolderFile {
  path: string;
  name: string;
  content: string;
  truncated: boolean;
}

export interface WorkspaceFolderReadOptions {
  paths?: string[];
  cursor?: string | null;
  limit?: number;
  includeContent?: boolean;
}

export interface WorkspaceDirectoryOption {
  name: string;
  path: string;
}

export interface WorkspaceDirectoryBrowseResult {
  currentPath: string;
  parentPath: string | null;
  directories: WorkspaceDirectoryOption[];
}

interface SessionWorkspace {
  workspacePath: string;
  repoRoot: string;
  baseRevision: string;
}

const MAX_FOLDER_PREVIEW_FILES = 40;
const MAX_FOLDER_PREVIEW_CHARS = 20_000;
const DEFAULT_FOLDER_BATCH_SIZE = 12;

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

  const rootPath = normalizeWorkspacePath(folderPath);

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

/**
 * Ensure a project has a connected workspace folder.
 * If the project has no folderPath or the current path is invalid,
 * auto-create a git-initialized directory under ~/agent-workspaces/{project-name}/
 */
export async function ensureProjectWorkspace(
  db: PrismaClient,
  projectId: string,
): Promise<{ rootPath: string; status: string }> {
  const project = await db.project.findUniqueOrThrow({
    where: { id: projectId },
    select: { id: true, name: true, folderPath: true, workspaceStatus: true },
  });

  // If already connected, return as-is
  if (project.folderPath && project.workspaceStatus === "connected") {
    const validation = await validateWorkspacePath(project.folderPath);
    if (validation.status === "connected" && validation.rootPath) {
      return { rootPath: validation.rootPath, status: "connected" };
    }
  }

  // Auto-create workspace
  const safeName = project.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "") || "project";
  const workspaceDir = path.join(
    os.homedir(),
    "agent-workspaces",
    `${safeName}-${projectId.slice(-6)}`,
  );

  await fs.mkdir(workspaceDir, { recursive: true });

  // Initialize as git repo if not already
  try {
    await execFile("git", ["-C", workspaceDir, "rev-parse", "--git-dir"]);
  } catch {
    await execFile("git", ["init", workspaceDir]);
  }

  await ensureRepoHasInitialCommit(workspaceDir);

  // Update project with the new path
  await db.project.update({
    where: { id: projectId },
    data: {
      folderPath: workspaceDir,
      workspaceStatus: "connected",
      workspaceError: null,
    },
  });

  return { rootPath: workspaceDir, status: "connected" };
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
  const baseRevision = (await ensureRepoHasInitialCommit(repoRoot)).trim();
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

/** Remove all session worktrees for a given run. Best-effort — errors are logged, not thrown. */
export async function cleanupRunWorktrees(
  db: PrismaClient,
  runId: string,
): Promise<void> {
  const run = await db.orchestrationRun.findUnique({
    where: { id: runId },
    select: {
      projectId: true,
      project: { select: { folderPath: true } },
    },
  });
  if (!run) return;

  // Resolve the owning repo root so `git worktree remove` can find .git/worktrees
  let repoRoot: string | null = null;
  if (run.project.folderPath) {
    try {
      const validation = await validateWorkspacePath(run.project.folderPath);
      repoRoot = validation.repoRoot ?? validation.rootPath;
    } catch {
      // If workspace is gone, we can still do fs cleanup below
    }
  }

  const sessions = await db.agentSession.findMany({
    where: { runId },
    select: { workspacePath: true },
  });

  for (const session of sessions) {
    const wp = session.workspacePath;
    if (!wp) continue;
    try {
      if (repoRoot) {
        await execFile("git", ["-C", repoRoot, "worktree", "remove", "--force", wp]).catch(() => {});
      }
      await fs.rm(wp, { recursive: true, force: true });
    } catch {
      console.warn(`[cleanup] Failed to remove worktree at ${wp}`);
    }
  }

  // Also remove the run-level directory
  const runDir = path.join(
    os.tmpdir(),
    "agent-orchestrator-worktrees",
    run.projectId,
    runId,
  );
  try {
    await fs.rm(runDir, { recursive: true, force: true });
  } catch {
    // Ignore
  }
}

export async function createWorkspaceFolder(
  rootPath: string,
  relativePath: string,
): Promise<void> {
  const resolved = resolveWithinRoot(rootPath, relativePath);
  await fs.mkdir(resolved, { recursive: true });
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

export async function readWorkspaceFolder(
  rootPath: string,
  relativePath: string,
  options: WorkspaceFolderReadOptions = {},
): Promise<{
  path: string;
  files: WorkspaceFolderFile[];
  hasMore: boolean;
  nextCursor: string | null;
}> {
  const absolutePath = resolveWithinRoot(rootPath, relativePath);
  const stat = await fs.stat(absolutePath);

  if (!stat.isDirectory()) {
    throw new Error("Requested path is not a folder.");
  }

  const includeContent = options.includeContent ?? true;

  if (options.paths && options.paths.length > 0) {
    const files = await readWorkspaceFilesByPaths(
      rootPath,
      absolutePath,
      options.paths,
      includeContent,
    );

    return {
      path: relativePath,
      files,
      hasMore: false,
      nextCursor: null,
    };
  }

  const allFiles = await collectWorkspaceFilePaths(rootPath, absolutePath, []);
  const startIndex = options.cursor
    ? Math.max(0, allFiles.findIndex((entry) => entry === options.cursor) + 1)
    : 0;
  const limit = Math.max(
    1,
    Math.min(options.limit ?? DEFAULT_FOLDER_BATCH_SIZE, MAX_FOLDER_PREVIEW_FILES),
  );
  const batch = allFiles.slice(startIndex, startIndex + limit);
  const files = includeContent
    ? await readWorkspaceFilesByPaths(rootPath, absolutePath, batch, true)
    : batch.map((filePath) => ({
        path: filePath,
        name: filePath.split("/").pop() ?? filePath,
        content: "",
        truncated: false,
      }));

  return {
    path: relativePath,
    files,
    hasMore: startIndex + batch.length < allFiles.length,
    nextCursor: files.length > 0 ? files[files.length - 1]?.path ?? null : null,
  };
}

export async function listWorkspaceFolder(
  rootPath: string,
  relativePath: string,
): Promise<{
  path: string;
  entries: WorkspaceFolderEntry[];
}> {
  const absolutePath = resolveWithinRoot(rootPath, relativePath);
  const stat = await fs.stat(absolutePath);

  if (!stat.isDirectory()) {
    throw new Error("Requested path is not a folder.");
  }

  const entries = await fs.readdir(absolutePath, { withFileTypes: true });
  const folders = entries
    .filter((entry) => !IGNORED_NAMES.has(entry.name))
    .sort(
      (left, right) =>
        Number(right.isDirectory()) - Number(left.isDirectory()) ||
        left.name.localeCompare(right.name),
    )
    .map((entry) => ({
      path: path.relative(rootPath, path.join(absolutePath, entry.name)) || entry.name,
      name: entry.name,
      type: entry.isDirectory() ? ("directory" as const) : ("file" as const),
      hasChildren: entry.isDirectory(),
    }));

  return {
    path: relativePath,
    entries: folders,
  };
}

export async function browseWorkspaceDirectories(
  directoryPath?: string | null,
): Promise<WorkspaceDirectoryBrowseResult> {
  const currentPath = path.resolve(directoryPath || os.homedir());
  const stat = await fs.stat(currentPath);

  if (!stat.isDirectory()) {
    throw new Error("Requested browse path is not a directory.");
  }

  const entries = await fs.readdir(currentPath, { withFileTypes: true });
  const directories = entries
    .filter((entry) => entry.isDirectory() && !IGNORED_NAMES.has(entry.name))
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((entry) => ({
      name: entry.name,
      path: path.join(currentPath, entry.name),
    }));

  const parentPath = path.dirname(currentPath);

  return {
    currentPath,
    parentPath: parentPath === currentPath ? null : parentPath,
    directories,
  };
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

async function collectWorkspaceFilePaths(
  rootPath: string,
  currentPath: string,
  acc: string[],
): Promise<string[]> {
  if (acc.length >= MAX_FOLDER_PREVIEW_FILES) {
    return acc;
  }

  const entries = await fs.readdir(currentPath, { withFileTypes: true });
  const sortedEntries = entries
    .filter((entry) => !IGNORED_NAMES.has(entry.name))
    .sort(
      (left, right) =>
        Number(right.isDirectory()) - Number(left.isDirectory()) ||
        left.name.localeCompare(right.name),
    );

  for (const entry of sortedEntries) {
    if (acc.length >= MAX_FOLDER_PREVIEW_FILES) {
      break;
    }

    const absolutePath = path.join(currentPath, entry.name);
    const relative = path.relative(rootPath, absolutePath) || entry.name;

    if (entry.isDirectory()) {
      await collectWorkspaceFilePaths(rootPath, absolutePath, acc);
      continue;
    }

    acc.push(relative);
  }

  return acc;
}

async function readWorkspaceFilesByPaths(
  rootPath: string,
  folderPath: string,
  filePaths: string[],
  includeContent: boolean,
): Promise<WorkspaceFolderFile[]> {
  const files: WorkspaceFolderFile[] = [];

  for (const relativePath of filePaths) {
    const absolutePath = resolveWithinRoot(rootPath, relativePath);
    const content = includeContent ? await fs.readFile(absolutePath, "utf8") : "";
    const truncated = includeContent && content.length > MAX_FOLDER_PREVIEW_CHARS;

    files.push({
      path: path.relative(rootPath, absolutePath) || relativePath,
      name: relativePath.split("/").pop() ?? relativePath,
      content: includeContent
        ? truncated
          ? `${content.slice(0, MAX_FOLDER_PREVIEW_CHARS)}\n\n... file preview truncated ...`
          : content
        : "",
      truncated,
    });
  }

  return files;
}

export function resolveWithinRoot(rootPath: string, relativePath: string) {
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

async function ensureGitIdentity(repoRoot: string) {
  const defaults: Array<[string, string]> = [
    ["user.name", "Agent Orchestrator"],
    ["user.email", "agent-orchestrator@local"],
  ];

  for (const [key, fallback] of defaults) {
    try {
      const value = await git(repoRoot, ["config", "--get", key]);
      if (value.trim()) {
        continue;
      }
    } catch {
      // Use fallback below.
    }

    await execFile("git", ["-C", repoRoot, "config", key, fallback]);
  }
}

async function ensureRepoHasInitialCommit(repoRoot: string) {
  try {
    const head = await git(repoRoot, ["rev-parse", "HEAD"]);
    if (head.trim()) {
      // Repo already has commits — nothing to do.
      return head.trim();
    }
  } catch {
    // `git rev-parse HEAD` throws on a brand-new repo with no commits yet.
    // Fall through to create the initial commit below.
  }

  // Guard against "fatal: Not a valid object name 'HEAD'" when creating worktrees
  // on an empty repository. We create a .gitkeep sentinel file so that the first
  // commit has at least one tracked object, keeping it compatible with all git
  // worktree operations that require a valid HEAD revision.
  await ensureGitIdentity(repoRoot);

  const gitkeepPath = path.join(repoRoot, ".gitkeep");
  try {
    await fs.writeFile(gitkeepPath, "", { flag: "wx" }); // "wx" = fail if already exists
  } catch {
    // .gitkeep already present — safe to ignore.
  }

  await execFile("git", ["-C", repoRoot, "add", ".gitkeep"]);
  await execFile("git", ["-C", repoRoot, "commit", "-m", "Initial commit"]);

  return git(repoRoot, ["rev-parse", "HEAD"]);
}

function normalizeWorkspacePath(folderPath: string) {
  if (folderPath === "~") {
    return os.homedir();
  }

  if (folderPath.startsWith("~/")) {
    return path.join(os.homedir(), folderPath.slice(2));
  }

  return path.resolve(folderPath);
}

async function git(cwd: string, args: string[]) {
  const { stdout } = await execFile("git", ["-C", cwd, ...args], {
    maxBuffer: 1024 * 1024 * 4,
  });
  return stdout.trim();
}
