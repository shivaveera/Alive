import { useState, useRef, useEffect, useMemo } from "react";
import { Bot, User, AtSign, GitBranch, MessageSquareText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  PromptInputBox,
  type ComposerAgent,
  type PromptInputSendPayload,
} from "@/components/ui/ai-prompt-box";
import { LoadingBreadcrumb } from "@/components/ui/animated-loading-svg-text-shimmer";
import { cn } from "@/lib/utils";
import type { ChatMessage } from "@/lib/mock-data";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { trpcMutation } from "@/lib/api";

interface Agent extends ComposerAgent {}

interface RunTaskRecord {
  id: string;
  title: string;
  description?: string | null;
  status: string;
  agent?: {
    id: string;
    name: string;
    role: string;
    color?: string | null;
  } | null;
}

interface ComposerPanelProps {
  projectId: string;
  conversationId: string | null;
  messages: ChatMessage[];
  agents?: Agent[];
  tasks?: RunTaskRecord[];
  isRunning?: boolean;
  onRunStarted?: (runId: string) => void;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractMentionedAgentIds(input: string, agents: Agent[]) {
  const sortedAgents = [...agents].sort((a, b) => b.name.length - a.name.length);
  const matches = new Set<string>();

  for (const agent of sortedAgents) {
    const pattern = new RegExp(`(^|\\s)@${escapeRegExp(agent.name)}(?=\\s|$)`, "i");
    if (pattern.test(input)) {
      matches.add(agent.id);
    }
  }

  return [...matches];
}

function normalizeStatus(status: string) {
  if (status === "running" || status === "in-progress") return "in-progress";
  if (status === "completed" || status === "done") return "completed";
  if (status === "failed") return "failed";
  return "pending";
}

function looksLikeImplementationRequest(input: string) {
  const normalized = input.trim().toLowerCase();
  if (!normalized) return false;

  return [
    /\b(build|implement|create|start building|start working|go ahead|ship|make)\b/,
    /\b(create files?|write files?|generate files?|trigger agents?)\b/,
    /\b(upload|parse|excel|sheet|cards?|ui|frontend|backend)\b/,
  ].some((pattern) => pattern.test(normalized));
}

export function ComposerPanel({
  projectId,
  conversationId,
  messages,
  agents = [],
  tasks = [],
  isRunning = false,
  onRunStarted,
}: ComposerPanelProps) {
  const [input, setInput] = useState("");
  const [selectedAgentIds, setSelectedAgentIds] = useState<string[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionStart, setMentionStart] = useState<number>(0);
  const bottomRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);

  const filteredAgents = mentionQuery !== null
    ? agents.filter(a =>
        a.name.toLowerCase().includes(mentionQuery.toLowerCase()) ||
        a.role.toLowerCase().includes(mentionQuery.toLowerCase())
      )
    : [];

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setInput(val);

    // Detect @mention
    const cursor = e.target.selectionStart ?? val.length;
    const textBeforeCursor = val.slice(0, cursor);
    const atIdx = textBeforeCursor.lastIndexOf("@");
    if (atIdx !== -1) {
      const query = textBeforeCursor.slice(atIdx + 1);
      // Only show if no space after @
      if (!query.includes(" ")) {
        setMentionQuery(query);
        setMentionStart(atIdx);
        return;
      }
    }
    setMentionQuery(null);
  };

  const insertMention = (agent: Agent) => {
    const before = input.slice(0, mentionStart);
    const after = input.slice(mentionStart + 1 + (mentionQuery?.length ?? 0));
    const newVal = `${before}@${agent.name} ${after}`;
    setInput(newVal);
    setMentionQuery(null);
  };

  const activeThinkers = useMemo(() => {
    const byAgent = new Map<string, { name: string; role: string; text: string; status: string }>();

    for (const task of tasks) {
      const agent = task.agent;
      if (!agent) continue;

      const status = normalizeStatus(task.status);
      if (status !== "in-progress" && status !== "pending") continue;
      if (byAgent.has(agent.id)) continue;

      byAgent.set(agent.id, {
        name: agent.name,
        role: agent.role,
        text: task.title || task.description || "Thinking",
        status,
      });
    }

    return [...byAgent.values()];
  }, [tasks]);

  const handleSubmit = async (payload: PromptInputSendPayload) => {
    if (isSubmitting || !projectId || !conversationId) return;

    const trimmedMessage = payload.message.trim();
    if (!trimmedMessage && payload.files.length === 0) return;

    setIsSubmitting(true);
    let shouldStartRun = false;

    try {
      const mentionedAgentIds = extractMentionedAgentIds(trimmedMessage, agents);
      const selectedIds = new Set([
        ...payload.agentIds,
        ...selectedAgentIds,
        ...mentionedAgentIds,
      ]);

      const modeLabels = [
        payload.modes.search ? "Search" : null,
        payload.modes.think ? "Think" : null,
        payload.modes.canvas ? "Canvas" : null,
      ].filter(Boolean);

      const fileLabel =
        payload.files.length > 0
          ? `\n\nAttached local file references: ${payload.files.map((file) => file.name).join(", ")}`
          : "";

      const formattedPrompt = `${modeLabels.length > 0 ? `[${modeLabels.join(" + ")}] ` : ""}${
        trimmedMessage || "Please review the attached local files."
      }${fileLabel}`;

      // Single-agent @mention bypass: when exactly one agent is @mentioned
      // (and no explicit dropdown selection or multi-mode), route to direct chat
      // instead of the full run delegation loop. This lets users send directly
      // to a specific agent without the Team Lead re-interpreting the request.
      const isSingleAgentMention =
        mentionedAgentIds.length === 1 &&
        payload.agentIds.length === 0 &&
        selectedAgentIds.length === 0 &&
        !payload.modes.canvas &&
        !payload.modes.think;

      // Use run.start (full orchestration with delegation + file creation) when:
      //   - Canvas mode is on, OR
      //   - Multiple agents are targeted/mentioned, OR
      //   - Any agent is explicitly selected via the dropdown
      // Use conversation.sendMessage (simple chat) for casual Q&A or single @mention
      shouldStartRun =
        !isSingleAgentMention && (
          payload.modes.canvas ||
          payload.modes.think ||
          selectedIds.size > 1 ||
          payload.agentIds.length > 0 ||
          looksLikeImplementationRequest(trimmedMessage)
        );

      if (shouldStartRun) {
        const run = await trpcMutation("run.start", {
          projectId,
          conversationId,
          prompt: formattedPrompt,
          initialAgentIds: [...selectedIds],
        });
        const nextRunId = (run as any)?.id;
        if (typeof nextRunId === "string") {
          onRunStarted?.(nextRunId);
        }
      } else {
        await trpcMutation("conversation.sendMessage", {
          conversationId,
          content: formattedPrompt,
          targetAgentIds: [...selectedIds],
        });
      }

      setInput("");
      setSelectedAgentIds([]);
      setMentionQuery(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["conversation", conversationId] }),
        queryClient.invalidateQueries({ queryKey: ["conversations", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["runs", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["artifacts", projectId] }),
      ]);
      toast({
        title: shouldStartRun ? "Run started" : "Message sent",
        description: shouldStartRun
          ? "Agents are working on your request and can create files for this run."
          : "Your message was sent to the selected agents.",
      });
    } catch (e: any) {
      toast({
        title: shouldStartRun ? "Failed to start run" : "Failed to send message",
        description: e.message,
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  return (
    <div className="flex flex-col h-full">
      {/* Messages */}
      <div className="flex-1 overflow-y-auto scrollbar-thin px-6 py-6 space-y-5">
        {(isRunning || activeThinkers.length > 0) && (
          <div className="rounded-2xl border border-border bg-card/60 p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-foreground">Agent Thinking</p>
                <p className="text-xs text-muted-foreground">
                  Live task focus for the lead and active specialists.
                </p>
              </div>
              {selectedAgentIds.length > 0 && (
                <Badge variant="secondary">
                  {selectedAgentIds.length} targeted
                </Badge>
              )}
            </div>
            {activeThinkers.length > 0 ? (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {activeThinkers.map((agent) => (
                  <div
                    key={agent.id ?? agent.name}
                    className="rounded-xl border border-border bg-background/80 px-3 py-3"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium text-foreground">{agent.name}</p>
                        <p className="text-[11px] text-muted-foreground">{agent.role}</p>
                      </div>
                      <Badge variant="outline" className="capitalize">
                        {agent.status}
                      </Badge>
                    </div>
                    <LoadingBreadcrumb text={agent.text} />
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-sm text-muted-foreground">
                The lead is reviewing the run and assigning work.
              </div>
            )}
          </div>
        )}

        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground pt-20">
            <Bot className="w-10 h-10 opacity-20" />
            <p className="text-sm">Send a message to start a conversation.</p>
            {agents.length > 0 && (
              <p className="text-xs opacity-60">
                Tip: type <span className="font-mono bg-muted px-1 rounded">@</span> to mention a specific agent
              </p>
            )}
          </div>
        )}
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={cn(
              "flex gap-3 max-w-full sm:max-w-2xl",
              msg.role === "user" ? "ml-auto flex-row-reverse" : msg.role === "system" ? "mx-auto max-w-xl" : ""
            )}
          >
            <div
              className={cn(
                "w-7 h-7 rounded-full flex items-center justify-center shrink-0 mt-0.5",
                msg.role === "user"
                  ? "bg-primary"
                  : msg.role === "system"
                    ? "bg-muted border border-dashed border-border"
                    : "bg-muted"
              )}
            >
              {msg.role === "user" ? (
                <User className="w-3.5 h-3.5 text-primary-foreground" />
              ) : msg.role === "system" ? (
                <GitBranch className="w-3.5 h-3.5 text-muted-foreground" />
              ) : (
                <Bot className="w-3.5 h-3.5 text-muted-foreground" />
              )}
            </div>
            <div
              className={cn(
                "rounded-lg px-4 py-3 text-sm leading-relaxed",
                msg.role === "user"
                  ? "bg-primary text-primary-foreground"
                  : msg.role === "system"
                    ? "border border-dashed border-border bg-muted/40 text-muted-foreground"
                    : "bg-card border border-border text-foreground"
              )}
            >
              {msg.agentName && msg.role !== "system" && (
                <span className="text-xs font-medium text-muted-foreground block mb-1.5">
                  {msg.agentName}
                </span>
              )}
              {msg.role === "system" && (
                <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  System
                </span>
              )}
              <div className="whitespace-pre-wrap">
                {msg.content.includes("```") ? (
                  msg.content.split(/(```[\s\S]*?```)/g).map((part, i) =>
                    part.startsWith("```") ? (
                      <pre
                        key={i}
                        className="bg-muted rounded-md px-3 py-2 my-2 text-xs font-mono overflow-x-auto"
                      >
                        <code>{part.replace(/```\w*\n?/, "").replace(/```$/, "")}</code>
                      </pre>
                    ) : (
                      <span key={i}>{part}</span>
                    )
                  )
                ) : (
                  msg.content
                )}
              </div>
              <span className="text-[10px] text-muted-foreground mt-2 block opacity-60">
                {msg.timestamp}
              </span>
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className="border-t border-border px-6 py-4">
        <div className="relative mx-auto flex max-w-full sm:max-w-4xl items-end gap-3">
          {/* @mention dropdown */}
          {mentionQuery !== null && filteredAgents.length > 0 && (
            <div className="absolute bottom-full left-0 z-50 mb-2 w-64 overflow-hidden rounded-lg border border-border bg-popover shadow-lg">
              {filteredAgents.map((agent) => (
                <button
                  key={agent.id}
                  type="button"
                  onMouseDown={(e) => { e.preventDefault(); insertMention(agent); }}
                  className="flex items-center gap-2.5 w-full px-3 py-2 text-sm hover:bg-accent transition-colors"
                >
                  <div className="w-5 h-5 rounded-full bg-primary/20 flex items-center justify-center shrink-0">
                    <AtSign className="w-3 h-3 text-primary" />
                  </div>
                  <div className="min-w-0 text-left">
                    <div className="font-medium text-foreground truncate">{agent.name}</div>
                    <div className="text-[10px] text-muted-foreground truncate">{agent.role}</div>
                  </div>
                </button>
              ))}
            </div>
          )}
          <PromptInputBox
            value={input}
            onValueChange={(nextValue) => {
              const syntheticEvent = {
                target: {
                  value: nextValue,
                  selectionStart: nextValue.length,
                },
              } as React.ChangeEvent<HTMLTextAreaElement>;
              handleInputChange(syntheticEvent);
            }}
            agents={agents}
            selectedAgentIds={selectedAgentIds}
            onSelectedAgentIdsChange={setSelectedAgentIds}
            isLoading={isSubmitting}
            placeholder={
              agents.length > 0
                ? "Message the lead, select agents, or use @ to tag someone directly..."
                : "Send a message..."
            }
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setMentionQuery(null);
                return;
              }

              if (event.key === "Enter" && !event.shiftKey && mentionQuery !== null) {
                event.preventDefault();
                const firstAgent = filteredAgents[0];
                if (firstAgent) {
                  insertMention(firstAgent);
                }
              }
            }}
            onSend={handleSubmit}
            className="flex-1"
          />
        </div>
      </div>
    </div>
  );
}
