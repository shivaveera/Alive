export interface Agent {
  name: string;
  role: string;
  task: string;
  status: "active" | "idle" | "waiting";
  isLead?: boolean;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  agentCount: number;
  isRunning: boolean;
  lastRun?: string;
  workspace?: string;
  agents: Agent[];
}

export interface ChatMessage {
  id: string;
  role: "user" | "agent" | "system";
  agentName?: string;
  content: string;
  timestamp: string;
}

export interface DiffFile {
  filename: string;
  agent: string;
  status: "pending" | "approved" | "promoted" | "rejected";
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
}

export interface DiffHunk {
  header: string;
  lines: DiffLine[];
}

export interface DiffLine {
  type: "add" | "remove" | "context";
  content: string;
  lineNumber?: number;
}

export interface FileNode {
  name: string;
  type: "file" | "folder";
  children?: FileNode[];
  content?: string;
  language?: string;
}

export interface TestResult {
  id: string;
  command: string;
  agent: string;
  status: "passed" | "failed" | "running";
  timestamp: string;
  output: string;
  duration?: string;
}

export interface TimelineEvent {
  id: string;
  type: "task" | "diff" | "test" | "message" | "status";
  title: string;
  agent?: string;
  timestamp: string;
  detail?: string;
}

export const MOCK_PROJECTS: Project[] = [
  {
    id: "1", name: "frontend-redesign", description: "React app UI overhaul with new design system", agentCount: 3, isRunning: true, lastRun: "2m ago", workspace: "~/projects/frontend",
    agents: [
      { name: "Architect", role: "Lead Planner", task: "Designing component hierarchy", status: "active", isLead: true },
      { name: "Coder", role: "Implementation", task: "Building sidebar component", status: "active" },
      { name: "Reviewer", role: "QA & Review", task: "Waiting for diffs", status: "waiting" },
    ],
  },
  {
    id: "2", name: "api-migration", description: "Migrate REST endpoints to GraphQL", agentCount: 2, isRunning: false, lastRun: "1h ago", workspace: "~/projects/api",
    agents: [
      { name: "Planner", role: "Lead Architect", task: "Schema design complete", status: "idle", isLead: true },
      { name: "Coder", role: "Implementation", task: "Resolver migration paused", status: "idle" },
    ],
  },
  {
    id: "3", name: "auth-service", description: "OAuth2 + JWT auth microservice", agentCount: 1, isRunning: false, lastRun: "3h ago", workspace: "~/projects/auth",
    agents: [
      { name: "Coder", role: "Full-Stack", task: "JWT refresh rotation done", status: "idle", isLead: true },
    ],
  },
  {
    id: "4", name: "data-pipeline", description: "ETL pipeline for analytics ingestion", agentCount: 4, isRunning: true, lastRun: "Just now", workspace: "~/projects/pipeline",
    agents: [
      { name: "Orchestrator", role: "Lead Coordinator", task: "Managing pipeline stages", status: "active", isLead: true },
      { name: "Ingester", role: "Data Ingestion", task: "Processing CSV batch #47", status: "active" },
      { name: "Transformer", role: "Data Transform", task: "Normalizing schema v2", status: "active" },
      { name: "Tester", role: "Validation", task: "Running integrity checks", status: "waiting" },
    ],
  },
];

export const MOCK_CHAT: ChatMessage[] = [
  { id: "1", role: "user", content: "Refactor the authentication module to use JWT tokens with refresh rotation.", timestamp: "2:34 PM" },
  { id: "2", role: "agent", agentName: "Architect", content: "I'll design the JWT auth flow. The plan:\n\n1. Generate access tokens (15min expiry)\n2. Issue refresh tokens (7d expiry, stored in httpOnly cookie)\n3. Implement token rotation on refresh\n4. Add middleware for route protection\n\nStarting implementation now.", timestamp: "2:34 PM" },
  { id: "3", role: "agent", agentName: "Coder", content: "Created `src/auth/jwt.ts` with token generation and verification. Added refresh endpoint at `/api/auth/refresh`. The middleware checks the Authorization header and validates the access token.\n\n```typescript\nexport async function generateTokenPair(userId: string) {\n  const accessToken = jwt.sign({ sub: userId }, SECRET, { expiresIn: '15m' });\n  const refreshToken = jwt.sign({ sub: userId, type: 'refresh' }, SECRET, { expiresIn: '7d' });\n  return { accessToken, refreshToken };\n}\n```", timestamp: "2:35 PM" },
  { id: "4", role: "user", content: "Add rate limiting to the refresh endpoint.", timestamp: "2:36 PM" },
  { id: "5", role: "agent", agentName: "Coder", content: "Added rate limiting middleware using a sliding window counter. The refresh endpoint now allows maximum 10 requests per minute per IP address. Implemented using an in-memory store with automatic cleanup.", timestamp: "2:36 PM" },
];

export const MOCK_DIFFS: DiffFile[] = [
  {
    filename: "src/auth/jwt.ts",
    agent: "Coder",
    status: "pending",
    additions: 42,
    deletions: 8,
    hunks: [
      {
        header: "@@ -1,8 +1,42 @@",
        lines: [
          { type: "context", content: "import jwt from 'jsonwebtoken';" },
          { type: "remove", content: "const SECRET = process.env.SECRET;" },
          { type: "add", content: "const ACCESS_SECRET = process.env.JWT_ACCESS_SECRET;" },
          { type: "add", content: "const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET;" },
          { type: "add", content: "" },
          { type: "add", content: "export async function generateTokenPair(userId: string) {" },
          { type: "add", content: "  const accessToken = jwt.sign({ sub: userId }, ACCESS_SECRET, { expiresIn: '15m' });" },
          { type: "add", content: "  const refreshToken = jwt.sign({ sub: userId, type: 'refresh' }, REFRESH_SECRET, { expiresIn: '7d' });" },
          { type: "add", content: "  return { accessToken, refreshToken };" },
          { type: "add", content: "}" },
          { type: "context", content: "" },
          { type: "context", content: "export function verifyAccessToken(token: string) {" },
        ],
      },
    ],
  },
  {
    filename: "src/middleware/rateLimit.ts",
    agent: "Coder",
    status: "approved",
    additions: 28,
    deletions: 0,
    hunks: [
      {
        header: "@@ -0,0 +1,28 @@",
        lines: [
          { type: "add", content: "interface RateLimitEntry {" },
          { type: "add", content: "  count: number;" },
          { type: "add", content: "  resetAt: number;" },
          { type: "add", content: "}" },
          { type: "add", content: "" },
          { type: "add", content: "const store = new Map<string, RateLimitEntry>();" },
          { type: "add", content: "" },
          { type: "add", content: "export function rateLimit(maxRequests = 10, windowMs = 60000) {" },
          { type: "add", content: "  return (req, res, next) => {" },
          { type: "add", content: "    const key = req.ip;" },
          { type: "add", content: "    const now = Date.now();" },
          { type: "add", content: "    // ... sliding window logic" },
          { type: "add", content: "  };" },
          { type: "add", content: "}" },
        ],
      },
    ],
  },
];

export const MOCK_FILES: FileNode[] = [
  {
    name: "src",
    type: "folder",
    children: [
      {
        name: "auth",
        type: "folder",
        children: [
          { name: "jwt.ts", type: "file", language: "typescript", content: "import jwt from 'jsonwebtoken';\n\nconst ACCESS_SECRET = process.env.JWT_ACCESS_SECRET;\nconst REFRESH_SECRET = process.env.JWT_REFRESH_SECRET;\n\nexport async function generateTokenPair(userId: string) {\n  const accessToken = jwt.sign(\n    { sub: userId },\n    ACCESS_SECRET,\n    { expiresIn: '15m' }\n  );\n  const refreshToken = jwt.sign(\n    { sub: userId, type: 'refresh' },\n    REFRESH_SECRET,\n    { expiresIn: '7d' }\n  );\n  return { accessToken, refreshToken };\n}\n\nexport function verifyAccessToken(token: string) {\n  return jwt.verify(token, ACCESS_SECRET);\n}" },
          { name: "middleware.ts", type: "file", language: "typescript", content: "import { verifyAccessToken } from './jwt';\n\nexport function authMiddleware(req, res, next) {\n  const token = req.headers.authorization?.split(' ')[1];\n  if (!token) return res.status(401).json({ error: 'Unauthorized' });\n  try {\n    req.user = verifyAccessToken(token);\n    next();\n  } catch {\n    res.status(401).json({ error: 'Invalid token' });\n  }\n}" },
        ],
      },
      {
        name: "middleware",
        type: "folder",
        children: [
          { name: "rateLimit.ts", type: "file", language: "typescript", content: "const store = new Map();\n\nexport function rateLimit(max = 10, windowMs = 60000) {\n  return (req, res, next) => {\n    const key = req.ip;\n    const now = Date.now();\n    const entry = store.get(key);\n    if (!entry || now > entry.resetAt) {\n      store.set(key, { count: 1, resetAt: now + windowMs });\n      return next();\n    }\n    if (entry.count >= max) {\n      return res.status(429).json({ error: 'Too many requests' });\n    }\n    entry.count++;\n    next();\n  };\n}" },
        ],
      },
      { name: "index.ts", type: "file", language: "typescript", content: "import express from 'express';\nimport { authRouter } from './auth/routes';\n\nconst app = express();\napp.use('/api/auth', authRouter);\napp.listen(3000);" },
    ],
  },
  { name: "package.json", type: "file", language: "json", content: '{\n  "name": "auth-service",\n  "version": "1.0.0"\n}' },
  { name: "tsconfig.json", type: "file", language: "json", content: '{\n  "compilerOptions": {\n    "target": "ES2022",\n    "module": "commonjs",\n    "strict": true\n  }\n}' },
];

export const MOCK_TESTS: TestResult[] = [
  { id: "1", command: "npm test -- auth/jwt.test.ts", agent: "Tester", status: "passed", timestamp: "2:37 PM", duration: "1.2s", output: "PASS src/auth/jwt.test.ts\n  ✓ generateTokenPair returns valid tokens (12ms)\n  ✓ verifyAccessToken rejects expired tokens (8ms)\n  ✓ refresh token rotation invalidates old token (15ms)\n\nTest Suites: 1 passed, 1 total\nTests:       3 passed, 3 total" },
  { id: "2", command: "npm test -- middleware/rateLimit.test.ts", agent: "Tester", status: "failed", timestamp: "2:38 PM", duration: "0.8s", output: "FAIL src/middleware/rateLimit.test.ts\n  ✓ allows requests under limit (5ms)\n  ✗ blocks requests over limit (12ms)\n    Expected: 429\n    Received: 200\n  ✓ resets after window expires (22ms)\n\nTest Suites: 1 failed, 1 total\nTests:       1 failed, 2 passed, 3 total" },
  { id: "3", command: "npm run lint", agent: "Reviewer", status: "passed", timestamp: "2:39 PM", duration: "3.1s", output: "✨ No lint errors found." },
];

export const MOCK_TIMELINE: TimelineEvent[] = [
  { id: "1", type: "message", title: "User requested JWT refactor", timestamp: "2:34 PM" },
  { id: "2", type: "task", title: "Architect planned auth flow", agent: "Architect", timestamp: "2:34 PM", detail: "Designed token rotation strategy" },
  { id: "3", type: "diff", title: "Created src/auth/jwt.ts", agent: "Coder", timestamp: "2:35 PM", detail: "+42 -8 lines" },
  { id: "4", type: "diff", title: "Created src/middleware/rateLimit.ts", agent: "Coder", timestamp: "2:35 PM", detail: "+28 lines" },
  { id: "5", type: "test", title: "Ran jwt.test.ts", agent: "Tester", timestamp: "2:37 PM", detail: "3/3 passed" },
  { id: "6", type: "test", title: "Ran rateLimit.test.ts", agent: "Tester", timestamp: "2:38 PM", detail: "1 failed" },
  { id: "7", type: "status", title: "Run paused — test failure", timestamp: "2:38 PM", detail: "Awaiting user decision" },
];
