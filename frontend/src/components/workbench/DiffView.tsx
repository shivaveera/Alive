import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { DiffFile } from "@/lib/mock-data";
import { cn } from "@/lib/utils";
import { Check, Clock, ArrowUpRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { trpcMutation } from "@/lib/api";

const statusConfig = {
  pending: {
    label: "Pending",
    icon: Clock,
    className: "text-warning",
    badgeClassName: "bg-yellow-500/15 text-yellow-400 border border-yellow-500/30",
  },
  approved: {
    label: "Approved",
    icon: Check,
    className: "text-success",
    badgeClassName: "bg-green-500/15 text-green-400 border border-green-500/30",
  },
  promoted: {
    label: "Promoted",
    icon: ArrowUpRight,
    className: "text-primary",
    badgeClassName: "bg-blue-500/15 text-blue-400 border border-blue-500/30",
  },
  rejected: {
    label: "Rejected",
    icon: X,
    className: "text-destructive",
    badgeClassName: "bg-red-500/15 text-red-400 border border-red-500/30",
  },
};

interface DiffViewProps {
  diffs: DiffFile[];
  runId?: string;
}

export function DiffView({ diffs, runId }: DiffViewProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [approvingIds, setApprovingIds] = useState<Set<string>>(new Set());
  const [rejectingIds, setRejectingIds] = useState<Set<string>>(new Set());
  const [promotingIds, setPromotingIds] = useState<Set<string>>(new Set());

  const refreshRunViews = async () => {
    if (!runId) return;
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['fileChanges', runId] }),
      queryClient.invalidateQueries({ queryKey: ['runEvents', runId] }),
      queryClient.invalidateQueries({ queryKey: ['runs'] }),
      queryClient.invalidateQueries({ queryKey: ['artifacts'] }),
    ]);
  };

  const handleApprove = async (fileChangeId: string) => {
    if (approvingIds.has(fileChangeId)) return;
    setApprovingIds(prev => new Set([...prev, fileChangeId]));
    try {
      await trpcMutation('run.approveChange', { fileChangeId });
      await refreshRunViews();
      toast({ title: 'Change approved' });
    } catch (e: any) {
      toast({ title: 'Approve failed', description: e.message, variant: 'destructive' });
    } finally {
      setApprovingIds(prev => { const s = new Set(prev); s.delete(fileChangeId); return s; });
    }
  };

  const handleReject = async (fileChangeId: string) => {
    if (rejectingIds.has(fileChangeId)) return;
    setRejectingIds(prev => new Set([...prev, fileChangeId]));
    try {
      await trpcMutation('run.rejectChange', { fileChangeId });
      await refreshRunViews();
      toast({ title: 'Change rejected' });
    } catch (e: any) {
      toast({ title: 'Reject failed', description: e.message, variant: 'destructive' });
    } finally {
      setRejectingIds(prev => { const s = new Set(prev); s.delete(fileChangeId); return s; });
    }
  };

  const handlePromote = async (fileChangeId: string) => {
    if (promotingIds.has(fileChangeId)) return;
    setPromotingIds(prev => new Set([...prev, fileChangeId]));
    try {
      await trpcMutation('run.promoteChange', { fileChangeId });
      await refreshRunViews();
      toast({ title: 'Change promoted' });
    } catch (e: any) {
      toast({ title: 'Promote failed', description: e.message, variant: 'destructive' });
    } finally {
      setPromotingIds(prev => { const s = new Set(prev); s.delete(fileChangeId); return s; });
    }
  };

  const autoPromoteEnabled = true; // Feature: auto-promote is enabled by default

  return (
    <div className="h-full overflow-y-auto scrollbar-thin">
      {autoPromoteEnabled && (
        <div className="mx-6 mt-4 mb-2 flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-4 py-3 text-sm text-emerald-400">
          <ArrowUpRight className="w-4 h-4 shrink-0" />
          <span>Auto-promote is enabled — approved files are automatically promoted to the workspace.</span>
        </div>
      )}
      <div className="px-6 py-6 space-y-6">
      {diffs.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card/30 px-6 py-12 text-center text-sm text-muted-foreground">
          No agent-generated file changes were recorded for this run yet.
        </div>
      ) : null}
      {diffs.map((file) => {
        const status = statusConfig[file.status] ?? statusConfig.pending;
        const fileChangeId = (file as any).id ?? file.filename;
        return (
          <div key={fileChangeId} className="rounded-lg border border-border overflow-hidden">
            {/* File header */}
            <div className="flex items-center justify-between px-4 py-3 bg-card border-b border-border">
              <div className="flex items-center gap-3">
                <span className="text-sm font-mono font-medium text-foreground">{file.filename}</span>
                <span className="text-xs text-muted-foreground">{file.agent}</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs text-success">+{file.additions}</span>
                <span className="text-xs text-destructive">-{file.deletions}</span>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full",
                    status.badgeClassName
                  )}
                >
                  <status.icon className="w-3 h-3" />
                  {autoPromoteEnabled && file.status === "promoted" ? "Auto-promoted" : status.label}
                </span>
                {file.status === "pending" ? (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs"
                      onClick={() => handleReject(fileChangeId)}
                      disabled={rejectingIds.has(fileChangeId)}
                    >
                      Reject
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs"
                      onClick={() => handleApprove(fileChangeId)}
                      disabled={approvingIds.has(fileChangeId)}
                    >
                      Approve
                    </Button>
                  </>
                ) : null}
                {file.status === "approved" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => handlePromote(fileChangeId)}
                    disabled={promotingIds.has(fileChangeId)}
                  >
                    Promote
                  </Button>
                ) : null}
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
    </div>
  );
}
