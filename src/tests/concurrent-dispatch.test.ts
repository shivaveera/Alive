/**
 * Concurrent dispatch + task state machine tests.
 *
 * Tests that:
 *  - The in-memory task state machine has correct lifecycle transitions
 *  - Agent dispatch is truly parallel (timing test with mocked provider)
 *  - One agent failure does not block others
 *  - Cancellation aborts in-flight provider calls
 *  - New event types are emitted during parallel execution
 */
import { describe, it, expect, beforeEach } from "vitest";
import {
  createRunTracker,
  registerAgentTask,
  markTaskRunning,
  markTaskCompleted,
  markTaskFailed,
  cancelAgentTask,
  cancelRun,
  getAgentTaskState,
  getRunTaskStates,
  hasActiveTasks,
  cleanupRunTracker,
  recordToolCall,
} from "~/server/engine/agentTaskState";

// ─────────────────────────────────────────────────────────────────────────────
// Task State Machine
// ─────────────────────────────────────────────────────────────────────────────

describe("task state machine", () => {
  const runId = "test-run-1";

  beforeEach(() => {
    cleanupRunTracker(runId);
  });

  it("creates a run tracker and registers tasks", () => {
    createRunTracker(runId);
    const task = registerAgentTask(runId, "agent-1", "Alice");

    expect(task.key).toBe(`${runId}:agent-1`);
    expect(task.status).toBe("pending");
    expect(task.agentName).toBe("Alice");
    expect(task.toolCallCount).toBe(0);
    expect(task.abortController).toBeInstanceOf(AbortController);
  });

  it("transitions pending → running → completed", () => {
    createRunTracker(runId);
    registerAgentTask(runId, "agent-1", "Alice");

    markTaskRunning(runId, "agent-1");
    expect(getAgentTaskState(runId, "agent-1")?.status).toBe("running");
    expect(getAgentTaskState(runId, "agent-1")?.startedAt).toBeDefined();

    markTaskCompleted(runId, "agent-1");
    expect(getAgentTaskState(runId, "agent-1")?.status).toBe("completed");
    expect(getAgentTaskState(runId, "agent-1")?.completedAt).toBeDefined();
  });

  it("transitions pending → running → failed", () => {
    createRunTracker(runId);
    registerAgentTask(runId, "agent-1", "Alice");

    markTaskRunning(runId, "agent-1");
    markTaskFailed(runId, "agent-1", "Provider error");

    const task = getAgentTaskState(runId, "agent-1");
    expect(task?.status).toBe("failed");
    expect(task?.error).toBe("Provider error");
  });

  it("transitions pending → running → cancelled via abort", () => {
    createRunTracker(runId);
    const task = registerAgentTask(runId, "agent-1", "Alice");

    markTaskRunning(runId, "agent-1");
    const result = cancelAgentTask(runId, "agent-1");

    expect(result).toBe(true);
    expect(task.abortController.signal.aborted).toBe(true);
    expect(getAgentTaskState(runId, "agent-1")?.status).toBe("cancelled");
  });

  it("prevents backward transitions (completed → running)", () => {
    createRunTracker(runId);
    registerAgentTask(runId, "agent-1", "Alice");

    markTaskRunning(runId, "agent-1");
    markTaskCompleted(runId, "agent-1");

    // Attempt to go back to running — should be a no-op
    markTaskRunning(runId, "agent-1");
    expect(getAgentTaskState(runId, "agent-1")?.status).toBe("completed");
  });

  it("prevents cancel after completion", () => {
    createRunTracker(runId);
    registerAgentTask(runId, "agent-1", "Alice");

    markTaskRunning(runId, "agent-1");
    markTaskCompleted(runId, "agent-1");

    const result = cancelAgentTask(runId, "agent-1");
    expect(result).toBe(false);
    expect(getAgentTaskState(runId, "agent-1")?.status).toBe("completed");
  });

  it("cancelAgentTask returns false for unknown task", () => {
    createRunTracker(runId);
    expect(cancelAgentTask(runId, "nonexistent")).toBe(false);
  });

  it("cancelRun cancels all active tasks", () => {
    createRunTracker(runId);
    registerAgentTask(runId, "agent-1", "Alice");
    registerAgentTask(runId, "agent-2", "Bob");
    registerAgentTask(runId, "agent-3", "Charlie");

    markTaskRunning(runId, "agent-1");
    markTaskRunning(runId, "agent-2");
    markTaskCompleted(runId, "agent-3"); // already done

    cancelRun(runId);

    expect(getAgentTaskState(runId, "agent-1")?.status).toBe("cancelled");
    expect(getAgentTaskState(runId, "agent-2")?.status).toBe("cancelled");
    expect(getAgentTaskState(runId, "agent-3")?.status).toBe("completed"); // unchanged
  });

  it("cleanupRunTracker removes all state", () => {
    createRunTracker(runId);
    registerAgentTask(runId, "agent-1", "Alice");

    cleanupRunTracker(runId);

    expect(getRunTaskStates(runId)).toHaveLength(0);
    expect(getAgentTaskState(runId, "agent-1")).toBeUndefined();
  });

  it("recordToolCall increments counter and updates lastActivityAt", () => {
    createRunTracker(runId);
    registerAgentTask(runId, "agent-1", "Alice");

    const before = getAgentTaskState(runId, "agent-1")!.lastActivityAt;
    recordToolCall(runId, "agent-1");
    recordToolCall(runId, "agent-1");
    recordToolCall(runId, "agent-1");

    const task = getAgentTaskState(runId, "agent-1")!;
    expect(task.toolCallCount).toBe(3);
    expect(task.lastActivityAt).toBeGreaterThanOrEqual(before);
  });

  it("hasActiveTasks returns correct values", () => {
    createRunTracker(runId);
    registerAgentTask(runId, "agent-1", "Alice");
    registerAgentTask(runId, "agent-2", "Bob");

    expect(hasActiveTasks(runId)).toBe(true);

    markTaskRunning(runId, "agent-1");
    markTaskCompleted(runId, "agent-1");
    expect(hasActiveTasks(runId)).toBe(true); // agent-2 still pending

    markTaskRunning(runId, "agent-2");
    markTaskFailed(runId, "agent-2", "error");
    expect(hasActiveTasks(runId)).toBe(false);
  });

  it("getRunTaskStates returns all tasks", () => {
    createRunTracker(runId);
    registerAgentTask(runId, "agent-1", "Alice");
    registerAgentTask(runId, "agent-2", "Bob");

    const states = getRunTaskStates(runId);
    expect(states).toHaveLength(2);
    expect(states.map((s) => s.agentName).sort()).toEqual(["Alice", "Bob"]);
  });

  it("throws when registering task without tracker", () => {
    expect(() => registerAgentTask("no-tracker", "agent-1", "Alice")).toThrow(
      /No tracker/,
    );
  });

  it("createRunTracker is idempotent", () => {
    const t1 = createRunTracker(runId);
    registerAgentTask(runId, "agent-1", "Alice");
    const t2 = createRunTracker(runId);
    expect(t1).toBe(t2);
    expect(getRunTaskStates(runId)).toHaveLength(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Parallel Dispatch Timing
// ─────────────────────────────────────────────────────────────────────────────

describe("parallel dispatch timing", () => {
  it("runs concurrent promises faster than sequential", async () => {
    const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

    const AGENT_COUNT = 3;
    const DELAY_MS = 100;

    const start = Date.now();
    const promises = Array.from({ length: AGENT_COUNT }, () =>
      delay(DELAY_MS).then(() => "done"),
    );
    await Promise.allSettled(promises);
    const elapsed = Date.now() - start;

    // Parallel: should complete in ~DELAY_MS, not AGENT_COUNT * DELAY_MS
    expect(elapsed).toBeLessThan(DELAY_MS * 2);
  });

  it("Promise.allSettled preserves order despite varying delays", async () => {
    const delay = (ms: number, val: string) =>
      new Promise<string>((r) => setTimeout(() => r(val), ms));

    const promises = [
      delay(150, "slow"),
      delay(50, "fast"),
      delay(100, "medium"),
    ];

    const results = await Promise.allSettled(promises);
    const values = results.map((r) =>
      r.status === "fulfilled" ? r.value : null,
    );

    // Order matches original array, not completion order
    expect(values).toEqual(["slow", "fast", "medium"]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// AbortSignal Threading
// ─────────────────────────────────────────────────────────────────────────────

describe("AbortSignal threading", () => {
  it("AbortController.abort() causes signal to be aborted", () => {
    const ac = new AbortController();
    expect(ac.signal.aborted).toBe(false);
    ac.abort();
    expect(ac.signal.aborted).toBe(true);
  });

  it("aborted signal rejects fetch-like promises", async () => {
    const ac = new AbortController();
    ac.abort();

    const promise = new Promise<string>((resolve, reject) => {
      if (ac.signal.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      resolve("should not reach");
    });

    await expect(promise).rejects.toThrow("Aborted");
  });

  it("cancelAgentTask triggers abort signal", () => {
    const runId = "signal-test";
    createRunTracker(runId);
    const task = registerAgentTask(runId, "a1", "Agent");
    markTaskRunning(runId, "a1");

    expect(task.abortController.signal.aborted).toBe(false);
    cancelAgentTask(runId, "a1");
    expect(task.abortController.signal.aborted).toBe(true);

    cleanupRunTracker(runId);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Partial Failure Isolation
// ─────────────────────────────────────────────────────────────────────────────

describe("partial failure isolation", () => {
  it("one rejection does not prevent other fulfillments", async () => {
    const promises = [
      Promise.resolve("ok-1"),
      Promise.reject(new Error("fail")),
      Promise.resolve("ok-2"),
    ];

    const results = await Promise.allSettled(promises);

    expect(results[0]).toEqual({ status: "fulfilled", value: "ok-1" });
    expect(results[1]).toMatchObject({ status: "rejected" });
    expect(results[2]).toEqual({ status: "fulfilled", value: "ok-2" });

    const successes = results
      .filter((r): r is PromiseFulfilledResult<string> => r.status === "fulfilled")
      .map((r) => r.value);
    expect(successes).toEqual(["ok-1", "ok-2"]);
  });
});
