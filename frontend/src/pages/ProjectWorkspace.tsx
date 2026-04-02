import { useParams } from "react-router-dom";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { TopBar } from "@/components/layout/TopBar";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { trpcQuery } from "@/lib/api";
import type { ChatMessage, DiffFile, TestResult, TimelineEvent } from "@/lib/mock-data";
import { ComposerPanel } from "@/components/workbench/ComposerPanel";
import { DiffView } from "@/components/workbench/DiffView";
import { FileExplorer } from "@/components/workbench/FileExplorer";
import { TestsView } from "@/components/workbench/TestsView";
import { RunTimeline } from "@/components/workbench/RunTimeline";
import { MessageSquare, GitCompare, FolderTree, FlaskConical, Clock } from "lucide-react";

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

export default function ProjectWorkspace() {
  const { id } = useParams<{ id: string }>();
  const [activeTab, setActiveTab] = useState("chat");

  const { data: runs = [] } = useQuery({
    queryKey: ['runs', id],
    queryFn: () => trpcQuery('run.listByProject', { projectId: id }),
    enabled: !!id,
  });
  const latestRun = (runs as any[])[0];
  const runId = latestRun?.id;

  const { data: runEvents = [] } = useQuery({
    queryKey: ['runEvents', runId],
    queryFn: () => trpcQuery('run.listEvents', { runId }),
    enabled: !!runId,
  });
  const { data: fileChanges = [] } = useQuery({
    queryKey: ['fileChanges', runId],
    queryFn: () => trpcQuery('run.listFileChanges', { runId }),
    enabled: !!runId,
  });
  const { data: runTests = [] } = useQuery({
    queryKey: ['runTests', runId],
    queryFn: () => trpcQuery('run.listTests', { runId }),
    enabled: !!runId,
  });

  const chatMessages: ChatMessage[] = (runEvents as any[])
    .filter(e => e.type === 'message')
    .map(e => ({
      id: e.id,
      role: (e.payload?.role === 'user' ? 'user' : 'agent') as 'user' | 'agent',
      agentName: e.payload?.agentName,
      content: e.payload?.content ?? e.payload?.message ?? JSON.stringify(e.payload ?? {}),
      timestamp: new Date(e.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    }));

  const diffs: DiffFile[] = (fileChanges as any[]).map(fc => ({
    id: fc.id,
    filename: fc.filePath,
    agent: fc.agentId ?? 'Agent',
    status: (fc.status === 'approved' ? 'approved' : fc.status === 'promoted' ? 'promoted' : 'pending') as 'pending' | 'approved' | 'promoted',
    additions: (fc.diff ?? '').split('\n').filter((l: string) => l.startsWith('+')).length,
    deletions: (fc.diff ?? '').split('\n').filter((l: string) => l.startsWith('-')).length,
    hunks: fc.diff ? parseDiffHunks(fc.diff) : [],
  }));

  const tests: TestResult[] = (runTests as any[]).map(t => ({
    id: t.id,
    command: t.command,
    agent: t.agentId ?? 'Agent',
    status: (t.exitCode === 0 ? 'passed' : t.status === 'running' ? 'running' : 'failed') as 'passed' | 'failed' | 'running',
    timestamp: new Date(t.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    output: t.output ?? '',
    duration: t.duration ? `${t.duration}ms` : undefined,
  }));

  const timeline: TimelineEvent[] = (runEvents as any[]).map(e => {
    const validTypes = ['task', 'diff', 'test', 'message', 'status'] as const;
    const type = validTypes.includes(e.type) ? e.type : 'message';
    return {
      id: e.id,
      type,
      title: e.payload?.title ?? e.type,
      agent: e.payload?.agentName,
      timestamp: new Date(e.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      detail: e.payload?.detail,
    };
  });

  return (
    <div className="flex flex-col h-screen">
      <TopBar
        title={latestRun?.projectId ?? id ?? 'Project'}
        subtitle={latestRun?.workspace}
      />
      <div className="flex-1 flex flex-col overflow-hidden">
        <Tabs value={activeTab} onValueChange={setActiveTab} className="flex flex-col flex-1 overflow-hidden">
          <div className="border-b border-border px-6">
            <TabsList className="bg-transparent h-10 p-0 gap-0">
              {[
                { value: "chat", label: "Chat", icon: MessageSquare },
                { value: "diff", label: "Diff", icon: GitCompare },
                { value: "files", label: "Files", icon: FolderTree },
                { value: "tests", label: "Tests", icon: FlaskConical },
                { value: "timeline", label: "Timeline", icon: Clock },
              ].map((tab) => (
                <TabsTrigger
                  key={tab.value}
                  value={tab.value}
                  className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none px-4 gap-1.5 text-muted-foreground data-[state=active]:text-foreground"
                >
                  <tab.icon className="w-3.5 h-3.5" />
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <TabsContent value="chat" className="flex-1 overflow-hidden m-0">
            <ComposerPanel messages={chatMessages} />
          </TabsContent>
          <TabsContent value="diff" className="flex-1 overflow-hidden m-0">
            <DiffView diffs={diffs} />
          </TabsContent>
          <TabsContent value="files" className="flex-1 overflow-hidden m-0">
            <FileExplorer />
          </TabsContent>
          <TabsContent value="tests" className="flex-1 overflow-hidden m-0">
            <TestsView tests={tests} />
          </TabsContent>
          <TabsContent value="timeline" className="flex-1 overflow-hidden m-0">
            <RunTimeline events={timeline} />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
