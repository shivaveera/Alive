# Agent Orchestrator

A full-stack platform for orchestrating teams of AI agents that collaborate on software development tasks. Spawn specialized agents — architects, frontend devs, backend devs, QA engineers — and watch them plan, write code, review diffs, run tests, and sync changes to your local codebase, all from a single browser-based workspace.

---

## Features

- **Multi-Agent Teams** — Create role-based agent squads (Team Lead, Architect, Frontend Dev, Backend Dev, QA Engineer, Designer) that coordinate through a delegation workflow
- **Coordinator-Driven Runs** — A lead agent analyzes your request, breaks it into tasks, dispatches work to specialists, reviews results, and promotes approved changes
- **Live Workspace** — Agents read and write files in your local project directory with full git branching per session
- **Diff Review** — Unified diff view for every file change with approve/reject/promote controls
- **Automated Testing** — QA agent detects and runs project test commands, escalates failures back to the owning agent
- **Heartbeat System** — Configurable 24/7 autonomous scheduler that periodically reviews project state and triggers work without manual intervention
- **6 AI Providers** — Anthropic Claude, OpenAI GPT, Google Gemini, DeepSeek, Mistral, DashScope (Qwen/GLM/Kimi) with encrypted key storage
- **Agent Tools** — Agents can call filesystem tools (read, write, list, search, run commands) during execution for richer interaction with the codebase
- **Pixel Office** — Retro pixel-art visualization showing agents as animated characters in a virtual office, reflecting their live status
- **Run Timeline** — Full audit trail of every planning decision, task assignment, tool call, file change, test result, and coordinator review
- **Feature Flags** — 30+ toggleable capabilities per project (agent tools, autonomous mode, analytics, etc.)
- **Conversation Memory** — Rolling context window with auto-summarization so agents maintain coherent long-running conversations

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| **Backend** | Next.js 15 (App Router), tRPC 11, TypeScript 5.8 |
| **Frontend** | React 18, Vite 5, React Router, TanStack Query |
| **Database** | Prisma 6 + SQLite (swappable to Postgres/MySQL) |
| **UI** | shadcn/ui, Radix UI, TailwindCSS 3, Framer Motion |
| **AI SDKs** | @anthropic-ai/sdk, openai, @google/generative-ai, @mistralai/mistralai |
| **Extras** | dnd-kit (drag-and-drop), Recharts (charts), Zustand (state), AES-256-GCM encryption |

---

## Project Structure

```
agent-orchestrator/
├── src/
│   ├── app/                        # Next.js App Router entry
│   ├── server/
│   │   ├── api/routers/            # tRPC procedures (project, agent, run, conversation, ...)
│   │   ├── engine/                 # Orchestration core
│   │   │   ├── orchestrator.ts     # Agent messaging & tool-calling loop
│   │   │   ├── agentRoles.ts       # Role definitions & system prompts
│   │   │   ├── tools/              # Built-in agent tools (readFile, writeFile, runCommand, ...)
│   │   │   ├── artifactParser.ts   # Extract code blocks from agent responses
│   │   │   └── features.ts         # Feature flag definitions
│   │   ├── providers/              # AI provider implementations
│   │   │   ├── anthropic.ts        # Claude
│   │   │   ├── openai.ts           # GPT
│   │   │   ├── gemini.ts           # Gemini
│   │   │   ├── deepseek.ts         # DeepSeek
│   │   │   ├── mistral.ts          # Mistral
│   │   │   └── dashscope.ts        # Qwen / GLM / Kimi
│   │   ├── workbench/
│   │   │   ├── runService.ts       # Full run lifecycle (plan > execute > test > review)
│   │   │   ├── heartbeatService.ts # 24/7 autonomous scheduler with stuck-run recovery
│   │   │   ├── workspaceService.ts # Git branching, file I/O, command execution
│   │   │   ├── diffService.ts      # File change queries
│   │   │   └── eventStreamService.ts # Run event logging
│   │   └── lib/
│   │       ├── encryption.ts       # AES-256-GCM for API key storage
│   │       ├── apiKeyLoader.ts     # Decrypt & load keys from DB
│   │       └── conversationMemory.ts # Rolling context & auto-summarization
│   └── env.js                      # Zod-validated environment config
│
├── frontend/
│   └── src/
│       ├── pages/
│       │   ├── Dashboard.tsx       # Project list & creation
│       │   ├── ProjectWorkspace.tsx # Main workspace (chat, diffs, tests, timeline, office)
│       │   ├── SettingsPage.tsx     # API key management
│       │   └── FeaturesPage.tsx    # Feature flag browser
│       ├── components/
│       │   ├── workbench/          # ComposerPanel, DiffView, FileExplorer, TestsView, RunTimeline
│       │   ├── pixel-office/       # Retro pixel-art agent visualization engine
│       │   └── ui/                 # shadcn/ui primitives
│       └── lib/
│           └── api.ts              # tRPC client helpers
│
├── prisma/
│   ├── schema.prisma               # Full data model (20+ tables)
│   └── migrations/                 # Migration history
│
├── package.json
└── .env.example
```

---

## Getting Started

### Prerequisites

- **Node.js** 18+ (recommended: 20 LTS)
- **npm**, **pnpm**, or **bun**
- At least one AI provider API key (OpenAI, Anthropic, etc.)

### 1. Install Dependencies

```bash
git clone <repo-url>
cd agent-orchestrator

# Install root (backend) dependencies
npm install

# Install frontend dependencies
cd frontend && npm install && cd ..
```

### 2. Configure Environment

```bash
cp .env.example .env
```

Edit `.env`:

```env
# SQLite (default) - or switch to PostgreSQL/MySQL
DATABASE_URL="file:./db.sqlite"

# 32+ character key for encrypting stored API keys
ENCRYPTION_KEY="your-random-32-character-string-here"
```

### 3. Set Up Database

```bash
# Generate Prisma client & push schema
npm run db:generate
npm run db:push
```

### 4. Start Development Servers

```bash
# Terminal 1 - Backend (Next.js + tRPC)
npm run dev

# Terminal 2 - Frontend (Vite)
cd frontend && npm run dev
```

- **Backend API**: http://localhost:3000
- **Frontend UI**: http://localhost:5173

### 5. Add API Keys

Open **Settings** in the UI and enter at least one provider key. Keys are encrypted with AES-256-GCM before storage.

---

## How It Works

### Run Lifecycle

```
User sends prompt ("Build a login page")
        |
        v
+--- PLANNING ----------------------------------------+
|  Coordinator agent analyzes the request              |
|  and creates a delegation plan:                      |
|  - Frontend Dev -> build login form                  |
|  - Backend Dev -> create auth API endpoint           |
|  - QA Engineer -> reserved for testing               |
+------------------------+----------------------------+
                         |
                         v
+--- EXECUTION ---------------------------------------+
|  Each agent receives its task and works              |
|  in an isolated git branch:                          |
|  - Calls tools (readFile, writeFile, ...)            |
|  - OR returns code in markdown blocks                |
|  - Artifacts parsed & written to workspace           |
|  - FileChange records created with diffs             |
|  (Agent failures are isolated - one crash            |
|   doesn't kill the whole run)                        |
+------------------------+----------------------------+
                         |
                         v
+--- TESTING ------------------------------------------+
|  QA agent detects project commands                   |
|  (npm test, eslint, tsc) and runs them               |
|  in each agent's session workspace.                  |
|  Failures create follow-up tasks.                    |
+------------------------+----------------------------+
                         |
                         v
+--- REVIEW -------------------------------------------+
|  Coordinator reviews all sessions:                   |
|  - Approve -> changes promoted to main               |
|  - Revise -> task routed back with notes             |
|  Run status set to completed or                      |
|  needs-attention.                                    |
+-----------------------------------------------------+
```

### Heartbeat (24/7 Autonomous Mode)

The heartbeat scheduler runs every 60 seconds and checks each project:

1. **Stuck run recovery** — Runs stuck in "running" for 30+ minutes are auto-failed and cleaned up
2. **Due check** — If enough time has passed since the last heartbeat (default: 30 min), it triggers
3. **Context gathering** — Collects recent messages, open tasks, and run history
4. **Autonomous run** — The team lead agent reviews the state and decides what work to delegate next
5. **Timestamp update** — `lastHeartbeatAt` is updated to schedule the next check

---

## Database Models

| Model | Purpose |
|-------|---------|
| `Project` | Top-level workspace with team config & heartbeat settings |
| `Agent` | AI worker with role, provider, model, and system prompt |
| `Conversation` | Message thread grouping |
| `Message` | User-to-agent or agent-to-agent communication |
| `OrchestrationRun` | Full execution trace (planning, execution, testing, review) |
| `AgentSession` | One agent's isolated workspace within a run |
| `AgentTask` | Work item assigned to an agent with priority & status |
| `FileChange` | Code diff with base/next content and approval state |
| `TestExecution` | Test command output with exit code |
| `ToolExecution` | Agent tool call log (name, args, result, duration) |
| `RunEvent` | Granular timeline event for audit trail |
| `ApiKey` | AES-256-GCM encrypted provider credentials |
| `ProjectFeature` | Per-project feature flag toggles |

---

## Available Scripts

### Backend (root)

| Command | Description |
|---------|-------------|
| `npm run dev` | Start Next.js dev server with Turbo |
| `npm run build` | Production build |
| `npm start` | Run production server |
| `npm run typecheck` | TypeScript type checking |
| `npm run db:generate` | Generate Prisma client |
| `npm run db:push` | Push schema to database |
| `npm run db:migrate` | Run pending migrations |
| `npm run db:studio` | Open Prisma Studio GUI |

### Frontend (`cd frontend`)

| Command | Description |
|---------|-------------|
| `npm run dev` | Start Vite dev server |
| `npm run build` | Production build |
| `npm run preview` | Preview production build |

---

## Supported AI Providers

| Provider | Models | Tool Calling |
|----------|--------|:------------:|
| **Anthropic** | Claude Opus, Sonnet, Haiku | Yes |
| **OpenAI** | GPT-4o, GPT-4o-mini, o3 | Yes |
| **Google** | Gemini 2.5 Pro/Flash | Yes |
| **DeepSeek** | DeepSeek Chat/Reasoner | Yes |
| **Mistral** | Mistral Large, Codestral | Yes |
| **DashScope** | Qwen, GLM, Kimi, MiniMax | Partial |

All keys are encrypted at rest using AES-256-GCM. Keys are validated against the provider on save.

---

## Configuration

### Project Settings

Each project has configurable settings in the workspace UI:

- **Team Lead** — Which agent coordinates runs and heartbeats
- **Shared Memory** — Persistent context injected into every agent's system prompt
- **Heartbeat** — Enable/disable and set interval (5 min to 24 hours)
- **Feature Flags** — Toggle agent tools, autonomous mode, analytics, and 30+ other capabilities

### Agent Roles

Built-in role templates with specialized system prompts:

| Role | Description |
|------|-------------|
| `senior-dev` | Team lead, code review, architecture decisions |
| `architect` | System design, technical specifications |
| `frontend-dev` | UI/UX implementation, React, CSS |
| `backend-dev` | API design, database, server logic |
| `qa-engineer` | Testing, quality assurance, CI/CD |
| `designer` | UI/UX design, wireframes, design systems |
| `devops` | Infrastructure, deployment, monitoring |
| `security` | Security audits, vulnerability assessment |

---

## Architecture Highlights

### Error Isolation

Each agent's execution is wrapped in its own try/catch. If one agent fails (rate limit, timeout, bad model), the run continues with the remaining agents. Failed sessions are marked with the error for visibility.

### Polling with Grace Window

The frontend polls every 2 seconds while a run is active. When a run completes, polling continues for 8 more seconds to capture any late-arriving diffs, events, or test results that were still being written to the database.

### Stuck Run Recovery

The heartbeat scheduler detects runs that have been in "running" state for over 30 minutes and automatically marks them as failed, unblocking the heartbeat for that project.

### Encrypted Key Storage

API keys are never stored in plaintext. They are encrypted with AES-256-GCM using either the `ENCRYPTION_KEY` environment variable or a derived key from `DATABASE_URL`. Each key uses a unique random IV.

---

## License

MIT
