"use client";

import { cn } from "@/lib/utils";
import {
  PromptInputBox,
  type ComposerAgent,
  type PromptInputBoxProps,
} from "@/components/ui/ai-prompt-box";

export type AIComposerAgent = ComposerAgent;
export type AIComposerProps = PromptInputBoxProps;

export function AI_Prompt(props: AIComposerProps) {
  return (
    <div className="w-full">
      <PromptInputBox
        {...props}
        className={cn(
          "rounded-[24px] border border-border/70 bg-card/90",
          props.className,
        )}
      />
    </div>
  );
}

export default AI_Prompt;
