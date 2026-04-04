/**
 * Preview Service — manages dev server processes for agent-built projects.
 *
 * Spawns `npm run dev` (or detected start command) in workspace directories,
 * tracks process lifecycle and port assignments, and provides status/cleanup.
 */
import { spawn, type ChildProcess } from "child_process";
import { execFile as execFileCb } from "child_process";
import { promisify } from "util";
import * as fs from "fs/promises";
import * as path from "path";

const execFile = promisify(execFileCb);

// ── Types ──────────────────────────────────────────────────────────

export interface PreviewServer {
  projectId: string;
  workspacePath: string;
  port: number;
  process: ChildProcess;
  status: "starting" | "running" | "failed" | "stopped";
  url: string;
  startedAt: number;
  logs: string[];
  error?: string;
}

// ── Module state ───────────────────────────────────────────────────

const servers = new Map<string, PreviewServer>();
let nextPort = 4200;
const MAX_LOG_LINES = 200;

// ── Public API ─────────────────────────────────────────────────────

/** Start a dev server for a project workspace. Returns the preview info. */
export async function startPreviewServer(
  projectId: string,
  workspacePath: string,
): Promise<{ port: number; url: string; status: string }> {
  // If already running, return existing
  const existing = servers.get(projectId);
  if (existing && existing.status === "running") {
    return { port: existing.port, url: existing.url, status: "running" };
  }

  // Clean up any dead server
  if (existing) {
    await stopPreviewServer(projectId);
  }

  // Detect the start command
  const startCmd = await detectStartCommand(workspacePath);

  // Assign a port
  const port = nextPort++;

  // Install dependencies if needed
  const hasNodeModules = await fs.stat(path.join(workspacePath, "node_modules")).catch(() => null);
  const hasPackageJson = await fs.stat(path.join(workspacePath, "package.json")).catch(() => null);
  if (hasPackageJson && !hasNodeModules) {
    try {
      await execFile("npm", ["install", "--no-audit", "--no-fund"], {
        cwd: workspacePath,
        timeout: 120_000,
      });
    } catch (e) {
      // Try continuing anyway
      console.warn("[preview] npm install failed:", (e as Error).message);
    }
  }

  // Spawn the dev server
  const env = {
    ...process.env,
    PORT: String(port),
    VITE_PORT: String(port),
    BROWSER: "none",
    FORCE_COLOR: "0",
  };

  const child = spawn("sh", ["-c", `${startCmd.command} --port ${port} 2>&1 || ${startCmd.command} 2>&1`], {
    cwd: workspacePath,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: false,
  });

  const server: PreviewServer = {
    projectId,
    workspacePath,
    port,
    process: child,
    status: "starting",
    url: `http://localhost:${port}`,
    startedAt: Date.now(),
    logs: [],
  };
  servers.set(projectId, server);

  // Capture stdout/stderr
  const appendLog = (data: Buffer) => {
    const lines = data.toString().split("\n").filter(Boolean);
    for (const line of lines) {
      server.logs.push(line);
      if (server.logs.length > MAX_LOG_LINES) server.logs.shift();

      // Detect when server is ready
      if (/ready|listening|started|compiled|localhost/i.test(line)) {
        server.status = "running";
      }
    }
  };

  child.stdout?.on("data", appendLog);
  child.stderr?.on("data", appendLog);

  child.on("error", (err) => {
    server.status = "failed";
    server.error = err.message;
  });

  child.on("exit", (code) => {
    if (server.status !== "stopped") {
      server.status = code === 0 ? "stopped" : "failed";
      server.error = code !== 0 ? `Process exited with code ${code}` : undefined;
    }
  });

  // Wait up to 15s for "running" signal
  await new Promise<void>((resolve) => {
    const interval = setInterval(() => {
      if (server.status === "running" || server.status === "failed") {
        clearInterval(interval);
        resolve();
      }
    }, 500);
    setTimeout(() => {
      clearInterval(interval);
      if (server.status === "starting") {
        // Assume it's running if it didn't crash
        server.status = "running";
      }
      resolve();
    }, 15_000);
  });

  return { port: server.port, url: server.url, status: server.status };
}

/** Stop a project's preview server. */
export async function stopPreviewServer(projectId: string): Promise<void> {
  const server = servers.get(projectId);
  if (!server) return;

  server.status = "stopped";
  try {
    server.process.kill("SIGTERM");
    // Force kill after 3 seconds
    setTimeout(() => {
      try { server.process.kill("SIGKILL"); } catch { /* already dead */ }
    }, 3000);
  } catch { /* already dead */ }

  servers.delete(projectId);
}

/** Get the status of a project's preview server. */
export function getPreviewStatus(projectId: string): {
  running: boolean;
  port?: number;
  url?: string;
  status: string;
  logs: string[];
  error?: string;
} {
  const server = servers.get(projectId);
  if (!server) {
    return { running: false, status: "stopped", logs: [] };
  }
  return {
    running: server.status === "running",
    port: server.port,
    url: server.url,
    status: server.status,
    logs: server.logs.slice(-50),
    error: server.error,
  };
}

/** Stop all preview servers (cleanup on shutdown). */
export function stopAllPreviewServers(): void {
  for (const [projectId] of servers) {
    void stopPreviewServer(projectId);
  }
}

// ── Helpers ────────────────────────────────────────────────────────

interface StartCommand {
  command: string;
  type: "vite" | "next" | "react-scripts" | "node" | "static";
}

async function detectStartCommand(workspacePath: string): Promise<StartCommand> {
  try {
    const pkgRaw = await fs.readFile(path.join(workspacePath, "package.json"), "utf8");
    const pkg = JSON.parse(pkgRaw) as {
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };

    const scripts = pkg.scripts ?? {};
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };

    // Check for common dev scripts
    if (scripts.dev) {
      if (deps.vite || scripts.dev.includes("vite")) {
        return { command: "npx vite", type: "vite" };
      }
      if (deps.next || scripts.dev.includes("next")) {
        return { command: "npx next dev", type: "next" };
      }
      return { command: "npm run dev", type: "node" };
    }

    if (scripts.start) {
      if (deps["react-scripts"]) {
        return { command: "npx react-scripts start", type: "react-scripts" };
      }
      return { command: "npm start", type: "node" };
    }

    // Vite without scripts
    if (deps.vite) {
      return { command: "npx vite", type: "vite" };
    }
  } catch { /* no package.json */ }

  // Check for index.html (static site)
  const hasIndex = await fs.stat(path.join(workspacePath, "index.html")).catch(() => null);
  if (hasIndex) {
    return { command: "npx serve -s .", type: "static" };
  }

  // Fallback: try to serve static files
  return { command: "npx serve -s .", type: "static" };
}
