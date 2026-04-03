import AgentPlan, {
  type AgentPlanSubtask,
  type AgentPlanTask,
} from "@/components/ui/agent-plan";
import type { TimelineEvent } from "@/lib/mock-data";
import { cn } from "@/lib/utils";
import {
  Activity,
  FlaskConical,
  GitCompare,
  ListTodo,
  MessageSquare,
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

function mapTaskStatus(status: string) {
  if (status === "completed" || status === "done") {
    return "completed";
  }
  if (status === "in-progress" || status === "running") {
    return "in-progress";
  }
  if (status === "review-needed" || status === "needs-attention") {
    return "need-help";
  }
  if (status === "failed") {
    return "failed";
  }
  return "pending";
}

function mapPriority(priority?: number | null) {
  if ((priority ?? 0) >= 3) {
    return "high";
  }
  if ((priority ?? 0) >= 2) {
    return "medium";
  }
  return "low";
}

function deriveGroupStatus(subtasks: AgentPlanSubtask[]) {
  if (subtasks.some((task) => task.status === "failed")) {
    return "failed";
  }
  if (subtasks.some((task) => task.status === "need-help")) {
    return "need-help";
  }
  if (subtasks.some((task) => task.status === "in-progress")) {
    return "in-progress";
  }
  if (subtasks.length > 0 && subtasks.every((task) => task.status === "completed")) {
    return "completed";
  }
  return "pending";
}

function toAgentPlanTasks(tasks: RunTaskRecord[]) {
  const grouped = new Map<string, AgentPlanTask>();

  for (const task of tasks) {
    const agentKey = task.agent?.id ?? "unassigned";
    const existing = grouped.get(agentKey);
    const subtask: AgentPlanSubtask = {
      id: task.id,
      title: task.title,
      description: [
        task.description?.trim(),
        task.session?.latestTask?.trim()
          ? `Session task: ${task.session.latestTask.trim()}`
          : null,
      ]
        .filter(Boolean)
        .join("\n\n"),
      status: mapTaskStatus(task.status),
      priority: mapPriority(task.priority),
      tools: [
        task.assignedBy ? `Assigned by ${task.assignedBy}` : null,
        task.session?.lastChangedFile
          ? `File ${task.session.lastChangedFile}`
          : null,
        task.session?.status ? `Session ${task.session.status}` : null,
      ].filter(Boolean) as string[],
    };

    if (existing) {
      existing.subtasks.push(subtask);
      existing.status = deriveGroupStatus(existing.subtasks);
      if (subtask.priority === "high") {
        existing.priority = "high";
      } else if (
        subtask.priority === "medium" &&
        existing.priority !== "high"
      ) {
        existing.priority = "medium";
      }
      continue;
    }

    grouped.set(agentKey, {
      id: agentKey,
      title: task.agent?.name ?? "Unassigned",
      description: task.agent?.role ?? "Run task group",
      status: subtask.status,
      priority: subtask.priority,
      level: 0,
      dependencies: [],
      subtasks: [subtask],
    });
  }

  return [...grouped.values()];
}

export function RunTimeline({ events, tasks = [] }: RunTimelineProps) {
  const plannedTasks = toAgentPlanTasks(tasks);

  return (
    <div className="h-full overflow-y-auto px-6 py-6 scrollbar-thin">
      <div className="space-y-6">
        {plannedTasks.length > 0 && (
          <section className="space-y-3">
            <div>
              <h3 className="text-sm font-medium text-foreground">Agent Plan</h3>
              <p className="text-xs text-muted-foreground">
                Live grouped run tasks by agent, with expandable task detail.
              </p>
            </div>
            <AgentPlan tasks={plannedTasks} interactive={false} className="p-0" />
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
