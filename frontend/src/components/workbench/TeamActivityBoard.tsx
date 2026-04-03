import { useMemo, useState } from "react";
import {
  Activity, AlertTriangle, Bot, CheckCircle2, ChevronRight, Cpu, FileCode2,
  Layers3, MessageSquareText, Sparkles, Wrench, XCircle, Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { trpcMutation } from "@/lib/api";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";

// ── Types ──────────────────────────────────────────────────────

interface TeamAgentRecord {
  id: string;
  name: string;
  role: string;
  color?: string | null;
  provider?: string | null;
  model?: string | null;
  status?: string | null;
}

interface TeamTaskRecord {
  id: string;
  title: string;
  description?: string | null;
  status: string;
  priority?: number | null;
  session?: {
    id: string;
    status: string;
    latestTask?: string | null;
    lastChangedFile?: string | null;
  } | null;
  agent?: { id: string; name: string; role: string; color?: string | null } | null;
}

interface TeamEventRecord {
  id: string;
  type: string;
  title?: string | null;
  content?: string | null;
  createdAt: string;
  agentId?: string | null;
  payload?: Record<string, unknown> | null;
}

interface TeamFileChangeRecord {
  id: string;
  filePath: string;
  status: string;
  changeType?: string | null;
  createdAt: string;
  updatedAt?: string;
  agentId?: string;
}

interface TeamTestRecord {
  id: string;
  status: string;
  command: string;
  createdAt: string;
  agentId?: string;
}

interface TeamArtifactRecord {
  id: string;
  filePath: string;
  updatedAt: string;
  version: number;
  agentId: string;
}

interface TeamActivityBoardProps {
  agents: TeamAgentRecord[];
  tasks?: TeamTaskRecord[];
  events?: TeamEventRecord[];
  fileChanges?: TeamFileChangeRecord[];
  tests?: TeamTestRecord[];
  artifacts?: TeamArtifactRecord[];
  runTitle?: string | null;
  projectId?: string;
}

type AgentWorkStatus = "working" | "blocked" | "queued" | "completed" | "idle" | "error";

// ── Helpers ────────────────────────────────────────────────────

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("");
}

function byNewest<T extends { createdAt?: string; updatedAt?: string }>(items: T[]) {
  return [...items].sort((a, b) => {
    const at = new Date(a.updatedAt ?? a.createdAt ?? 0).getTime();
    const bt = new Date(b.updatedAt ?? b.createdAt ?? 0).getTime();
    return bt - at;
  });
}

function normalizeTaskStatus(status: string) {
  const v = status.toLowerCase();
  if (v === "running" || v === "in-progress") return "working";
  if (v === "review-needed" || v === "needs-attention" || v === "failed") return "blocked";
  if (v === "pending") return "queued";
  if (v === "completed" || v === "done" || v === "no-changes") return "completed";
  return "idle";
}

const ERROR_EVENT_TYPES = new Set(["api.error", "api.rate-limit", "api.timeout", "api.invalid-response", "model.error", "api.missing-key", "run.error"]);

function isErrorEvent(type: string) {
  return ERROR_EVENT_TYPES.has(type) || type.includes("error") || type.includes("fail");
}

function deriveStatus(tasks: TeamTaskRecord[], events: TeamEventRecord[], fileChanges: TeamFileChangeRecord[], artifacts: TeamArtifactRecord[]): AgentWorkStatus {
  if (events.some((e) => isErrorEvent(e.type))) return "error";
  if (tasks.some((t) => normalizeTaskStatus(t.status) === "blocked")) return "blocked";
  if (tasks.some((t) => normalizeTaskStatus(t.status) === "working")) return "working";
  if (tasks.some((t) => normalizeTaskStatus(t.status) === "queued")) return "queued";
  if (events.some((e) => e.type === "run.no-changes")) return "completed";
  if (fileChanges.length > 0 || artifacts.length > 0 || tasks.length > 0) return "completed";
  return "idle";
}

function statusDot(status: AgentWorkStatus) {
  if (status === "working") return "bg-sky-500";
  if (status === "error") return "bg-red-500";
  if (status === "blocked") return "bg-rose-500";
  if (status === "queued") return "bg-amber-500";
  if (status === "completed") return "bg-emerald-500";
  return "bg-zinc-500";
}

function statusBadgeClasses(status: AgentWorkStatus) {
  if (status === "working") return "bg-sky-500/15 text-sky-400 border-sky-500/30";
  if (status === "error") return "bg-red-500/15 text-red-400 border-red-500/30";
  if (status === "blocked") return "bg-rose-500/15 text-rose-400 border-rose-500/30";
  if (status === "queued") return "bg-amber-500/15 text-amber-400 border-amber-500/30";
  if (status === "completed") return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
  return "bg-muted text-muted-foreground border-border";
}

function shortModel(model?: string | null) {
  if (!model) return null;
  return model.replace(/^(claude-|gpt-|gemini-|deepseek-|mistral-)/, "").slice(0, 20);
}

/** Extract delegation instructions from coordinator plan events */
function extractDelegation(events: TeamEventRecord[], agentName: string): string | null {
  const planEvents = events.filter((e) => e.type === "coordinator.plan" || e.type === "task.assigned");
  for (const evt of planEvents) {
    const content = evt.content ?? "";
    // Look for this agent's name in the delegation
    const namePattern = new RegExp(`(?:@?${agentName}|"agentName"\\s*:\\s*"${agentName}")`, "i");
    if (namePattern.test(content)) {
      // Try to extract the task description from JSON
      try {
        const match = content.match(/```json\s*([\s\S]*?)```/);
        if (match) {
          const json = JSON.parse(match[1]);
          const delegations = json.delegations ?? json.tasks ?? [];
          const found = delegations.find((d: any) =>
            (d.agentName ?? d.agent ?? "").toLowerCase() === agentName.toLowerCase()
          );
          if (found) return found.task ?? found.description ?? found.instruction ?? null;
        }
      } catch { /* ignore parse errors */ }
      // Fallback: just show the event title
      if (evt.title) return evt.title;
    }
  }
  // Check task.assigned events directly
  for (const evt of events.filter((e) => e.type === "task.assigned")) {
    if (evt.title?.toLowerCase().includes(agentName.toLowerCase())) {
      return evt.content ?? evt.title ?? null;
    }
  }
  return null;
}

// ── Component ──────────────────────────────────────────────────

export function TeamActivityBoard({
  agents,
  tasks = [],
  events = [],
  fileChanges = [],
  tests = [],
  artifacts = [],
  runTitle,
  projectId,
}: TeamActivityBoardProps) {
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const cards = useMemo(() => {
    return agents.map((agent) => {
      const agentTasks = byNewest(tasks.filter((t) => t.agent?.id === agent.id));
      const agentEvents = byNewest(events.filter((e) => e.agentId === agent.id));
      const agentFileChanges = byNewest(fileChanges.filter((f) => f.agentId === agent.id));
      const agentArtifacts = byNewest(artifacts.filter((a) => a.agentId === agent.id));
      const agentTests = byNewest(tests.filter((t) => t.agentId === agent.id));
      const agentErrors = agentEvents.filter((e) => isErrorEvent(e.type));

      const inProgressTask = agentTasks.find((t) => normalizeTaskStatus(t.status) === "working")
        ?? agentTasks.find((t) => normalizeTaskStatus(t.status) === "queued")
        ?? agentTasks[0] ?? null;
      const latestEvent = agentEvents[0] ?? null;
      const status = deriveStatus(agentTasks, agentEvents, agentFileChanges, agentArtifacts);
      const delegation = extractDelegation(events, agent.name);

      return {
        agent,
        status,
        task: inProgressTask?.title ?? latestEvent?.title ?? null,
        delegation,
        latestOutput: agentEvents.find((e) => !isErrorEvent(e.type))?.content ?? null,
        fileCount: agentFileChanges.length,
        files: agentFileChanges.slice(0, 5).map((f) => f.filePath),
        artifactCount: agentArtifacts.length,
        artifactFiles: agentArtifacts.slice(0, 5).map((a) => a.filePath),
        passedTests: agentTests.filter((t) => t.status === "passed").length,
        failedTests: agentTests.filter((t) => t.status === "failed").length,
        errors: agentErrors.map((e) => ({
          type: e.type,
          message: e.content ?? e.title ?? "Unknown error",
          time: new Date(e.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        })),
        latestTool: agentEvents.find((e) => e.type === "tool.called")?.payload?.toolName as string | undefined,
      };
    });
  }, [agents, tasks, events, fileChanges, tests, artifacts]);

  const selected = cards.find((c) => c.agent.id === selectedAgentId) ?? null;

  const summary = useMemo(() => {
    const working = cards.filter((c) => c.status === "working").length;
    const errors = cards.filter((c) => c.status === "error").length;
    const completed = cards.filter((c) => c.status === "completed").length;
    const totalTasks = tasks.length;
    const doneTasks = tasks.filter((t) => normalizeTaskStatus(t.status) === "completed").length;
    // Detect workflow phase from events
    const hasPlanning = events.some((e) => e.type === "coordinator.plan");
    const hasExecution = tasks.some((t) => normalizeTaskStatus(t.status) === "working");
    const hasReview = events.some((e) => e.type === "coordinator.review.requested");
    const allDone = totalTasks > 0 && doneTasks === totalTasks;
    let phase = "Idle";
    if (allDone) phase = "Complete";
    else if (hasReview) phase = "Reviewing";
    else if (hasExecution) phase = "Executing";
    else if (hasPlanning) phase = "Planning";
    return { working, errors, completed, totalTasks, doneTasks, phase };
  }, [cards, tasks, events]);

  // Delegation plan summary
  const planSummary = useMemo(() => {
    const planEvt = events.find((e) => e.type === "coordinator.plan");
    if (!planEvt?.content) return null;
    // Extract first meaningful line
    const lines = planEvt.content.split("\n").filter((l) => l.trim().length > 5);
    return lines[0]?.trim().slice(0, 200) ?? null;
  }, [events]);

  const handleModelChange = async (agentId: string, model: string) => {
    try {
      await trpcMutation("agent.update", { id: agentId, model });
      queryClient.invalidateQueries({ queryKey: ["project", projectId] });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      toast({ title: "Model updated" });
    } catch (e: any) {
      toast({ title: "Failed to update model", description: e.message, variant: "destructive" });
    }
  };

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Summary bar */}
      <div className="flex items-center gap-4 px-5 py-3 border-b border-border bg-card/30 shrink-0">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" />
          <span className="text-sm font-medium text-foreground">Team</span>
        </div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            <span className={cn("w-2 h-2 rounded-full", summary.working > 0 ? "bg-sky-500 animate-pulse" : "bg-zinc-600")} />
            {summary.working} active
          </span>
          {summary.errors > 0 && (
            <span className="flex items-center gap-1 text-red-400">
              <AlertTriangle className="w-3 h-3" />
              {summary.errors} errors
            </span>
          )}
          <span>{summary.completed} done</span>
          <span className="border-l border-border pl-3">{summary.doneTasks}/{summary.totalTasks} tasks</span>
          <Badge variant="outline" className="text-[10px] px-1.5 py-0">{summary.phase}</Badge>
        </div>
        {runTitle && <span className="ml-auto text-[10px] text-muted-foreground truncate max-w-[200px]">{runTitle}</span>}
      </div>

      {/* Plan summary if exists */}
      {planSummary && (
        <div className="px-5 py-2 border-b border-border bg-primary/5 text-xs text-muted-foreground flex items-center gap-2 shrink-0">
          <Bot className="w-3 h-3 text-primary shrink-0" />
          <span className="truncate">{planSummary}</span>
        </div>
      )}

      {/* Split panel: table left, detail right */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Agent roster table */}
        <div className={cn("border-r border-border overflow-y-auto scrollbar-thin shrink-0", selected ? "w-[420px]" : "flex-1")}>
          <table className="w-full text-xs">
            <thead className="sticky top-0 z-10 bg-card/90 backdrop-blur">
              <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                <th className="text-left py-2 px-3 font-medium w-5"></th>
                <th className="text-left py-2 px-2 font-medium">Agent</th>
                <th className="text-left py-2 px-2 font-medium">Model</th>
                <th className="text-left py-2 px-2 font-medium">Task</th>
                <th className="text-center py-2 px-2 font-medium w-12">Files</th>
                <th className="text-center py-2 px-2 font-medium w-16">Tests</th>
                <th className="text-center py-2 px-2 font-medium w-5"></th>
              </tr>
            </thead>
            <tbody>
              {cards.map((card) => (
                <tr
                  key={card.agent.id}
                  onClick={() => setSelectedAgentId(card.agent.id === selectedAgentId ? null : card.agent.id)}
                  className={cn(
                    "border-b border-border/50 cursor-pointer transition-colors",
                    card.agent.id === selectedAgentId ? "bg-primary/10" : "hover:bg-card/50"
                  )}
                >
                  <td className="px-3 py-2.5">
                    <div className={cn("w-2 h-2 rounded-full", statusDot(card.status))} />
                  </td>
                  <td className="px-2 py-2.5">
                    <div className="flex items-center gap-2">
                      <div
                        className="w-6 h-6 rounded-full flex items-center justify-center text-[9px] font-bold text-white shrink-0"
                        style={{ backgroundColor: card.agent.color ?? "#6366f1" }}
                      >
                        {initials(card.agent.name)}
                      </div>
                      <div className="min-w-0">
                        <div className="font-medium text-foreground truncate">{card.agent.name}</div>
                        <div className="text-[10px] text-muted-foreground truncate">{card.agent.role}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-2 py-2.5">
                    {card.agent.model ? (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-muted text-[10px] text-muted-foreground font-mono truncate max-w-[120px]">
                        <Cpu className="w-2.5 h-2.5 shrink-0" />
                        {shortModel(card.agent.model)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground/50">-</span>
                    )}
                  </td>
                  <td className="px-2 py-2.5">
                    <span className="text-foreground/80 truncate block max-w-[200px]">
                      {card.task ?? <span className="text-muted-foreground/50">idle</span>}
                    </span>
                  </td>
                  <td className="px-2 py-2.5 text-center">
                    {card.fileCount > 0 ? (
                      <span className="text-foreground">{card.fileCount}</span>
                    ) : (
                      <span className="text-muted-foreground/40">0</span>
                    )}
                  </td>
                  <td className="px-2 py-2.5 text-center">
                    <div className="flex items-center justify-center gap-1">
                      {card.passedTests > 0 && <span className="text-emerald-400">{card.passedTests}P</span>}
                      {card.failedTests > 0 && <span className="text-red-400">{card.failedTests}F</span>}
                      {card.passedTests === 0 && card.failedTests === 0 && <span className="text-muted-foreground/40">-</span>}
                    </div>
                  </td>
                  <td className="px-2 py-2.5">
                    {card.errors.length > 0 && (
                      <AlertTriangle className="w-3.5 h-3.5 text-red-400" />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Detail panel */}
        {selected && (
          <div className="flex-1 overflow-y-auto scrollbar-thin bg-background/30">
            <div className="p-5 space-y-4">
              {/* Header */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div
                    className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold text-white"
                    style={{ backgroundColor: selected.agent.color ?? "#6366f1" }}
                  >
                    {initials(selected.agent.name)}
                  </div>
                  <div>
                    <h3 className="text-sm font-medium text-foreground">{selected.agent.name}</h3>
                    <p className="text-xs text-muted-foreground">{selected.agent.role}</p>
                  </div>
                </div>
                <Badge variant="outline" className={cn("capitalize text-[10px]", statusBadgeClasses(selected.status))}>
                  {selected.status}
                </Badge>
              </div>

              {/* Model selector */}
              <div className="rounded-lg border border-border bg-card/50 p-3">
                <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground mb-2">
                  <Cpu className="w-3.5 h-3.5" />
                  Model
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">{selected.agent.provider ?? "anthropic"} /</span>
                  <select
                    className="flex-1 rounded border border-border bg-background px-2 py-1 text-xs text-foreground"
                    value={selected.agent.model ?? ""}
                    onChange={(e) => handleModelChange(selected.agent.id, e.target.value)}
                  >
                    <option value="">Select model</option>
                    {selected.agent.provider === "anthropic" || !selected.agent.provider ? (
                      <>
                        <option value="claude-opus-4-6">claude-opus-4-6</option>
                        <option value="claude-sonnet-4-6">claude-sonnet-4-6</option>
                        <option value="claude-haiku-4-5-20251001">claude-haiku-4-5</option>
                      </>
                    ) : selected.agent.provider === "openai" ? (
                      <>
                        <option value="gpt-5.4-mini">gpt-5.4-mini</option>
                        <option value="o3">o3</option>
                        <option value="o1">o1</option>
                      </>
                    ) : (
                      <option value={selected.agent.model ?? ""}>{selected.agent.model ?? "default"}</option>
                    )}
                  </select>
                </div>
              </div>

              {/* Instructions from Team Lead */}
              {selected.delegation && (
                <div className="rounded-lg border border-primary/20 bg-primary/5 p-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-primary mb-2">
                    <Bot className="w-3.5 h-3.5" />
                    Instructions from Team Lead
                  </div>
                  <p className="text-xs leading-relaxed text-foreground">{selected.delegation}</p>
                </div>
              )}

              {/* Current task */}
              {selected.task && (
                <div className="rounded-lg border border-border bg-card/50 p-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground mb-2">
                    <Zap className="w-3.5 h-3.5" />
                    Current Task
                  </div>
                  <p className="text-xs text-foreground">{selected.task}</p>
                </div>
              )}

              {/* Errors */}
              {selected.errors.length > 0 && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-red-400 mb-2">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Errors ({selected.errors.length})
                  </div>
                  <div className="space-y-2">
                    {selected.errors.map((err, i) => (
                      <div key={i} className="flex items-start gap-2 text-xs">
                        <Badge variant="outline" className="text-[9px] px-1 py-0 shrink-0 border-red-500/30 text-red-400">
                          {err.type.replace("api.", "").replace("model.", "")}
                        </Badge>
                        <span className="text-foreground/80 flex-1">{err.message}</span>
                        <span className="text-muted-foreground shrink-0">{err.time}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Latest output */}
              {selected.latestOutput && (
                <div className="rounded-lg border border-border bg-card/50 p-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground mb-2">
                    <Activity className="w-3.5 h-3.5" />
                    Latest Output
                  </div>
                  <p className="text-xs leading-relaxed text-foreground/80 max-h-[200px] overflow-y-auto whitespace-pre-wrap">
                    {selected.latestOutput.slice(0, 1000)}
                    {selected.latestOutput.length > 1000 && "..."}
                  </p>
                </div>
              )}

              {/* Files changed */}
              {selected.files.length > 0 && (
                <div className="rounded-lg border border-border bg-card/50 p-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground mb-2">
                    <FileCode2 className="w-3.5 h-3.5" />
                    Files Changed ({selected.fileCount})
                  </div>
                  <div className="space-y-1">
                    {selected.files.map((f) => (
                      <p key={f} className="text-xs font-mono text-foreground/80 truncate">{f}</p>
                    ))}
                    {selected.fileCount > 5 && (
                      <p className="text-[10px] text-muted-foreground">+{selected.fileCount - 5} more</p>
                    )}
                  </div>
                </div>
              )}

              {/* Artifacts */}
              {selected.artifactFiles.length > 0 && (
                <div className="rounded-lg border border-border bg-card/50 p-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground mb-2">
                    <Layers3 className="w-3.5 h-3.5" />
                    Chat Artifacts ({selected.artifactCount})
                  </div>
                  <div className="space-y-1">
                    {selected.artifactFiles.map((f) => (
                      <p key={f} className="text-xs font-mono text-foreground/80 truncate">{f}</p>
                    ))}
                  </div>
                </div>
              )}

              {/* Tool & test summary */}
              <div className="flex flex-wrap gap-2">
                {selected.latestTool && (
                  <Badge variant="outline" className="gap-1 text-[10px]">
                    <Wrench className="h-2.5 w-2.5" /> {selected.latestTool}
                  </Badge>
                )}
                {selected.passedTests > 0 && (
                  <Badge variant="outline" className="gap-1 text-[10px] border-emerald-500/30 text-emerald-400">
                    <CheckCircle2 className="h-2.5 w-2.5" /> {selected.passedTests} passed
                  </Badge>
                )}
                {selected.failedTests > 0 && (
                  <Badge variant="outline" className="gap-1 text-[10px] border-red-500/30 text-red-400">
                    <XCircle className="h-2.5 w-2.5" /> {selected.failedTests} failed
                  </Badge>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
