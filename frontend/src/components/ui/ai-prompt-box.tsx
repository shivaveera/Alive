"use client";

import * as React from "react";
import {
  ArrowUp,
  BrainCog,
  FolderCode,
  Globe,
  Mic,
  Paperclip,
  StopCircle,
  Users,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface ComposerAgent {
  id: string;
  name: string;
  role: string;
  color?: string | null;
}

export interface PromptInputSendPayload {
  message: string;
  files: File[];
  agentIds: string[];
  modes: {
    search: boolean;
    think: boolean;
    canvas: boolean;
  };
}

export interface PromptInputBoxProps {
  agents?: ComposerAgent[];
  value?: string;
  onValueChange?: (value: string) => void;
  selectedAgentIds?: string[];
  onSelectedAgentIdsChange?: (agentIds: string[]) => void;
  onSend?: (payload: PromptInputSendPayload) => void | Promise<void>;
  onKeyDown?: React.KeyboardEventHandler<HTMLTextAreaElement>;
  isLoading?: boolean;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}

function isImageFile(file: File) {
  return file.type.startsWith("image/");
}

function useAutoResize(
  ref: React.RefObject<HTMLTextAreaElement>,
  value: string,
  maxHeight = 280,
) {
  React.useEffect(() => {
    const textarea = ref.current;
    if (!textarea) return;

    textarea.style.height = "0px";
    textarea.style.height = `${Math.min(textarea.scrollHeight, maxHeight)}px`;
  }, [maxHeight, ref, value]);
}

function CustomDivider() {
  return (
    <div className="mx-1 h-6 w-px bg-gradient-to-b from-transparent via-border to-transparent" />
  );
}

export const PromptInputBox = React.forwardRef<HTMLDivElement, PromptInputBoxProps>(
  (
    {
      agents = [],
      value,
      onValueChange,
      selectedAgentIds,
      onSelectedAgentIdsChange,
      onSend,
      onKeyDown,
      isLoading = false,
      placeholder = "Message your team lead or tag agents directly...",
      className,
      disabled = false,
    },
    ref,
  ) => {
    const isControlledValue = value !== undefined;
    const isControlledAgents = selectedAgentIds !== undefined;
    const [internalValue, setInternalValue] = React.useState(value ?? "");
    const [internalAgentIds, setInternalAgentIds] = React.useState<string[]>(selectedAgentIds ?? []);
    const [files, setFiles] = React.useState<File[]>([]);
    const [filePreviews, setFilePreviews] = React.useState<Record<string, string>>({});
    const [selectedImage, setSelectedImage] = React.useState<string | null>(null);
    const [showSearch, setShowSearch] = React.useState(false);
    const [showThink, setShowThink] = React.useState(false);
    const [showCanvas, setShowCanvas] = React.useState(false);
    const [isRecording, setIsRecording] = React.useState(false);
    const [recordingSeconds, setRecordingSeconds] = React.useState(0);
    const textareaRef = React.useRef<HTMLTextAreaElement>(null);
    const uploadRef = React.useRef<HTMLInputElement>(null);

    const resolvedValue = isControlledValue ? value ?? "" : internalValue;
    const resolvedAgentIds = isControlledAgents ? selectedAgentIds ?? [] : internalAgentIds;
    const disabledState = disabled || isLoading;

    useAutoResize(textareaRef, resolvedValue);

    React.useEffect(() => {
      if (value !== undefined) {
        setInternalValue(value);
      }
    }, [value]);

    React.useEffect(() => {
      if (selectedAgentIds !== undefined) {
        setInternalAgentIds(selectedAgentIds);
      }
    }, [selectedAgentIds]);

    React.useEffect(() => {
      if (!isRecording) {
        setRecordingSeconds(0);
        return;
      }

      const timer = window.setInterval(() => {
        setRecordingSeconds((current) => current + 1);
      }, 1000);

      return () => window.clearInterval(timer);
    }, [isRecording]);

    React.useEffect(() => {
      const handlePaste = (event: ClipboardEvent) => {
        const items = event.clipboardData?.items;
        if (!items) return;

        for (const item of Array.from(items)) {
          if (!item.type.includes("image")) continue;
          const file = item.getAsFile();
          if (!file) continue;
          event.preventDefault();
          handleFiles([file]);
          break;
        }
      };

      document.addEventListener("paste", handlePaste);
      return () => document.removeEventListener("paste", handlePaste);
    }, []);

    const setTextValue = (nextValue: string) => {
      if (!isControlledValue) {
        setInternalValue(nextValue);
      }
      onValueChange?.(nextValue);
    };

    const setAgentsValue = (nextIds: string[]) => {
      if (!isControlledAgents) {
        setInternalAgentIds(nextIds);
      }
      onSelectedAgentIdsChange?.(nextIds);
    };

    const selectedAgentLabels = React.useMemo(() => {
      const selectedAgents = agents.filter((agent) => resolvedAgentIds.includes(agent.id));
      if (selectedAgents.length === 0) return "All agents";
      if (selectedAgents.length === 1) return selectedAgents[0]?.name ?? "1 agent";
      return `${selectedAgents.length} agents`;
    }, [agents, resolvedAgentIds]);

    const handleFiles = (incomingFiles: File[]) => {
      if (incomingFiles.length === 0) return;

      setFiles((current) => {
        const next = [...current, ...incomingFiles].slice(0, 4);
        return next;
      });

      incomingFiles.forEach((file) => {
        if (!isImageFile(file)) return;
        const reader = new FileReader();
        reader.onload = (event) => {
          setFilePreviews((current) => ({
            ...current,
            [file.name]: String(event.target?.result ?? ""),
          }));
        };
        reader.readAsDataURL(file);
      });
    };

    const handleSubmit = () => {
      if (disabledState || isRecording) return;
      if (!resolvedValue.trim() && files.length === 0) return;

      void onSend?.({
        message: resolvedValue,
        files,
        agentIds: resolvedAgentIds,
        modes: {
          search: showSearch,
          think: showThink,
          canvas: showCanvas,
        },
      });

      setTextValue("");
      setFiles([]);
      setFilePreviews({});
      setShowCanvas(false);
      setShowSearch(false);
      setShowThink(false);
    };

    const toggleAgent = (agentId: string) => {
      if (resolvedAgentIds.includes(agentId)) {
        setAgentsValue(resolvedAgentIds.filter((value) => value !== agentId));
        return;
      }

      setAgentsValue([...resolvedAgentIds, agentId]);
    };

    const handleRecorderToggle = () => {
      if (isRecording) {
        setIsRecording(false);
        if (recordingSeconds > 0) {
          void onSend?.({
            message: `[Voice note ${recordingSeconds}s]`,
            files: [],
            agentIds: resolvedAgentIds,
            modes: {
              search: false,
              think: false,
              canvas: false,
            },
          });
        }
        return;
      }

      setIsRecording(true);
    };

    const handleTextKeyDown: React.KeyboardEventHandler<HTMLTextAreaElement> = (event) => {
      onKeyDown?.(event);
      if (event.defaultPrevented) return;

      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        handleSubmit();
      }
    };

    return (
      <TooltipProvider>
        <div
          ref={ref}
          className={cn(
            "w-full rounded-[26px] border border-border bg-card/95 p-2 shadow-[0_18px_60px_-24px_rgba(0,0,0,0.65)] backdrop-blur",
            isRecording && "border-rose-500/50",
            className,
          )}
        >
          {files.length > 0 && !isRecording ? (
            <div className="flex flex-wrap gap-2 px-1 pb-2">
              {files.map((file, index) => (
                <div
                  key={`${file.name}-${index}`}
                  className="group relative overflow-hidden rounded-2xl border border-border bg-muted/40"
                >
                  {isImageFile(file) && filePreviews[file.name] ? (
                    <button
                      type="button"
                      className="h-16 w-16"
                      onClick={() => setSelectedImage(filePreviews[file.name])}
                    >
                      <img
                        src={filePreviews[file.name]}
                        alt={file.name}
                        className="h-full w-full object-cover"
                      />
                    </button>
                  ) : (
                    <div className="flex h-16 min-w-[180px] items-center px-4 text-xs text-muted-foreground">
                      {file.name}
                    </div>
                  )}
                  <button
                    type="button"
                    className="absolute right-1 top-1 rounded-full bg-black/70 p-1 text-white opacity-100 transition-opacity"
                    onClick={() => {
                      setFiles((current) => current.filter((_, currentIndex) => currentIndex !== index));
                      setFilePreviews((current) => {
                        const next = { ...current };
                        delete next[file.name];
                        return next;
                      });
                    }}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          <AnimatePresence initial={false}>
            {isRecording ? (
              <motion.div
                key="recording"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="px-3 py-4"
              >
                <div className="mb-3 flex items-center justify-center gap-2">
                  <div className="h-2.5 w-2.5 rounded-full bg-rose-500 animate-pulse" />
                  <span className="font-mono text-sm text-muted-foreground">
                    {String(Math.floor(recordingSeconds / 60)).padStart(2, "0")}:
                    {String(recordingSeconds % 60).padStart(2, "0")}
                  </span>
                </div>
                <div className="flex h-10 items-center justify-center gap-1">
                  {Array.from({ length: 28 }).map((_, index) => (
                    <motion.div
                      key={index}
                      className="w-0.5 rounded-full bg-foreground/50"
                      animate={{
                        height: [
                          `${20 + (index % 6) * 8}%`,
                          `${65 + (index % 4) * 5}%`,
                          `${20 + (index % 6) * 8}%`,
                        ],
                      }}
                      transition={{
                        duration: 0.8 + (index % 5) * 0.1,
                        repeat: Number.POSITIVE_INFINITY,
                        ease: "easeInOut",
                      }}
                    />
                  ))}
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="textarea"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
              >
                <Textarea
                  ref={textareaRef}
                  value={resolvedValue}
                  onChange={(event) => setTextValue(event.target.value)}
                  onKeyDown={handleTextKeyDown}
                  placeholder={
                    showSearch
                      ? "Search the web for the team..."
                      : showThink
                        ? "Ask the lead to think more deeply..."
                        : showCanvas
                          ? "Describe the files or code changes you want..."
                          : placeholder
                  }
                  disabled={disabledState}
                  rows={1}
                  className="min-h-[88px] resize-none rounded-3xl border-0 bg-transparent px-3 py-3 text-sm leading-6 shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
                />
              </motion.div>
            )}
          </AnimatePresence>

          <div className="flex items-end justify-between gap-3 px-1 pt-2">
            <div className={cn("flex flex-wrap items-center gap-1.5", isRecording && "opacity-60")}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => uploadRef.current?.click()}
                    className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    disabled={disabledState}
                  >
                    <Paperclip className="h-4.5 w-4.5" />
                    <input
                      ref={uploadRef}
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(event) => {
                        handleFiles(Array.from(event.target.files ?? []));
                        event.currentTarget.value = "";
                      }}
                    />
                  </button>
                </TooltipTrigger>
                <TooltipContent>Attach local files</TooltipContent>
              </Tooltip>

              <button
                type="button"
                onClick={() => {
                  setShowSearch((current) => !current);
                  setShowThink(false);
                }}
                className={cn(
                  "flex h-9 items-center gap-1 rounded-full border px-3 text-xs transition-colors",
                  showSearch
                    ? "border-sky-500/60 bg-sky-500/10 text-sky-400"
                    : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Globe className="h-4 w-4" />
                <AnimatePresence initial={false}>
                  {showSearch ? (
                    <motion.span
                      initial={{ width: 0, opacity: 0 }}
                      animate={{ width: "auto", opacity: 1 }}
                      exit={{ width: 0, opacity: 0 }}
                      className="overflow-hidden whitespace-nowrap"
                    >
                      Search
                    </motion.span>
                  ) : null}
                </AnimatePresence>
              </button>

              <CustomDivider />

              <button
                type="button"
                onClick={() => {
                  setShowThink((current) => !current);
                  setShowSearch(false);
                }}
                className={cn(
                  "flex h-9 items-center gap-1 rounded-full border px-3 text-xs transition-colors",
                  showThink
                    ? "border-violet-500/60 bg-violet-500/10 text-violet-400"
                    : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <BrainCog className="h-4 w-4" />
                <AnimatePresence initial={false}>
                  {showThink ? (
                    <motion.span
                      initial={{ width: 0, opacity: 0 }}
                      animate={{ width: "auto", opacity: 1 }}
                      exit={{ width: 0, opacity: 0 }}
                      className="overflow-hidden whitespace-nowrap"
                    >
                      Think
                    </motion.span>
                  ) : null}
                </AnimatePresence>
              </button>

              <CustomDivider />

              <button
                type="button"
                onClick={() => setShowCanvas((current) => !current)}
                className={cn(
                  "flex h-9 items-center gap-1 rounded-full border px-3 text-xs transition-colors",
                  showCanvas
                    ? "border-orange-500/60 bg-orange-500/10 text-orange-400"
                    : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <FolderCode className="h-4 w-4" />
                <AnimatePresence initial={false}>
                  {showCanvas ? (
                    <motion.span
                      initial={{ width: 0, opacity: 0 }}
                      animate={{ width: "auto", opacity: 1 }}
                      exit={{ width: 0, opacity: 0 }}
                      className="overflow-hidden whitespace-nowrap"
                    >
                      Canvas
                    </motion.span>
                  ) : null}
                </AnimatePresence>
              </button>

              <CustomDivider />

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-9 rounded-full px-3 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <Users className="mr-2 h-4 w-4" />
                    {selectedAgentLabels}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-64">
                  <DropdownMenuLabel>Trigger specific agents</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {agents.length === 0 ? (
                    <div className="px-2 py-3 text-sm text-muted-foreground">
                      No agents available yet.
                    </div>
                  ) : (
                    agents.map((agent) => (
                      <DropdownMenuCheckboxItem
                        key={agent.id}
                        checked={resolvedAgentIds.includes(agent.id)}
                        onCheckedChange={() => toggleAgent(agent.id)}
                      >
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate">{agent.name}</span>
                          <span className="truncate text-[11px] text-muted-foreground">
                            {agent.role}
                          </span>
                        </div>
                      </DropdownMenuCheckboxItem>
                    ))
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <div className="flex items-center gap-2">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={isRecording ? "Stop recording" : "Record voice note"}
                    className={cn(
                      "h-9 w-9 rounded-full",
                      isRecording ? "text-rose-500 hover:text-rose-400" : "text-muted-foreground hover:text-foreground",
                    )}
                    onClick={handleRecorderToggle}
                    disabled={disabledState && !isRecording}
                  >
                    {isRecording ? <StopCircle className="h-5 w-5" /> : <Mic className="h-4.5 w-4.5" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {isRecording ? "Stop recording" : "Record voice note"}
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    size="icon"
                    aria-label="Send to agents"
                    className={cn(
                      "h-9 w-9 rounded-full",
                      resolvedValue.trim() || files.length > 0
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-muted-foreground hover:bg-muted",
                    )}
                    onClick={handleSubmit}
                    disabled={disabledState || (!resolvedValue.trim() && files.length === 0)}
                  >
                    <ArrowUp className="h-4.5 w-4.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Send to agents</TooltipContent>
              </Tooltip>
            </div>
          </div>
        </div>

        <Dialog open={Boolean(selectedImage)} onOpenChange={() => setSelectedImage(null)}>
          <DialogContent className="max-w-4xl border-none bg-transparent p-0 shadow-none">
            <DialogTitle className="sr-only">Attachment preview</DialogTitle>
            {selectedImage ? (
              <img
                src={selectedImage}
                alt="Attachment preview"
                className="max-h-[80vh] w-full rounded-2xl object-contain"
              />
            ) : null}
          </DialogContent>
        </Dialog>
      </TooltipProvider>
    );
  },
);
PromptInputBox.displayName = "PromptInputBox";
