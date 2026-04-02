import { useState, useRef, useEffect } from "react";
import { Send, Bot, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ChatMessage } from "@/lib/mock-data";
import { useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { trpcMutation } from "@/lib/api";

interface ComposerPanelProps {
  messages: ChatMessage[];
}

export function ComposerPanel({ messages }: ComposerPanelProps) {
  const [input, setInput] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async () => {
    if (!input.trim() || isSubmitting || !id) return;
    setIsSubmitting(true);
    try {
      await trpcMutation('run.start', {
        projectId: id,
        prompt: input.trim(),
        initialAgentIds: [],
        apiKeys: {},
      });
      setInput('');
      await queryClient.invalidateQueries({ queryKey: ['runs', id] });
      toast({ title: 'Run started', description: 'Agents are working on your request.' });
    } catch (e: any) {
      toast({ title: 'Failed to start run', description: e.message, variant: 'destructive' });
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
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={cn(
              "flex gap-3 max-w-2xl",
              msg.role === "user" ? "ml-auto flex-row-reverse" : ""
            )}
          >
            <div
              className={cn(
                "w-7 h-7 rounded-full flex items-center justify-center shrink-0 mt-0.5",
                msg.role === "user" ? "bg-primary" : "bg-muted"
              )}
            >
              {msg.role === "user" ? (
                <User className="w-3.5 h-3.5 text-primary-foreground" />
              ) : (
                <Bot className="w-3.5 h-3.5 text-muted-foreground" />
              )}
            </div>
            <div
              className={cn(
                "rounded-lg px-4 py-3 text-sm leading-relaxed",
                msg.role === "user"
                  ? "bg-primary text-primary-foreground"
                  : "bg-card border border-border text-foreground"
              )}
            >
              {msg.agentName && (
                <span className="text-xs font-medium text-muted-foreground block mb-1.5">
                  {msg.agentName}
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
        <div className="flex items-end gap-3 max-w-2xl mx-auto">
          <div className="flex-1 relative">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Send a message..."
              rows={1}
              className="w-full resize-none rounded-lg border border-border bg-muted px-4 py-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
            />
          </div>
          <Button size="icon" className="h-10 w-10 shrink-0" onClick={handleSubmit} disabled={isSubmitting}>
            <Send className="w-4 h-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
