import type { TimelineEvent } from "@/lib/mock-data";
import { cn } from "@/lib/utils";
import {
  Activity,
  CheckCircle2,
  Circle,
  FlaskConical,
  GitCompare,
  ListTodo,
  Loader2,
  MessageSquare,
  XCircle,
} from "lucide-react";

const typeIcons = {
  message: MessageSquare,
  diff: GitCompare,
  test: FlaskConical,
  status: Activity,
  task: ListTodo,
};

interface RunTaskRecord {
  id: string;
  title: string;
  description?: string | null;
  status: string;
  priority?: number | null;
  assignedBy?: string | null;
  agent?: {
    id: string;
    name: string;
    role: string;
    color?: string | null;
  } | null;
  session?: {
    id: string;
    status: string;
    latestTask?: string | null;
    lastChangedFile?: string | null;
  } | null;
}

interface RunTimelineProps {
  events: TimelineEvent[];
  tasks?: RunTaskRecord[];
}

const AGENT_COLORS = [
  "#3b82f6", // blue
  "#8b5cf6", // violet
  "#f59e0b", // amber
  "#10b981", // emerald
  "#ef4444", // red
  "#ec4899", // pink
  "#06b6d4", // cyan
  "#f97316", // orange
];

function getAgentColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AGENT_COLORS[Math.abs(hash) % AGENT_COLORS.length]!;
}

function normalizeStatus(status?: string): string {
  if (!status) return "pending";
  const s = status.toLowerCase();
  if (s === "completed" || s === "done" || s === "no-changes") return "completed";
  if (s === "running" || s === "in-progress") return "working";
  if (s === "failed" || s === "review-needed" || s === "needs-attention") return "failed";
  return "pending";
}

function groupTasksByAgent(tasks: RunTaskRecord[]): Record<string, { color: string; tasks: RunTaskRecord[] }> {
  const groups: Record<string, { color: string; tasks: RunTaskRecord[] }> = {};
  for (const task of tasks) {
    const agentName = task.agent?.name ?? "Unassigned";
    if (!groups[agentName]) {
      groups[agentName] = {
        color: task.agent?.color ?? getAgentColor(agentName),
        tasks: [],
      };
    }
    groups[agentName].tasks.push(task);
  }
  return groups;
}

export function RunTimeline({ events, tasks = [] }: RunTimelineProps) {
  const tasksByAgent = groupTasksByAgent(tasks);
  const hasAgentTasks = Object.keys(tasksByAgent).length > 0;

  return (
    <div className="h-full overflow-y-auto px-6 py-6 scrollbar-thin">
      <div className="space-y-6">
        {hasAgentTasks && (
          <section className="space-y-3">
            <div>
              <h3 className="text-sm font-medium text-foreground">Agent Plan</h3>
              <p className="text-xs text-muted-foreground">
                Task checklist grouped by agent.
              </p>
            </div>
            <div className="space-y-4">
              {Object.entries(tasksByAgent).map(([agentName, group]) => {
                const completedCount = group.tasks.filter(
                  (t) => normalizeStatus(t.status) === "completed",
                ).length;
                return (
                  <div
                    key={agentName}
                    className="rounded-lg border border-border bg-card/30 overflow-hidden"
                  >
                    <div className="flex items-center justify-between px-4 py-2.5 bg-card/50 border-b border-border">
                      <div className="flex items-center gap-2">
                        <div
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: group.color }}
                        />
                        <span className="text-sm font-medium text-foreground">
                          {agentName}
                        </span>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {completedCount}/{group.tasks.length} done
                      </span>
                    </div>
                    <div className="divide-y divide-border/50">
                      {group.tasks.map((task, i) => {
                        const status = normalizeStatus(task.status);
                        return (
                          <div
                            key={task.id || i}
                            className="flex items-start gap-3 px-4 py-2.5"
                          >
                            <div className="mt-0.5 shrink-0">
                              {status === "completed" ? (
                                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                              ) : status === "working" ? (
                                <Loader2 className="w-4 h-4 text-sky-500 animate-spin" />
                              ) : status === "failed" ? (
                                <XCircle className="w-4 h-4 text-red-500" />
                              ) : (
                                <Circle className="w-4 h-4 text-zinc-500" />
                              )}
                            </div>
                            <div className="flex-1 min-w-0">
                              <p
                                className={cn(
                                  "text-sm",
                                  status === "completed"
                                    ? "text-muted-foreground line-through"
                                    : "text-foreground",
                                )}
                              >
                                {task.title || task.description || `Task ${i + 1}`}
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <section className="space-y-3">
          <div>
            <h3 className="text-sm font-medium text-foreground">Event Log</h3>
            <p className="text-xs text-muted-foreground">
              Chronological run activity, diffs, tests, and status changes.
            </p>
          </div>

          <div className="max-w-3xl space-y-0 rounded-lg border border-border bg-card p-5">
            {events.length === 0 ? (
              <div className="py-10 text-center text-sm text-muted-foreground">
                No timeline events yet.
              </div>
            ) : (
              events.map((event, index) => {
                const Icon = typeIcons[event.type];
                return (
                  <div key={event.id} className="relative flex gap-4">
                    {index < events.length - 1 && (
                      <div className="absolute top-8 bottom-0 left-[13px] w-px bg-border" />
                    )}
                    <div className="z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted">
                      <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                    </div>
                    <div className="min-w-0 flex-1 pb-6">
                      <div className="flex items-center gap-2">
                        <span className="text-sm text-foreground">{event.title}</span>
                        {event.agent && (
                          <span className="text-xs text-muted-foreground">
                            · {event.agent}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2">
                        <span className="text-xs text-muted-foreground">
                          {event.timestamp}
                        </span>
                        {event.detail && (
                          <span
                            className={cn(
                              "text-xs text-muted-foreground",
                              event.type === "status" && "text-foreground/80",
                            )}
                          >
                            {event.detail}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
