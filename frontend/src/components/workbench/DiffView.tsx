import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { DiffFile } from "@/lib/mock-data";
import { cn } from "@/lib/utils";
import { Check, Clock, ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { trpcMutation } from "@/lib/api";

const statusConfig = {
  pending: { label: "Pending", icon: Clock, className: "text-warning" },
  approved: { label: "Approved", icon: Check, className: "text-success" },
  promoted: { label: "Promoted", icon: ArrowUpRight, className: "text-primary" },
};

interface DiffViewProps {
  diffs: DiffFile[];
  runId?: string;
}

export function DiffView({ diffs, runId }: DiffViewProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [approvingIds, setApprovingIds] = useState<Set<string>>(new Set());

  const handleApprove = async (fileChangeId: string) => {
    if (approvingIds.has(fileChangeId)) return;
    setApprovingIds(prev => new Set([...prev, fileChangeId]));
    try {
      await trpcMutation('run.approveChange', { fileChangeId });
      // Immediately refresh file changes so the UI updates
      if (runId) {
        await queryClient.invalidateQueries({ queryKey: ['fileChanges', runId] });
        await queryClient.invalidateQueries({ queryKey: ['runEvents', runId] });
      }
      toast({ title: 'Change approved' });
    } catch (e: any) {
      toast({ title: 'Approve failed', description: e.message, variant: 'destructive' });
    } finally {
      setApprovingIds(prev => { const s = new Set(prev); s.delete(fileChangeId); return s; });
    }
  };

  return (
    <div className="h-full overflow-y-auto scrollbar-thin px-6 py-6 space-y-6">
      {diffs.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card/30 px-6 py-12 text-center text-sm text-muted-foreground">
          No agent-generated file changes were recorded for this run yet.
        </div>
      ) : null}
      {diffs.map((file) => {
        const status = statusConfig[file.status];
        return (
          <div key={file.filename} className="rounded-lg border border-border overflow-hidden">
            {/* File header */}
            <div className="flex items-center justify-between px-4 py-3 bg-card border-b border-border">
              <div className="flex items-center gap-3">
                <span className="text-sm font-mono font-medium text-foreground">{file.filename}</span>
                <span className="text-xs text-muted-foreground">{file.agent}</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs text-success">+{file.additions}</span>
                <span className="text-xs text-destructive">-{file.deletions}</span>
                <div className={cn("flex items-center gap-1 text-xs font-medium", status.className)}>
                  <status.icon className="w-3 h-3" />
                  {status.label}
                </div>
                {file.status === "pending" && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => handleApprove((file as any).id ?? file.filename)}
                    disabled={approvingIds.has((file as any).id ?? file.filename)}
                  >
                    Approve
                  </Button>
                )}
              </div>
            </div>

            {/* Diff content */}
            <div className="bg-background">
              {file.hunks.map((hunk, hi) => (
                <div key={hi}>
                  <div className="px-4 py-1 text-xs font-mono text-muted-foreground bg-muted border-b border-border">
                    {hunk.header}
                  </div>
                  <pre className="text-xs font-mono leading-6">
                    {hunk.lines.map((line, li) => (
                      <div
                        key={li}
                        className={cn(
                          "px-4",
                          line.type === "add" && "bg-success/8 text-success",
                          line.type === "remove" && "bg-destructive/8 text-destructive",
                          line.type === "context" && "text-muted-foreground"
                        )}
                      >
                        <span className="select-none inline-block w-4 mr-2 opacity-50">
                          {line.type === "add" ? "+" : line.type === "remove" ? "-" : " "}
                        </span>
                        {line.content}
                      </div>
                    ))}
                  </pre>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
