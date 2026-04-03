import type { TestResult } from "@/lib/mock-data";
import { cn } from "@/lib/utils";
import { CheckCircle2, XCircle, Loader2 } from "lucide-react";

const statusIcons = {
  passed: { icon: CheckCircle2, className: "text-success" },
  failed: { icon: XCircle, className: "text-destructive" },
  running: { icon: Loader2, className: "text-warning animate-spin" },
};

interface TestsViewProps {
  tests: TestResult[];
}

export function TestsView({ tests }: TestsViewProps) {
  return (
    <div className="h-full overflow-y-auto scrollbar-thin px-6 py-6 space-y-4">
      {tests.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card/30 px-6 py-12 text-center text-sm text-muted-foreground">
          No automated checks have been recorded for this run yet.
        </div>
      ) : null}
      {tests.map((test) => {
        const status = statusIcons[test.status];
        const StatusIcon = status.icon;
        return (
          <div key={test.id} className="rounded-lg border border-border overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 bg-card">
              <div className="flex items-center gap-3">
                <StatusIcon className={cn("w-4 h-4", status.className)} />
                <span className="text-sm font-mono text-foreground">{test.command}</span>
              </div>
              <div className="flex items-center gap-4 text-xs text-muted-foreground">
                <span>{test.agent}</span>
                {test.duration && <span>{test.duration}</span>}
                <span>{test.timestamp}</span>
              </div>
            </div>
            <pre className="px-4 py-3 text-xs font-mono leading-5 text-muted-foreground bg-background whitespace-pre-wrap">
              {test.output}
            </pre>
          </div>
        );
      })}
    </div>
  );
}
