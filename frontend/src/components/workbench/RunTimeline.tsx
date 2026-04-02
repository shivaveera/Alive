import type { TimelineEvent } from "@/lib/mock-data";
import { cn } from "@/lib/utils";
import { MessageSquare, GitCompare, FlaskConical, Activity, ListTodo } from "lucide-react";

const typeIcons = {
  message: MessageSquare,
  diff: GitCompare,
  test: FlaskConical,
  status: Activity,
  task: ListTodo,
};

interface RunTimelineProps {
  events: TimelineEvent[];
}

export function RunTimeline({ events }: RunTimelineProps) {
  return (
    <div className="h-full overflow-y-auto scrollbar-thin px-6 py-6">
      <div className="max-w-2xl space-y-0">
        {events.map((event, i) => {
          const Icon = typeIcons[event.type];
          return (
            <div key={event.id} className="flex gap-4 relative">
              {/* Line */}
              {i < events.length - 1 && (
                <div className="absolute left-[13px] top-8 bottom-0 w-px bg-border" />
              )}
              {/* Icon */}
              <div className="w-7 h-7 rounded-full bg-muted flex items-center justify-center shrink-0 z-10">
                <Icon className="w-3.5 h-3.5 text-muted-foreground" />
              </div>
              {/* Content */}
              <div className="pb-6 flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm text-foreground">{event.title}</span>
                  {event.agent && (
                    <span className="text-xs text-muted-foreground">· {event.agent}</span>
                  )}
                </div>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="text-xs text-muted-foreground">{event.timestamp}</span>
                  {event.detail && (
                    <span className="text-xs text-muted-foreground">— {event.detail}</span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
