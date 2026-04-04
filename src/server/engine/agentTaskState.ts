/**
 * In-memory task state machine for tracking concurrent agent execution.
 *
 * Provides observable, cancellable task lifecycles that complement
 * the durable DB-based AgentTask/AgentSession records. Module-level
 * singleton Map is safe because Node.js is single-threaded.
 */

// ── Types ──────────────────────────────────────────────────────────

export type AgentTaskStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export interface AgentTaskState {
  /** Composite key: `${runId}:${agentId}` */
  key: string;
  runId: string;
  agentId: string;
  agentName: string;
  sessionId?: string;
  status: AgentTaskStatus;
  abortController: AbortController;
  startedAt?: number;
  completedAt?: number;
  toolCallCount: number;
  lastActivityAt: number;
  error?: string;
}

export interface RunTaskTracker {
  runId: string;
  tasks: Map<string, AgentTaskState>;
  createdAt: number;
}

// ── Module state ───────────────────────────────────────────────────

const activeRuns = new Map<string, RunTaskTracker>();

// Terminal statuses — no further transitions allowed.
const TERMINAL: Set<AgentTaskStatus> = new Set([
  "completed",
  "failed",
  "cancelled",
]);

// ── Tracker lifecycle ──────────────────────────────────────────────

/** Create a tracker for a run. Returns the tracker. */
export function createRunTracker(runId: string): RunTaskTracker {
  const existing = activeRuns.get(runId);
  if (existing) return existing;

  const tracker: RunTaskTracker = {
    runId,
    tasks: new Map(),
    createdAt: Date.now(),
  };
  activeRuns.set(runId, tracker);
  return tracker;
}

/** Remove a tracker and all its task state. Call when a run finishes. */
export function cleanupRunTracker(runId: string): void {
  activeRuns.delete(runId);
}

// ── Task lifecycle ─────────────────────────────────────────────────

/** Register a new agent task within a run. Returns the task state with a fresh AbortController. */
export function registerAgentTask(
  runId: string,
  agentId: string,
  agentName: string,
  sessionId?: string,
): AgentTaskState {
  const tracker = activeRuns.get(runId);
  if (!tracker) {
    throw new Error(`No tracker for run ${runId}. Call createRunTracker() first.`);
  }

  const key = `${runId}:${agentId}`;
  const now = Date.now();

  const task: AgentTaskState = {
    key,
    runId,
    agentId,
    agentName,
    sessionId,
    status: "pending",
    abortController: new AbortController(),
    toolCallCount: 0,
    lastActivityAt: now,
  };

  tracker.tasks.set(agentId, task);
  return task;
}

/** Transition a task to "running". No-op if already terminal. */
export function markTaskRunning(runId: string, agentId: string): void {
  const task = getTask(runId, agentId);
  if (!task || TERMINAL.has(task.status)) return;
  task.status = "running";
  task.startedAt = Date.now();
  task.lastActivityAt = Date.now();
}

/** Transition a task to "completed". No-op if already terminal. */
export function markTaskCompleted(runId: string, agentId: string): void {
  const task = getTask(runId, agentId);
  if (!task || TERMINAL.has(task.status)) return;
  task.status = "completed";
  task.completedAt = Date.now();
  task.lastActivityAt = Date.now();
}

/** Transition a task to "failed" with an error message. No-op if already terminal. */
export function markTaskFailed(
  runId: string,
  agentId: string,
  error: string,
): void {
  const task = getTask(runId, agentId);
  if (!task || TERMINAL.has(task.status)) return;
  task.status = "failed";
  task.completedAt = Date.now();
  task.lastActivityAt = Date.now();
  task.error = error;
}

/** Cancel a specific agent task. Calls abort() and transitions to "cancelled". Returns true if cancelled. */
export function cancelAgentTask(runId: string, agentId: string): boolean {
  const task = getTask(runId, agentId);
  if (!task || TERMINAL.has(task.status)) return false;
  task.abortController.abort();
  task.status = "cancelled";
  task.completedAt = Date.now();
  task.lastActivityAt = Date.now();
  task.error = "Cancelled";
  return true;
}

/** Cancel all non-terminal tasks in a run. */
export function cancelRun(runId: string): void {
  const tracker = activeRuns.get(runId);
  if (!tracker) return;
  for (const [agentId] of tracker.tasks) {
    cancelAgentTask(runId, agentId);
  }
}

// ── Progress tracking ──────────────────────────────────────────────

/** Record a tool call on a task (increments counter, updates lastActivityAt). */
export function recordToolCall(runId: string, agentId: string): void {
  const task = getTask(runId, agentId);
  if (!task) return;
  task.toolCallCount++;
  task.lastActivityAt = Date.now();
}

// ── Queries ────────────────────────────────────────────────────────

/** Get the task state for a specific agent. */
export function getAgentTaskState(
  runId: string,
  agentId: string,
): AgentTaskState | undefined {
  return getTask(runId, agentId);
}

/** Get all task states for a run. */
export function getRunTaskStates(runId: string): AgentTaskState[] {
  const tracker = activeRuns.get(runId);
  if (!tracker) return [];
  return [...tracker.tasks.values()];
}

/** Check if any task is still running (pending or running) for a given run. */
export function hasActiveTasks(runId: string): boolean {
  const tracker = activeRuns.get(runId);
  if (!tracker) return false;
  for (const task of tracker.tasks.values()) {
    if (task.status === "pending" || task.status === "running") return true;
  }
  return false;
}

// ── Internal helpers ───────────────────────────────────────────────

function getTask(
  runId: string,
  agentId: string,
): AgentTaskState | undefined {
  return activeRuns.get(runId)?.tasks.get(agentId);
}
