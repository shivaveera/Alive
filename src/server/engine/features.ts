export interface FeatureDefinition {
  id: string;
  name: string;
  category: string;
  description: string;
  defaultEnabled: boolean;
  experimental?: boolean;
}

export const FEATURES: FeatureDefinition[] = [
  // Agent Features
  { id: "agent-teams", name: "Agent Teams", category: "Agents", description: "Spawn multiple agents that work as a team with coordinator", defaultEnabled: true },
  { id: "agent-coordinator", name: "Coordinator Mode", category: "Agents", description: "One agent coordinates others, dispatching tasks and synthesizing results", defaultEnabled: true, experimental: true },
  { id: "inter-agent-chat", name: "Inter-Agent Chat", category: "Agents", description: "Agents can have conversations between themselves", defaultEnabled: true },
  { id: "agent-memory", name: "Agent Memory", category: "Agents", description: "Agents remember context across conversations", defaultEnabled: true },
  { id: "agent-tools", name: "Agent Tools", category: "Agents", description: "Agents can use tools (file read/write, web search, etc.)", defaultEnabled: true, experimental: true },

  // AI Providers
  { id: "provider-anthropic", name: "Anthropic Claude", category: "Providers", description: "Claude Opus, Sonnet, Haiku models", defaultEnabled: true },
  { id: "provider-openai", name: "OpenAI", category: "Providers", description: "GPT-4o, o1, o3 models", defaultEnabled: true },
  { id: "provider-gemini", name: "Google Gemini", category: "Providers", description: "Gemini Pro, Flash models", defaultEnabled: true },
  { id: "provider-deepseek", name: "DeepSeek", category: "Providers", description: "DeepSeek V3, R1 reasoning model", defaultEnabled: true },
  { id: "provider-kimi", name: "Moonshot Kimi", category: "Providers", description: "Kimi models with large context windows", defaultEnabled: true },
  { id: "provider-mistral", name: "Mistral AI", category: "Providers", description: "Mistral Large, Codestral models", defaultEnabled: true },
  { id: "provider-dashscope", name: "Alibaba DashScope", category: "Providers", description: "Qwen 3.5, GLM-5, Kimi K2.5, MiniMax M2.5 via Coding Plan", defaultEnabled: true },

  // UI Features
  { id: "drag-drop-canvas", name: "Agent Canvas", category: "UI", description: "Drag-and-drop agent canvas for visual orchestration", defaultEnabled: true },
  { id: "split-pane-chat", name: "Split Pane Chat", category: "UI", description: "View multiple agent conversations side-by-side", defaultEnabled: true },
  { id: "dark-mode", name: "Dark Mode", category: "UI", description: "Dark color theme for the interface", defaultEnabled: true },
  { id: "agent-avatars", name: "Agent Avatars", category: "UI", description: "Custom avatars and colors for each agent", defaultEnabled: true },
  { id: "conversation-export", name: "Conversation Export", category: "UI", description: "Export conversations as Markdown or JSON", defaultEnabled: true },

  // Project Features
  { id: "auto-instructions", name: "Auto Instructions", category: "Project", description: "Auto-generate agent instructions from project context", defaultEnabled: true },
  { id: "folder-structure", name: "Folder Structure Gen", category: "Project", description: "Auto-generate clean project folder structure", defaultEnabled: true },
  { id: "project-templates", name: "Project Templates", category: "Project", description: "Pre-built project templates for common SaaS types", defaultEnabled: false, experimental: true },
  { id: "git-integration", name: "Git Integration", category: "Project", description: "Track changes and create commits from agent outputs", defaultEnabled: true, experimental: true },
  { id: "autonomous-mode", name: "Autonomous Mode", category: "Project", description: "Allow scheduled heartbeat runs to autonomously trigger agent work", defaultEnabled: true },
  { id: "auto-promote", name: "Auto-Promote Files", category: "Project", description: "Automatically promote approved files to workspace — recommended for fully autonomous teams", defaultEnabled: true },

  // Advanced / Experimental
  { id: "voice-mode", name: "Voice Mode", category: "Experimental", description: "Talk to agents using voice input/output", defaultEnabled: false, experimental: true },
  { id: "streaming-responses", name: "Streaming Responses", category: "Experimental", description: "Stream agent responses in real-time", defaultEnabled: true },
  { id: "parallel-agents", name: "Parallel Agents", category: "Experimental", description: "Run multiple agents simultaneously", defaultEnabled: false, experimental: true },
  { id: "agent-plugins", name: "Agent Plugins", category: "Experimental", description: "Extend agents with custom plugin capabilities", defaultEnabled: false, experimental: true },
  { id: "cost-tracking", name: "Cost Tracking", category: "Experimental", description: "Track API costs per agent and per conversation", defaultEnabled: true },
  { id: "rate-limiting", name: "Rate Limiting", category: "Experimental", description: "Rate limit agent API calls to control costs", defaultEnabled: false, experimental: true },

  // From Claude Code codebase (unreleased features adapted)
  { id: "session-memory", name: "Session Memory", category: "Advanced", description: "Persistent memory across sessions (from tengu_session_memory)", defaultEnabled: false, experimental: true },
  { id: "mcp-channels", name: "MCP Channels", category: "Advanced", description: "Model Context Protocol channel support (from tengu_harbor)", defaultEnabled: false, experimental: true },
  { id: "remote-agents", name: "Remote Agents", category: "Advanced", description: "Run agents on remote infrastructure (from tengu_cobalt_lantern)", defaultEnabled: false, experimental: true },
  { id: "memory-correction", name: "Memory Correction", category: "Advanced", description: "Auto-correct agent memory based on feedback (from tengu_amber_prism)", defaultEnabled: false, experimental: true },
  { id: "extended-thinking", name: "Extended Thinking", category: "Advanced", description: "Enable thinking/reasoning blocks for supported models", defaultEnabled: false, experimental: true },
  { id: "1m-context", name: "1M Token Context", category: "Advanced", description: "Enable 1M token context window for Anthropic models", defaultEnabled: false, experimental: true },
];

export function getFeaturesByCategory(): Record<string, FeatureDefinition[]> {
  const grouped: Record<string, FeatureDefinition[]> = {};
  for (const feature of FEATURES) {
    if (!grouped[feature.category]) {
      grouped[feature.category] = [];
    }
    grouped[feature.category]!.push(feature);
  }
  return grouped;
}
