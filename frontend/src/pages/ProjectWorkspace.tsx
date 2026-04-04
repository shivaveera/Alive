import { useParams } from "react-router-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { TopBar } from "@/components/layout/TopBar";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { trpcMutation, trpcQuery } from "@/lib/api";
import type { ChatMessage, DiffFile, TestResult, TimelineEvent } from "@/lib/mock-data";
import { ComposerPanel } from "@/components/workbench/ComposerPanel";
import { DiffView } from "@/components/workbench/DiffView";
import { FileExplorer } from "@/components/workbench/FileExplorer";
import { TeamActivityBoard } from "@/components/workbench/TeamActivityBoard";
import { TestsView } from "@/components/workbench/TestsView";
import { RunTimeline } from "@/components/workbench/RunTimeline";
import { useToast } from "@/hooks/use-toast";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { MessageSquare, GitCompare, FolderTree, FlaskConical, Clock, RefreshCw, Save, Plus, MessageSquareText, Users, Monitor, ScrollText, Play, Square, ExternalLink } from "lucide-react";
import { InteractiveLogsTable } from "@/components/ui/interactive-logs-table";
import { PixelAgentOffice } from "@/components/pixel-office";
import type { AgentVisualState } from "@/components/pixel-office";
import AnimatedTooltipMotion from "@/components/ui/animated-tooltip";


function parseDiffHunks(diff: string) {
  const hunks: { header: string; lines: { type: 'add' | 'remove' | 'context'; content: string }[] }[] = [];
  let current: typeof hunks[0] | null = null;
  for (const line of diff.split('\n')) {
    if (line.startsWith('@@')) {
      current = { header: line, lines: [] };
      hunks.push(current);
    } else if (current) {
      if (line.startsWith('+')) current.lines.push({ type: 'add', content: line.slice(1) });
      else if (line.startsWith('-')) current.lines.push({ type: 'remove', content: line.slice(1) });
      else current.lines.push({ type: 'context', content: line.slice(1) });
    }
  }
  return hunks;
}

function getConversationMessageCount(conversation: any) {
  return Number(conversation?._count?.messages ?? conversation?.messages?.length ?? 0);
}

function normalizeAgentVisualStatus(
  baseStatus: string | null | undefined,
  taskStatus?: string | null,
  hasError?: boolean,
  hasFailingTest?: boolean,
): AgentVisualState["status"] {
  if (hasError) return "error";
  if (hasFailingTest) return "testing";

  const normalizedTask = (taskStatus ?? "").toLowerCase();
  if (normalizedTask === "running" || normalizedTask === "in-progress") return "writing";
  if (normalizedTask === "pending") return "thinking";
  if (normalizedTask === "review-needed") return "reviewing";
  if (normalizedTask === "completed" || normalizedTask === "no-changes") return "idle";

  const normalizedBase = (baseStatus ?? "").toLowerCase();
  if (normalizedBase === "thinking") return "thinking";
  if (normalizedBase === "responding" || normalizedBase === "active") return "writing";
  if (normalizedBase === "waiting") return "waiting";
  if (normalizedBase === "error") return "error";
  return "idle";
}

function canonicalizeConversations(conversations: any[]) {
  const mainCandidates = conversations.filter(
    (conversation) => (conversation.title ?? "Main") === "Main",
  );

  if (mainCandidates.length <= 1) {
    return conversations;
  }

  const canonicalMain = [...mainCandidates].sort((left, right) => {
    const messageDelta =
      getConversationMessageCount(right) - getConversationMessageCount(left);
    if (messageDelta !== 0) {
      return messageDelta;
    }

    const summaryDelta =
      Number(Boolean(right.summary)) - Number(Boolean(left.summary));
    if (summaryDelta !== 0) {
      return summaryDelta;
    }

    return new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime();
  })[0];

  return conversations.filter((conversation) => {
    if ((conversation.title ?? "Main") !== "Main") {
      return true;
    }

    return conversation.id === canonicalMain?.id;
  });
}

function PreviewPanel({ projectId }: { projectId: string }) {
  const [previewState, setPreviewState] = useState<{
    running: boolean;
    url?: string;
    port?: number;
    status: string;
    logs: string[];
    error?: string;
  }>({ running: false, status: "stopped", logs: [] });
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  // Poll preview status — always poll to auto-detect servers started by run completion
  const statusQuery = useQuery({
    queryKey: ["preview-status", projectId],
    queryFn: () => trpcQuery("workspace.previewStatus", { projectId }),
    refetchInterval: 5000,
  });

  useEffect(() => {
    if (statusQuery.data) {
      setPreviewState(statusQuery.data as any);
    }
  }, [statusQuery.data]);

  const handleStart = async () => {
    setLoading(true);
    try {
      const result = await trpcMutation("workspace.startPreview", { projectId });
      setPreviewState({ running: true, ...(result as any) });
      toast({ title: "Preview server started", description: `Running on port ${(result as any).port}` });
    } catch (e) {
      toast({ title: "Failed to start preview", description: (e as Error).message, variant: "destructive" });
    } finally {
      setLoading(false);
      statusQuery.refetch();
    }
  };

  const handleStop = async () => {
    try {
      await trpcMutation("workspace.stopPreview", { projectId });
      setPreviewState({ running: false, status: "stopped", logs: [] });
      toast({ title: "Preview server stopped" });
    } catch (e) {
      toast({ title: "Failed to stop", description: (e as Error).message, variant: "destructive" });
    }
    statusQuery.refetch();
  };

  return (
    <div className="h-full flex flex-col">
      <div className="flex items-center justify-between gap-2 px-6 py-3 border-b border-border bg-card/30">
        <div className="flex items-center gap-3">
          {previewState.running ? (
            <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          ) : (
            <div className="w-2 h-2 rounded-full bg-muted-foreground/40" />
          )}
          <span className="text-sm font-medium text-foreground">
            {previewState.running ? "Preview Running" : "Preview Stopped"}
          </span>
          {previewState.port && (
            <span className="text-xs text-muted-foreground">
              Port {previewState.port}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {previewState.running && previewState.url && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => window.open(previewState.url, "_blank")}
            >
              <ExternalLink className="w-3.5 h-3.5 mr-1" />
              Open in Tab
            </Button>
          )}
          {previewState.running ? (
            <Button variant="destructive" size="sm" onClick={handleStop}>
              <Square className="w-3.5 h-3.5 mr-1" />
              Stop
            </Button>
          ) : (
            <Button size="sm" onClick={handleStart} disabled={loading}>
              <Play className="w-3.5 h-3.5 mr-1" />
              {loading ? "Starting..." : "Start Preview"}
            </Button>
          )}
        </div>
      </div>

      {previewState.running && previewState.url ? (
        <iframe
          src={previewState.url}
          className="flex-1 w-full border-0 bg-white"
          title="App Preview"
          sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
        />
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center gap-4 text-muted-foreground">
          {previewState.status === "failed" ? (
            <>
              <div className="text-destructive font-medium">Preview failed to start</div>
              <p className="text-sm max-w-md text-center">{previewState.error}</p>
              {previewState.logs.length > 0 && (
                <pre className="text-xs bg-muted/50 rounded-lg p-4 max-w-2xl max-h-48 overflow-auto w-full">
                  {previewState.logs.slice(-20).join("\n")}
                </pre>
              )}
            </>
          ) : (
            <>
              <Monitor className="w-12 h-12 text-muted-foreground/30" />
              <p className="text-sm">Click "Start Preview" to launch the app your agents built</p>
              <p className="text-xs text-muted-foreground/60">
                Detects npm/vite/next projects and starts the dev server automatically
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default function ProjectWorkspace() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("chat");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [teamLeadAgentId, setTeamLeadAgentId] = useState("");
  const [sharedMemory, setSharedMemory] = useState("");
  const [heartbeatEnabled, setHeartbeatEnabled] = useState(true);
  const [savingProjectSettings, setSavingProjectSettings] = useState(false);
  const [triggeringHeartbeat, setTriggeringHeartbeat] = useState(false);
  const [creatingConversation, setCreatingConversation] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const { data: project } = useQuery({
    queryKey: ['project', id],
    queryFn: () => trpcQuery('project.getById', { id }),
    enabled: !!id,
  });

  const { data: conversations = [] } = useQuery({
    queryKey: ["conversations", id],
    queryFn: () => trpcQuery("conversation.listByProject", { projectId: id }),
    enabled: !!id,
    staleTime: 10_000,
  });

  const { data: runs = [] } = useQuery({
    queryKey: ['runs', id],
    queryFn: () => trpcQuery('run.listByProject', { projectId: id }),
    enabled: !!id,
    refetchInterval: (query: any) => {
      const runs = (query?.state?.data ?? []) as any[];
      return runs.some((r: any) => r.status === 'running') ? 2000 : false;
    },
  });

  const conversationRecords = useMemo(
    () => canonicalizeConversations((conversations as any[]) ?? []),
    [conversations],
  );
  const activeConversation = conversationRecords.find((conversation) => conversation.id === activeConversationId)
    ?? conversationRecords.find((conversation) => conversation.title === "Main")
    ?? conversationRecords[0]
    ?? null;
  const resolvedConversationId = activeConversation?.id ?? null;

  useEffect(() => {
    setSelectedRunId(null);
    setActiveConversationId(null);
    setControlsOpen(false);
  }, [id]);

  useEffect(() => {
    if (!id) return;
    const storageKey = `ao-active-conversation:${id}`;
    const storedConversationId = window.localStorage.getItem(storageKey);
    if (storedConversationId && conversationRecords.some((conversation) => conversation.id === storedConversationId)) {
      setActiveConversationId(storedConversationId);
      return;
    }

    if (activeConversation?.id && activeConversationId !== activeConversation.id) {
      setActiveConversationId(activeConversation.id);
      window.localStorage.setItem(storageKey, activeConversation.id);
    }
  }, [activeConversation?.id, activeConversationId, conversationRecords, id]);

  useEffect(() => {
    if (!id) return;
    const storageKey = `ao-active-conversation:${id}`;
    if (activeConversationId) {
      window.localStorage.setItem(storageKey, activeConversationId);
    }
  }, [activeConversationId, id]);

  useEffect(() => {
    if (!id) return;
    const storageKey = `ao-project-controls-open:${id}`;
    const stored = window.localStorage.getItem(storageKey);
    setControlsOpen(stored === "true");
  }, [id]);

  const ensureConversationSelected = async () => {
    if (!id) return null;

    const created = await trpcMutation("conversation.create", {
      projectId: id,
      title: `Thread ${conversationRecords.length + 1}`,
      type: "user-agents",
    });

    const nextConversationId = (created as any).id as string;
    setActiveConversationId(nextConversationId);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["conversations", id] }),
      queryClient.invalidateQueries({ queryKey: ["project", id] }),
    ]);
    return nextConversationId;
  };

  const allRuns = runs as any[];
  const directConversationRuns = useMemo(() => {
    if (!resolvedConversationId) {
      return allRuns;
    }

    return allRuns.filter(
      (run: any) => run.conversationId === resolvedConversationId,
    );
  }, [allRuns, resolvedConversationId]);
  const legacyRuns = useMemo(
    () => allRuns.filter((run: any) => run.conversationId == null),
    [allRuns],
  );
  const visibleRuns = useMemo(() => {
    if (!resolvedConversationId) {
      return allRuns;
    }

    if (directConversationRuns.length > 0) {
      const seenRunIds = new Set(directConversationRuns.map((run: any) => run.id));
      return [
        ...directConversationRuns,
        ...legacyRuns.filter((run: any) => !seenRunIds.has(run.id)),
      ];
    }

    if (legacyRuns.length > 0) {
      return legacyRuns;
    }

    return allRuns;
  }, [allRuns, directConversationRuns, legacyRuns, resolvedConversationId]);
  const isShowingFallbackRun =
    Boolean(resolvedConversationId) &&
    directConversationRuns.length === 0 &&
    visibleRuns.length > 0;

  useEffect(() => {
    if (!visibleRuns.length) {
      setSelectedRunId(null);
      return;
    }

    if (!selectedRunId || !visibleRuns.some((run) => run.id === selectedRunId)) {
      setSelectedRunId(visibleRuns[0].id);
    }
  }, [selectedRunId, visibleRuns]);

  const selectedRun = selectedRunId
    ? visibleRuns.find((r: any) => r.id === selectedRunId)
    : visibleRuns[0];

  const runId = selectedRun?.id;
  const isRunning = selectedRun?.status === 'running';

  const prevIsRunning = useRef(false);

  useEffect(() => {
    if (prevIsRunning.current && !isRunning && selectedRun) {
      const fileCount = fileChanges?.length ?? 0;
      const status = (selectedRun as any)?.status;
      if (status === 'completed') {
        toast({
          title: "Run Complete",
          description: `${fileCount} file${fileCount !== 1 ? 's' : ''} changed.`,
        });
      } else if (status === 'failed' || status === 'needs-attention') {
        toast({
          title: "Run Finished",
          description: status === 'failed' ? "Run encountered errors." : "Some tasks need attention.",
          variant: "destructive",
        });
      }
    }
    prevIsRunning.current = isRunning;
  }, [isRunning, selectedRun]);

  // Keep polling for a few seconds after run finishes so late-arriving
  // diffs, events, and test results are captured by the frontend.
  const [recentlyFinishedUntil, setRecentlyFinishedUntil] = useState<number>(0);
  const isRecentlyFinished = Date.now() < recentlyFinishedUntil;
  const shouldPoll = isRunning || isRecentlyFinished;

  useEffect(() => {
    if (isRunning) {
      // When run transitions from running → done, keep polling for 8 more seconds
      return () => setRecentlyFinishedUntil(Date.now() + 8_000);
    }
  }, [isRunning]);

  // Force a re-render while the grace window is open so shouldPoll stays true
  useEffect(() => {
    if (!isRecentlyFinished) return;
    const timer = setTimeout(() => setRecentlyFinishedUntil(0), recentlyFinishedUntil - Date.now());
    return () => clearTimeout(timer);
  }, [isRecentlyFinished, recentlyFinishedUntil]);

  const { data: runEvents = [] } = useQuery({
    queryKey: ['runEvents', runId],
    queryFn: () => trpcQuery('run.listEvents', { runId }),
    enabled: !!runId,
    refetchInterval: shouldPoll ? 2000 : false,
  });
  const { data: fileChanges = [] } = useQuery({
    queryKey: ['fileChanges', runId],
    queryFn: () => trpcQuery('run.listFileChanges', { runId }),
    enabled: !!runId,
    refetchInterval: shouldPoll ? 2000 : false,
  });
  const { data: runTests = [] } = useQuery({
    queryKey: ['runTests', runId],
    queryFn: () => trpcQuery('run.listTests', { runId }),
    enabled: !!runId,
    refetchInterval: shouldPoll ? 2000 : false,
  });
  const { data: runTasks = [] } = useQuery({
    queryKey: ['runTasks', runId],
    queryFn: () => trpcQuery('run.listTasks', { runId }),
    enabled: !!runId,
    refetchInterval: shouldPoll ? 2000 : false,
  });

  const { data: selectedConversation = null } = useQuery({
    queryKey: ["conversation", resolvedConversationId],
    queryFn: () => trpcQuery("conversation.getById", { id: resolvedConversationId }),
    enabled: !!resolvedConversationId,
    refetchInterval: shouldPoll ? 2000 : false,
  });

  const { data: projectArtifacts = [] } = useQuery({
    queryKey: ["artifacts", id],
    queryFn: () => trpcQuery("artifact.listByProject", { projectId: id }),
    enabled: !!id,
    refetchInterval: shouldPoll ? 2000 : false,
  });

  // Build agent ID → name lookup from project data
  const agentNameMap: Record<string, string> = {};
  for (const a of ((project as any)?.agents ?? []) as any[]) {
    agentNameMap[a.id] = a.name;
  }

  const conversationMessages: ChatMessage[] = ((selectedConversation as any)?.messages ?? []).map((message: any) => ({
    id: message.id,
    role:
      message.senderType === "system" || message.role === "system"
        ? "system"
        : message.senderType === "user" || message.role === "user"
          ? "user"
          : "agent",
    agentName:
      message.senderType === "system"
        ? "System"
        : message.senderAgent?.name ?? (message.senderAgentId ? agentNameMap[message.senderAgentId] : undefined),
    content: message.content ?? message.title ?? "",
    timestamp: new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
  }));

  const diffs: DiffFile[] = (fileChanges as any[]).map(fc => ({
    id: fc.id,
    filename: fc.filePath,
    agent: fc.agent?.name ?? agentNameMap[fc.agentId] ?? 'Agent',
    status: (fc.status === 'approved'
      ? 'approved'
      : fc.status === 'promoted'
        ? 'promoted'
        : fc.status === 'rejected'
          ? 'rejected'
          : 'pending') as 'pending' | 'approved' | 'promoted' | 'rejected',
    additions: (fc.diffText ?? '').split('\n').filter((l: string) => l.startsWith('+')).length,
    deletions: (fc.diffText ?? '').split('\n').filter((l: string) => l.startsWith('-')).length,
    hunks: fc.diffText ? parseDiffHunks(fc.diffText) : [],
  }));

  const tests: TestResult[] = (runTests as any[]).map(t => {
    const durationMs = t.completedAt && t.createdAt
      ? new Date(t.completedAt).getTime() - new Date(t.createdAt).getTime()
      : null;
    return {
      id: t.id,
      command: t.command,
      agent: t.agent?.name ?? agentNameMap[t.agentId] ?? 'Agent',
      status: (t.exitCode === 0 ? 'passed' : t.status === 'running' ? 'running' : 'failed') as 'passed' | 'failed' | 'running',
      timestamp: new Date(t.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      output: t.output ?? '',
      duration: durationMs ? `${durationMs}ms` : undefined,
    };
  });

  // Map dotted backend event types to simplified frontend timeline types
  const timelineTypeMap: Record<string, string> = {
    'run.started': 'status', 'run.completed': 'status', 'run.error': 'status',
    'run.no-changes': 'status',
    'task.assigned': 'task', 'task.reassigned': 'task',
    'file.changed': 'diff', 'diff.updated': 'diff',
    'promotion.applied': 'diff', 'coordinator.approved': 'diff', 'coordinator.rejected': 'diff',
    'review.ready': 'diff',
    'test.started': 'test', 'test.finished': 'test',
    'coordinator.plan': 'message', 'coordinator.review.requested': 'status',
    'agent.spawned': 'status',
    'tool.called': 'task',
  };
  const timeline: TimelineEvent[] = (runEvents as any[]).map(e => ({
    id: e.id,
    type: timelineTypeMap[e.type] ?? 'message',
    title: e.title ?? e.type,
    agent: e.agentId ? agentNameMap[e.agentId] : undefined,
    timestamp: new Date(e.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    detail: e.content ?? undefined,
  }));

  const liveAgentStates: AgentVisualState[] = (((project as any)?.agents ?? []) as any[]).map((agent: any) => {
    const agentTask = ((runTasks as any[]) ?? []).find((task: any) => task.agent?.id === agent.id);
    const agentHasError = ((runEvents as any[]) ?? []).some((event: any) =>
      event.agentId === agent.id && /error|fail|api\./i.test(event.type ?? ""),
    );
    const agentHasFailingTest = ((runTests as any[]) ?? []).some((test: any) =>
      test.agentId === agent.id && test.status !== "passed",
    );

    return {
      id: agent.id,
      name: agent.name,
      role: agent.role,
      status: normalizeAgentVisualStatus(
        agent.status,
        agentTask?.status,
        agentHasError,
        agentHasFailingTest,
      ),
    };
  });

  useEffect(() => {
    const nextProject = project as any;
    if (!nextProject) return;

    setTeamLeadAgentId(nextProject.teamLeadAgentId ?? "");
    setSharedMemory(nextProject.sharedMemory ?? "");
    setHeartbeatEnabled(nextProject.heartbeatEnabled ?? true);
  }, [
    (project as any)?.id,
    (project as any)?.teamLeadAgentId,
    (project as any)?.sharedMemory,
    (project as any)?.heartbeatEnabled,
    (project as any)?.updatedAt,
  ]);

  const saveProjectSettings = async () => {
    if (!id) return;
    setSavingProjectSettings(true);

    try {
      await trpcMutation('project.update', {
        id,
        teamLeadAgentId: teamLeadAgentId || null,
        sharedMemory,
        heartbeatEnabled,
        heartbeatIntervalMinutes: 30,
      });

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['project', id] }),
        queryClient.invalidateQueries({ queryKey: ['projects'] }),
      ]);

      toast({
        title: 'Project settings saved',
        description: 'Team lead, shared memory, and heartbeat settings are updated.',
      });
    } catch (e: any) {
      toast({
        title: 'Failed to save project settings',
        description: e.message,
        variant: 'destructive',
      });
    } finally {
      setSavingProjectSettings(false);
    }
  };

  const triggerHeartbeat = async () => {
    if (!id) return;
    setTriggeringHeartbeat(true);

    try {
      await trpcMutation('project.triggerHeartbeat', { projectId: id });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['project', id] }),
        queryClient.invalidateQueries({ queryKey: ['projects'] }),
        queryClient.invalidateQueries({ queryKey: ['runs', id] }),
      ]);

      toast({
        title: 'Heartbeat started',
        description: 'The team lead is reviewing recent project state and triggering the next tasks.',
      });
    } catch (e: any) {
      toast({
        title: 'Failed to start heartbeat',
        description: e.message,
        variant: 'destructive',
      });
    } finally {
      setTriggeringHeartbeat(false);
    }
  };

  return (
    <div className="flex flex-col h-screen">
      <TopBar
        title={(project as any)?.name ?? id ?? 'Project'}
        subtitle={(project as any)?.folderPath ?? undefined}
        actions={<AnimatedTooltipMotion />}
      />
      <div className="flex-1 flex flex-col overflow-hidden">
        <Accordion
          type="single"
          collapsible
          value={controlsOpen ? "controls" : ""}
          onValueChange={(value) => {
            const nextOpen = value === "controls";
            setControlsOpen(nextOpen);
            if (id) {
              window.localStorage.setItem(`ao-project-controls-open:${id}`, String(nextOpen));
            }
          }}
          className="border-b border-border bg-card/30 px-3 sm:px-6"
        >
          <AccordionItem value="controls" className="border-none">
            <AccordionTrigger className="py-4 hover:no-underline">
              <div className="flex items-center gap-3 text-left">
                <div>
                  <p className="text-sm font-medium text-foreground">Project Controls</p>
                  <p className="text-[11px] text-muted-foreground">
                    Team lead, shared memory, and heartbeat settings.
                  </p>
                </div>
                <Badge variant="secondary" className="ml-2">
                  Collapsed by default
                </Badge>
              </div>
            </AccordionTrigger>
            <AccordionContent className="pb-4">
              <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
                <div className="space-y-3">
                  <div className="space-y-1">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      Team Lead
                    </p>
                    <select
                      className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground"
                      value={teamLeadAgentId}
                      onChange={(e) => setTeamLeadAgentId(e.target.value)}
                    >
                      <option value="">No lead assigned</option>
                      {((project as any)?.agents ?? []).map((agent: any) => (
                        <option key={agent.id} value={agent.id}>
                          {agent.name} · {agent.role}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      The lead runs the heartbeat, reviews compacted chat, and coordinates tagged agents.
                    </p>
                  </div>

                  <div className="rounded-lg border border-border bg-background/60 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-foreground">30-minute heartbeat</p>
                        <p className="text-[11px] leading-relaxed text-muted-foreground">
                          Every 30 minutes the lead reviews shared memory, recent chat, open tasks, and recent runs.
                        </p>
                      </div>
                      <Switch
                        checked={heartbeatEnabled}
                        onCheckedChange={setHeartbeatEnabled}
                      />
                    </div>
                    <p className="mt-2 text-[11px] text-muted-foreground">
                      Last heartbeat: {(project as any)?.lastHeartbeatAt
                        ? new Date((project as any).lastHeartbeatAt).toLocaleString()
                        : "Never"}
                    </p>
                  </div>

                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={saveProjectSettings}
                      disabled={savingProjectSettings}
                      className="gap-2"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {savingProjectSettings ? "Saving…" : "Save"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={triggerHeartbeat}
                      disabled={triggeringHeartbeat || !teamLeadAgentId}
                      className="gap-2"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${triggeringHeartbeat ? "animate-spin" : ""}`} />
                      {triggeringHeartbeat ? "Starting…" : "Run Heartbeat"}
                    </Button>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        Shared Memory
                      </p>
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        This live project memory is injected into every agent prompt so the whole team stays aligned.
                      </p>
                    </div>
                  </div>
                  <Textarea
                    value={sharedMemory}
                    onChange={(e) => setSharedMemory(e.target.value)}
                    rows={6}
                    placeholder="Capture stable facts, architecture decisions, active priorities, and handoff notes for the whole project."
                    className="min-h-[148px]"
                  />
                </div>
              </div>

              {/* Danger Zone */}
              <div className="mt-6 pt-4 border-t border-red-500/20">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-red-400 mb-3">Danger Zone</h4>
                <div className="flex items-center justify-between rounded-lg border border-red-500/20 bg-red-500/5 px-4 py-3">
                  <div>
                    <p className="text-sm font-medium text-foreground">Delete this project</p>
                    <p className="text-xs text-muted-foreground">This action cannot be undone. All data will be permanently removed.</p>
                  </div>
                  <button
                    onClick={() => setShowDeleteConfirm(true)}
                    className="px-3 py-1.5 text-xs font-medium rounded-md border border-red-500/30 bg-red-500/10 text-red-400 hover:bg-red-500/20 transition-colors"
                  >
                    Delete Project
                  </button>
                </div>
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="flex flex-col flex-1 overflow-hidden">
          <div className="border-b border-border px-2 sm:px-6 overflow-x-auto scrollbar-thin">
            <TabsList className="bg-transparent h-10 p-0 gap-0 w-max sm:w-auto">
              {[
                { value: "chat", label: "Chat", icon: MessageSquare },
                { value: "team", label: "Team", icon: Users },
                { value: "diff", label: "Diff", icon: GitCompare },
                { value: "files", label: "Files", icon: FolderTree },
                { value: "tests", label: "Tests", icon: FlaskConical },
                { value: "timeline", label: "Timeline", icon: Clock },
                { value: "logs", label: "Logs", icon: ScrollText },
                { value: "preview", label: "Preview", icon: Play },
                { value: "live", label: "Live", icon: Monitor },
              ].map((tab) => (
                <TabsTrigger
                  key={tab.value}
                  value={tab.value}
                  className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none px-2 sm:px-4 gap-1 sm:gap-1.5 text-muted-foreground data-[state=active]:text-foreground whitespace-nowrap text-xs sm:text-sm"
                >
                  <tab.icon className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{tab.label}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          {/* Run Progress Bar */}
          {isRunning && runTasks && runTasks.length > 0 && (() => {
            const total = runTasks.length;
            const completed = runTasks.filter((t: any) =>
              t.status === 'completed' || t.status === 'done' || t.status === 'no-changes'
            ).length;
            const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
            return (
              <div className="px-6 py-2 border-b border-border bg-card/20">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs text-muted-foreground">{completed}/{total} tasks complete</span>
                  <span className="text-xs font-medium text-foreground">{pct}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-border overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all duration-700 ease-out"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })()}
          {activeTab !== "chat" && isShowingFallbackRun && selectedRun ? (
            <div className="border-b border-border bg-card/20 px-6 py-2 flex items-center justify-between text-xs text-muted-foreground">
              <span>
                This thread has no run data yet. Showing the latest available project run:
                {" "}
                <span className="font-medium text-foreground">
                  {selectedRun.title ?? selectedRun.id}
                </span>
              </span>
              {selectedRun && (
                <div className="flex items-center gap-1.5">
                  <div className={`w-2 h-2 rounded-full ${
                    (selectedRun as any)?.status === 'running' ? 'bg-sky-500 animate-pulse' :
                    (selectedRun as any)?.status === 'completed' ? 'bg-emerald-500' :
                    (selectedRun as any)?.status === 'failed' ? 'bg-red-500' :
                    (selectedRun as any)?.status === 'needs-attention' ? 'bg-amber-500' :
                    'bg-zinc-500'
                  }`} />
                  <span className="text-xs text-muted-foreground capitalize">
                    {(selectedRun as any)?.status ?? 'pending'}
                  </span>
                </div>
              )}
            </div>
          ) : selectedRun && activeTab !== "chat" ? (
            <div className="border-b border-border bg-card/20 px-6 py-2 flex items-center justify-end">
              <div className="flex items-center gap-1.5">
                <div className={`w-2 h-2 rounded-full ${
                  (selectedRun as any)?.status === 'running' ? 'bg-sky-500 animate-pulse' :
                  (selectedRun as any)?.status === 'completed' ? 'bg-emerald-500' :
                  (selectedRun as any)?.status === 'failed' ? 'bg-red-500' :
                  (selectedRun as any)?.status === 'needs-attention' ? 'bg-amber-500' :
                  'bg-zinc-500'
                }`} />
                <span className="text-xs text-muted-foreground capitalize">
                  {(selectedRun as any)?.status ?? 'pending'}
                </span>
              </div>
            </div>
          ) : null}
          <TabsContent value="chat" className="flex-1 overflow-hidden m-0">
            <div className="flex h-full flex-col overflow-hidden">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 border-b border-border bg-card/30 px-3 sm:px-6 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">Chat Threads</p>
                  <p className="text-xs text-muted-foreground hidden sm:block">
                    Keep one persistent thread per project and create more only when needed.
                  </p>
                  {(project as any)?.description && (
                    <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">
                      {(project as any).description}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <select
                    className="min-w-0 sm:min-w-[240px] w-full sm:w-auto rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground"
                    value={activeConversationId ?? ""}
                    onChange={(event) => {
                      const nextConversationId = event.target.value || null;
                      setActiveConversationId(nextConversationId);
                      if (id && nextConversationId) {
                        window.localStorage.setItem(`ao-active-conversation:${id}`, nextConversationId);
                      }
                    }}
                  >
                    {conversationRecords.map((conversation) => (
                      <option key={conversation.id} value={conversation.id}>
                        {conversation.title ?? "Main"}
                        {typeof conversation._count?.messages === "number" ? ` · ${conversation._count.messages}` : ""}
                        {conversation.summary ? " · compacted" : ""}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="gap-2"
                    onClick={() => {
                      void (async () => {
                        setCreatingConversation(true);
                        try {
                          const nextConversationId = await ensureConversationSelected();
                          if (nextConversationId) {
                            setActiveConversationId(nextConversationId);
                          }
                        } finally {
                          setCreatingConversation(false);
                        }
                      })();
                    }}
                    disabled={creatingConversation || !id}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {creatingConversation ? "Creating..." : "New Thread"}
                  </Button>
                </div>
              </div>

              <div className="flex items-center gap-2 border-b border-border bg-card/20 px-6 py-2">
                <MessageSquareText className="h-4 w-4 text-muted-foreground" />
                <span className="text-xs text-muted-foreground">
                  {activeConversation?.title ?? "Main"}
                </span>
                {activeConversation?.summary ? (
                  <Badge variant="secondary" className="ml-auto">
                    Compacted
                  </Badge>
                ) : null}
              </div>

              <ComposerPanel
                key={resolvedConversationId ?? "none"}
                projectId={id ?? ""}
                conversationId={resolvedConversationId}
                messages={conversationMessages}
                agents={((project as any)?.agents ?? []).map((a: any) => ({ id: a.id, name: a.name, role: a.role }))}
                tasks={runTasks as any[]}
                isRunning={isRunning}
                onRunStarted={setSelectedRunId}
              />
            </div>
          </TabsContent>
          <TabsContent value="diff" className="flex-1 overflow-hidden m-0">
            <DiffView diffs={diffs} runId={runId} />
          </TabsContent>
          <TabsContent value="team" className="flex-1 overflow-hidden m-0">
            <TeamActivityBoard
              agents={((project as any)?.agents ?? []).map((agent: any) => ({
                id: agent.id,
                name: agent.name,
                role: agent.role,
                color: agent.color,
                provider: agent.provider,
                model: agent.model,
                status: agent.status,
              }))}
              tasks={runTasks as any[]}
              events={runEvents as any[]}
              fileChanges={fileChanges as any[]}
              tests={runTests as any[]}
              artifacts={projectArtifacts as any[]}
              runTitle={selectedRun?.title ?? null}
              projectId={id}
              runId={runId}
            />
          </TabsContent>
          <TabsContent value="files" className="flex-1 overflow-hidden m-0">
            <FileExplorer
              projectId={id}
              workspaceStatus={(project as any)?.workspaceStatus ?? null}
              fileChanges={fileChanges as any[]}
              artifacts={projectArtifacts as any[]}
            />
          </TabsContent>
          <TabsContent value="tests" className="flex-1 overflow-hidden m-0">
            <TestsView tests={tests} />
          </TabsContent>
          <TabsContent value="timeline" className="flex-1 overflow-hidden m-0">
            <RunTimeline events={timeline} tasks={runTasks as any[]} />
          </TabsContent>
          <TabsContent value="logs" className="flex-1 overflow-hidden m-0">
            <InteractiveLogsTable events={runEvents as any[]} />
          </TabsContent>
          <TabsContent value="preview" className="flex-1 overflow-hidden m-0">
            <PreviewPanel projectId={id!} />
          </TabsContent>
          <TabsContent value="live" className="flex-1 overflow-hidden m-0">
            <div className="h-full flex flex-col">
              <div className="flex items-center justify-between gap-2 px-6 py-3 border-b border-border bg-card/30">
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  <span className="text-sm font-medium text-foreground">Live Agent Office</span>
                  <span className="text-xs text-muted-foreground ml-1">
                    {((project as any)?.agents ?? []).length} agents
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Toggle sidebar preview with the eye icon in the sidebar
                </p>
              </div>
              <PixelAgentOffice
                agents={liveAgentStates}
                className="flex-1 min-h-0"
                zoom={5}
                onAgentClick={(agentId) => {
                  toast({ title: `Agent: ${((project as any)?.agents ?? []).find((a: any) => a.id === agentId)?.name ?? agentId}` });
                }}
              />
            </div>
          </TabsContent>
        </Tabs>
      </div>

      {showDeleteConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <div className="fixed inset-0 bg-black/60" onClick={() => setShowDeleteConfirm(false)} />
          <div className="relative z-10 w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-2xl">
            <h3 className="text-lg font-semibold text-foreground mb-2">Delete Project</h3>
            <p className="text-sm text-muted-foreground mb-4">
              Are you sure you want to delete <span className="font-medium text-foreground">{(project as any)?.name}</span>? This will permanently remove all agents, conversations, runs, and files.
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setShowDeleteConfirm(false)}
                className="px-4 py-2 text-sm rounded-md border border-border bg-card text-foreground hover:bg-accent transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  try {
                    await trpcMutation('project.delete', { id });
                    window.location.href = '/';
                  } catch (err) {
                    toast({ title: 'Failed to delete project', variant: 'destructive' });
                  }
                }}
                className="px-4 py-2 text-sm font-medium rounded-md bg-red-600 text-white hover:bg-red-700 transition-colors"
              >
                Delete Forever
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
