# Alive — AI Agent Orchestrator

A full-stack platform for orchestrating teams of AI agents that collaborate on software development tasks. Spawn specialized agents — architects, frontend devs, backend devs, QA engineers — each running on a different AI provider, and watch them plan, write code, and build your app in parallel. Preview the result live in an embedded iframe.

---

## Features

### Multi-Agent Teams
- 5 role-based agents (Team Lead, Architect, Frontend Dev, Backend Dev, Tester) created automatically for each project
- Each agent runs on a **different AI provider and model** by default — GLM-5, Qwen 3.5+, Kimi K2.5, DeepSeek V3, GPT-5.4-nano
- Diverse reasoning styles across your team for better results

### Parallel Execution
- All agents work **simultaneously** via `Promise.allSettled()` — 5 agents finish in the time of 1
- Each agent gets an isolated git worktree — no file conflicts between agents
- Individual agents can be **cancelled mid-flight** without stopping the run
- Real-time progress tracking per agent (tool calls, token usage, duration)

### Auto-Approve & Auto-Promote
- File changes are **automatically approved and promoted** to the workspace — no manual diff review required
- Agents handle their own error recovery; the coordinator reviews and approves sessions automatically
- Changes go straight from agent output → workspace files → ready for preview

### Live Preview
- After a run completes, the **preview server starts automatically**
- Detects project type (Vite, Next.js, React Scripts, static HTML) and runs the right dev command
- Shows the running app in an **embedded iframe** in the Preview tab
- Open in a new browser tab with one click, or stop/restart anytime

### Agent Reconnect
- When an agent fails (wrong model, rate limit, API error), click **Reconnect** to retry with a different provider/model
- Quick-pick buttons: Kimi K2.5, DeepSeek V3, GLM-5, Qwen 3.5+, GPT-5.4-nano, Haiku 4.5, and more
- The agent retries its original task with the new model — no need to restart the whole run

### Coordinator-Driven Runs
- Team Lead analyzes your request, breaks it into tasks, and delegates to **every** team member
- Project name and description are automatically injected into the planning context
- After execution, the coordinator reviews all sessions and auto-promotes approved changes

### Pixel Office
- Retro pixel-art visualization showing agents as animated characters in a virtual office
- Agent status reflected in real-time (thinking, working, idle, error)

### 7 AI Providers
- **Anthropic** — Claude Opus, Sonnet, Haiku
- **OpenAI** — GPT-5.4, GPT-4o, o1, o3
- **Google Gemini** — Gemini 2.0 Pro/Flash
- **DeepSeek** — DeepSeek V3, R1
- **Mistral** — Mistral Large, Codestral
- **DashScope** — Qwen 3.5+, GLM-5, MiniMax, Qwen Coder
- **Moonshot (Kimi)** — Kimi K2.5, Kimi K2 Thinking

All keys encrypted at rest with AES-256-GCM.

### Additional Features
- **Heartbeat System** — 24/7 autonomous scheduler that periodically reviews project state and triggers work
- **Agent Tools** — Filesystem tools (read, write, list, search, run commands) for direct codebase interaction
- **Run Timeline** — Full audit trail of every planning decision, task, tool call, file change, and review
- **Feature Flags** — 30+ toggleable capabilities per project
- **Conversation Memory** — Rolling context window with auto-summarization

---

## UI Overview

### Dashboard
The home screen lists all projects with agent counts. Click **+ New Project** to create a project — agents are auto-created with diverse provider/model assignments.

### Project Workspace
The main workspace has 9 tabs:

| Tab | What it shows |
|-----|---------------|
| **Chat** | Conversation with agents, message composer with @mentions, run trigger |
| **Team** | Agent roster with model, status, task, files count. Error section with reconnect buttons |
| **Diff** | Unified diff view of all file changes per run |
| **Files** | File explorer for the workspace directory |
| **Tests** | Test execution results (command, output, pass/fail) |
| **Timeline** | Chronological run events — planning, execution, review phases |
| **Logs** | Raw event stream table with filtering |
| **Preview** | Live app preview — Start/Stop buttons, embedded iframe, auto-starts after runs |
| **Live** | Pixel-art agent office showing real-time agent status |

### Settings
- Add/remove API keys for all 7 providers
- Keys validated against the provider on save
- Encrypted storage

### Features
- Browse and toggle 30+ feature flags per project

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| **Backend** | Next.js 15 (App Router), tRPC 11, TypeScript 5.8 |
| **Frontend** | React 19, Vite 5, React Router, TanStack Query |
| **Database** | Prisma 6 + SQLite (swappable to Postgres/MySQL) |
| **UI** | shadcn/ui, Radix UI, TailwindCSS 3, Framer Motion |
| **AI SDKs** | @anthropic-ai/sdk, openai, @google/generative-ai, @mistralai/mistralai |
| **Extras** | dnd-kit (drag-and-drop), Recharts, AES-256-GCM encryption |

---

## Project Structure

```
agent-orchestrator/
├── src/
│   ├── app/
│   │   └── api/
│   │       ├── trpc/[trpc]/         # tRPC API handler
│   │       ├── runs/[id]/stream/    # SSE endpoint for run events
│   │       └── preview/[projectId]/ # Static file preview server
│   ├── server/
│   │   ├── api/routers/             # tRPC procedures (project, agent, run, workspace, ...)
│   │   ├── engine/
│   │   │   ├── orchestrator.ts      # Parallel agent dispatch + tool-calling loop
│   │   │   ├── autonomous.ts        # Multi-round autonomous build mode
│   │   │   ├── agentTaskState.ts    # In-memory task state machine with AbortController
│   │   │   ├── agentRoles.ts        # Role definitions & system prompts
│   │   │   ├── artifactParser.ts    # Extract code blocks from agent responses
│   │   │   ├── tools/               # Built-in agent tools (readFile, writeFile, runCommand, ...)
│   │   │   └── features.ts          # Feature flag definitions
│   │   ├── providers/
│   │   │   ├── anthropic.ts         # Claude
│   │   │   ├── openai.ts            # GPT
│   │   │   ├── gemini.ts            # Gemini
│   │   │   ├── deepseek.ts          # DeepSeek
│   │   │   ├── mistral.ts           # Mistral
│   │   │   ├── dashscope.ts         # Qwen / GLM / MiniMax
│   │   │   ├── moonshot.ts          # Kimi K2.5 (Moonshot AI)
│   │   │   └── registry.ts          # Provider factory & cache
│   │   ├── workbench/
│   │   │   ├── runService.ts        # Full run lifecycle (plan → parallel execute → test → review → auto-promote → preview)
│   │   │   ├── previewService.ts    # Dev server process manager for live preview
│   │   │   ├── heartbeatService.ts  # 24/7 autonomous scheduler
│   │   │   ├── workspaceService.ts  # Git worktrees, file I/O, command execution
│   │   │   └── eventStreamService.ts # Run event logging + SSE
│   │   └── lib/
│   │       ├── encryption.ts        # AES-256-GCM for API key storage
│   │       └── conversationMemory.ts # Rolling context & auto-summarization
│   └── tests/                       # 188 backend tests (vitest)
│
├── frontend/
│   └── src/
│       ├── pages/
│       │   ├── Dashboard.tsx        # Project list & creation
│       │   ├── ProjectWorkspace.tsx  # Main workspace (9 tabs including Preview)
│       │   ├── SettingsPage.tsx      # API key management
│       │   └── FeaturesPage.tsx     # Feature flag browser
│       ├── components/
│       │   ├── workbench/           # ComposerPanel, DiffView, TeamActivityBoard, FileExplorer, etc.
│       │   ├── pixel-office/        # Retro pixel-art agent visualization
│       │   └── ui/                  # shadcn/ui primitives
│       └── lib/
│           └── api.ts               # tRPC client helpers
│
├── prisma/
│   └── schema.prisma                # Full data model (20+ tables)
└── .env
```

---

## Getting Started

### Prerequisites

- **Node.js** 18+ (recommended: 20 LTS)
- At least one AI provider API key

### 1. Install Dependencies

```bash
git clone git@github.com:shivaveera/Alive.git
cd Alive

# Backend
npm install

# Frontend
cd frontend && npm install && cd ..
```

### 2. Configure Environment

```bash
cp .env.example .env
```

Edit `.env`:

```env
DATABASE_URL="file:./prisma/db.sqlite"
ENCRYPTION_KEY="your-random-32-character-string-here"
```

### 3. Set Up Database

```bash
npx prisma generate
npx prisma db push
```

### 4. Start Development Servers

```bash
# Terminal 1 — Backend API (port 3000)
npm run dev

# Terminal 2 — Frontend UI (port 8080)
cd frontend && npm run dev
```

Open **http://localhost:8080** in your browser.

### 5. Add API Keys

Go to **Settings** in the UI and add keys for any providers you want to use. Recommended: add DashScope, DeepSeek, OpenAI, and Moonshot for the best multi-provider team experience.

---

## How It Works

```
User sends prompt ("Build a todo app with expense calculator")
        │
        ▼
┌─── PLANNING ─────────────────────────────────────────────┐
│  Team Lead (GLM-5) analyzes the request                  │
│  Project name + description auto-injected as context     │
│  Creates delegation plan for ALL 5 agents                │
└────────────────────────┬─────────────────────────────────┘
                         │
                         ▼
┌─── PARALLEL EXECUTION ───────────────────────────────────┐
│  All agents work SIMULTANEOUSLY (Promise.allSettled):     │
│                                                          │
│  Architect (Qwen 3.5+) ──→ architecture + API specs     │
│  Frontend (Kimi K2.5)  ──→ React components + pages     │
│  Backend (DeepSeek V3) ──→ API routes + database        │
│  Tester (GPT-5.4-nano)──→ test plans + test files       │
│                                                          │
│  Each in isolated git worktree. Failures don't block     │
│  others. Agents can be cancelled individually.           │
└────────────────────────┬─────────────────────────────────┘
                         │
                         ▼
┌─── AUTO-APPROVE & PROMOTE ───────────────────────────────┐
│  File changes auto-approved (no manual diff review)      │
│  Coordinator reviews sessions → auto-promotes to         │
│  workspace. Files appear in project directory instantly.  │
└────────────────────────┬─────────────────────────────────┘
                         │
                         ▼
┌─── LIVE PREVIEW ─────────────────────────────────────────┐
│  Preview server auto-starts after run completes          │
│  Detects Vite/Next/static → runs dev command             │
│  App visible in Preview tab iframe immediately           │
└──────────────────────────────────────────────────────────┘
```

### Agent Reconnect Flow

```
Agent fails (API error, rate limit, wrong model)
        │
        ▼
Error shown in Team tab with reconnect buttons:
  [Kimi K2.5] [DeepSeek V3] [GLM-5] [Qwen 3.5+] [GPT-5.4-nano]
        │
        ▼
Click a button → agent's model is swapped → task retried automatically
```

---

## Default Team Assignment

When you create a new project, agents are auto-assigned across providers:

| Agent | Provider | Model | Role |
|-------|----------|-------|------|
| Team Lead | DashScope | glm-5 | Coordinates planning and reviews |
| Architect | DashScope | qwen3.5-plus | System design and API specs |
| UI/UX Frontend | Moonshot | kimi-k2.5 | React components and pages |
| Backend | DeepSeek | deepseek-chat | API routes and database logic |
| Tester | OpenAI | gpt-5.4-nano | Test plans and QA |

If a provider isn't configured, the system gracefully falls back to available providers with model rotation.

---

## Available Scripts

### Backend (root)

| Command | Description |
|---------|-------------|
| `npm run dev` | Start Next.js dev server with Turbo (port 3000) |
| `npm run build` | Production build |
| `npm test` | Run 188 backend tests (vitest) |
| `npm run typecheck` | TypeScript type checking |
| `npm run db:push` | Push schema to database |
| `npm run db:studio` | Open Prisma Studio GUI |

### Frontend (`cd frontend`)

| Command | Description |
|---------|-------------|
| `npm run dev` | Start Vite dev server (port 8080) |
| `npm run build` | Production build |
| `npm run test` | Run frontend tests |

---

## Supported AI Providers

| Provider | Models | Tool Calling |
|----------|--------|:------------:|
| **Anthropic** | Claude Opus 4.6, Sonnet 4.6, Haiku 4.5 | Yes |
| **OpenAI** | GPT-5.4-nano, GPT-4o, GPT-4o-mini, o1, o3-mini | Yes |
| **Google** | Gemini 2.0 Pro, Flash | No |
| **DeepSeek** | DeepSeek V3, R1 | No |
| **Mistral** | Mistral Large, Codestral, Small | No |
| **DashScope** | Qwen 3.5+, GLM-5, Qwen Coder, MiniMax M2.5 | No |
| **Moonshot** | Kimi K2.5, Kimi K2 Thinking, Moonshot V1 | Yes |

---

## License

MIT
