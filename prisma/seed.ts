import { PrismaClient } from '../generated/prisma';

const prisma = new PrismaClient();

async function main() {
  // Get or create the first user
  let user = await prisma.user.findFirst();
  if (!user) {
    user = await prisma.user.create({
      data: { name: 'Default User', email: 'user@local' },
    });
    console.log('Created user:', user.id);
  } else {
    console.log('Using existing user:', user.id);
  }

  // ─── Project 1: api-gateway ───────────────────────────────────────────────
  const existingApiGateway = await prisma.project.findFirst({
    where: { name: 'api-gateway' },
  });

  if (existingApiGateway) {
    console.log('Project "api-gateway" already exists, skipping.');
  } else {
    console.log('Creating project "api-gateway"...');

    const apiGateway = await prisma.project.create({
      data: {
        name: 'api-gateway',
        description:
          'High-performance API gateway with rate limiting, caching, and auth middleware',
        folderPath: '~/projects/api-gateway',
        workspaceStatus: 'connected',
        userId: user.id,
      },
    });

    // Agents
    const agArchitect = await prisma.agent.create({
      data: {
        projectId: apiGateway.id,
        name: 'Architect',
        role: 'Lead Architect',
        provider: 'anthropic',
        model: 'claude-opus-4-6',
        systemPrompt:
          'You are the Lead Architect. Design scalable, secure, and maintainable system architectures.',
        color: '#8b5cf6',
        positionX: 100,
        positionY: 100,
      },
    });

    const agBackend = await prisma.agent.create({
      data: {
        projectId: apiGateway.id,
        name: 'Backend',
        role: 'Backend Engineer',
        provider: 'anthropic',
        model: 'claude-sonnet-4-6',
        systemPrompt:
          'You are a Backend Engineer. Implement robust server-side logic, APIs, and data layers.',
        color: '#06b6d4',
        positionX: 300,
        positionY: 100,
      },
    });

    const agSecurity = await prisma.agent.create({
      data: {
        projectId: apiGateway.id,
        name: 'Security',
        role: 'Security Engineer',
        provider: 'openai',
        model: 'gpt-4o',
        systemPrompt:
          'You are a Security Engineer. Identify vulnerabilities and implement security best practices.',
        color: '#ef4444',
        positionX: 500,
        positionY: 100,
      },
    });

    const agTester = await prisma.agent.create({
      data: {
        projectId: apiGateway.id,
        name: 'Tester',
        role: 'QA Engineer',
        provider: 'openai',
        model: 'gpt-4o-mini',
        systemPrompt:
          'You are a QA Engineer. Write comprehensive tests and validate functionality.',
        color: '#f59e0b',
        positionX: 700,
        positionY: 100,
      },
    });

    const agDevOps = await prisma.agent.create({
      data: {
        projectId: apiGateway.id,
        name: 'DevOps',
        role: 'DevOps Engineer',
        provider: 'anthropic',
        model: 'claude-haiku-4-5-20251001',
        systemPrompt:
          'You are a DevOps Engineer. Manage CI/CD pipelines, infrastructure, and deployments.',
        color: '#10b981',
        positionX: 900,
        positionY: 100,
      },
    });

    // ── Run 1: Add JWT middleware ──────────────────────────────────────────
    const run1StartedAt = new Date('2026-03-20T10:00:00Z');
    const run1CompletedAt = new Date('2026-03-20T10:42:00Z');

    const run1 = await prisma.orchestrationRun.create({
      data: {
        projectId: apiGateway.id,
        coordinatorAgentId: agArchitect.id,
        title: 'Add JWT middleware',
        prompt: 'Add JWT authentication middleware to all protected routes',
        status: 'completed',
        phase: 'completed',
        agentCount: 5,
        summary:
          'Successfully implemented JWT authentication middleware. All protected routes now require a valid Bearer token. Tests pass.',
        startedAt: run1StartedAt,
        completedAt: run1CompletedAt,
      },
    });

    // Sessions for Run 1
    const run1SessionArchitect = await prisma.agentSession.create({
      data: {
        runId: run1.id,
        agentId: agArchitect.id,
        role: 'coordinator',
        workspacePath: '~/projects/api-gateway',
        branchName: 'feat/jwt-middleware',
        baseRevision: 'abc1234',
        latestTask: 'Design JWT middleware architecture',
        status: 'completed',
        completedAt: run1CompletedAt,
      },
    });

    const run1SessionBackend = await prisma.agentSession.create({
      data: {
        runId: run1.id,
        agentId: agBackend.id,
        role: 'implementer',
        workspacePath: '~/projects/api-gateway',
        branchName: 'feat/jwt-middleware',
        baseRevision: 'abc1234',
        latestTask: 'Implement JWT validation logic',
        status: 'completed',
        completedAt: run1CompletedAt,
      },
    });

    // RunEvents for Run 1 (6 events: message, task, diff, test, test, status)
    await prisma.runEvent.create({
      data: {
        runId: run1.id,
        agentId: agArchitect.id,
        sessionId: run1SessionArchitect.id,
        type: 'message',
        title: 'Architect planning',
        content: "I'll design the JWT middleware flow...",
        payload: JSON.stringify({
          role: 'agent',
          agentName: 'Architect',
          content:
            "I'll design the JWT middleware flow. We need to extract the Bearer token from the Authorization header, verify it against the JWT_SECRET, and attach the decoded user payload to req.user before passing to the next handler. Protected routes will be grouped under a router that uses this middleware.",
          title: 'Architect planning',
        }),
        createdAt: new Date('2026-03-20T10:02:00Z'),
      },
    });

    await prisma.runEvent.create({
      data: {
        runId: run1.id,
        agentId: agBackend.id,
        sessionId: run1SessionBackend.id,
        type: 'task',
        title: 'Implement JWT validation',
        payload: JSON.stringify({
          agentName: 'Backend',
          title: 'Implement JWT validation',
          detail: 'Creating middleware with token verification',
        }),
        createdAt: new Date('2026-03-20T10:08:00Z'),
      },
    });

    await prisma.runEvent.create({
      data: {
        runId: run1.id,
        agentId: agBackend.id,
        sessionId: run1SessionBackend.id,
        type: 'diff',
        title: 'Created middleware/auth.ts',
        payload: JSON.stringify({
          agentName: 'Backend',
          title: 'Created middleware/auth.ts',
          detail: '+52 -0 lines',
        }),
        createdAt: new Date('2026-03-20T10:15:00Z'),
      },
    });

    await prisma.runEvent.create({
      data: {
        runId: run1.id,
        agentId: agTester.id,
        type: 'test',
        title: 'Ran auth.test.ts (initial)',
        payload: JSON.stringify({
          agentName: 'Tester',
          title: 'Ran auth.test.ts (initial)',
          detail: '3/4 passed — token expiry test failed',
        }),
        createdAt: new Date('2026-03-20T10:22:00Z'),
      },
    });

    await prisma.runEvent.create({
      data: {
        runId: run1.id,
        agentId: agTester.id,
        type: 'test',
        title: 'Ran auth.test.ts (fixed)',
        payload: JSON.stringify({
          agentName: 'Tester',
          title: 'Ran auth.test.ts (fixed)',
          detail: '4/4 passed',
        }),
        createdAt: new Date('2026-03-20T10:35:00Z'),
      },
    });

    await prisma.runEvent.create({
      data: {
        runId: run1.id,
        type: 'status',
        title: 'Run completed',
        payload: JSON.stringify({
          title: 'Run completed',
          detail: 'All changes ready for review',
        }),
        createdAt: new Date('2026-03-20T10:42:00Z'),
      },
    });

    // FileChanges for Run 1 (3: pending, approved, promoted)
    await prisma.fileChange.create({
      data: {
        projectId: apiGateway.id,
        runId: run1.id,
        sessionId: run1SessionBackend.id,
        agentId: agBackend.id,
        filePath: 'middleware/auth.ts',
        changeType: 'created',
        status: 'pending',
        summary: 'New JWT authentication middleware',
        diffText: `@@ -0,0 +1,25 @@
+import jwt from 'jsonwebtoken';
+
+export function authMiddleware(req, res, next) {
+  const token = req.headers.authorization?.split(' ')[1];
+  if (!token) return res.status(401).json({ error: 'Unauthorized' });
+  try {
+    req.user = jwt.verify(token, process.env.JWT_SECRET);
+    next();
+  } catch {
+    res.status(401).json({ error: 'Invalid token' });
+  }
+}`,
        nextContent: `import jwt from 'jsonwebtoken';

export function authMiddleware(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
}`,
      },
    });

    await prisma.fileChange.create({
      data: {
        projectId: apiGateway.id,
        runId: run1.id,
        sessionId: run1SessionBackend.id,
        agentId: agBackend.id,
        filePath: 'middleware/rateLimit.ts',
        changeType: 'modified',
        status: 'approved',
        summary: 'Apply auth middleware to rate limiter context',
        diffText: `@@ -1,8 +1,12 @@
+import { authMiddleware } from './auth';
 import rateLimit from 'express-rate-limit';

 export const rateLimiter = rateLimit({
   windowMs: 15 * 60 * 1000,
   max: 100,
+  keyGenerator: (req) => req.user?.id ?? req.ip,
+  skip: (req) => req.path === '/health',
 });`,
        approvedAt: new Date('2026-03-20T11:00:00Z'),
      },
    });

    await prisma.fileChange.create({
      data: {
        projectId: apiGateway.id,
        runId: run1.id,
        sessionId: run1SessionBackend.id,
        agentId: agBackend.id,
        filePath: 'routes/protected.ts',
        changeType: 'modified',
        status: 'promoted',
        summary: 'Mount auth middleware on all protected route groups',
        diffText: `@@ -1,10 +1,14 @@
 import { Router } from 'express';
+import { authMiddleware } from '../middleware/auth';
 import { userRouter } from './user';
 import { adminRouter } from './admin';

 export const protectedRouter = Router();
+
+// All routes below require a valid JWT
+protectedRouter.use(authMiddleware);
+
 protectedRouter.use('/users', userRouter);
 protectedRouter.use('/admin', adminRouter);`,
        approvedAt: new Date('2026-03-20T11:05:00Z'),
        promotedAt: new Date('2026-03-20T11:10:00Z'),
      },
    });

    // TestExecutions for Run 1
    await prisma.testExecution.create({
      data: {
        projectId: apiGateway.id,
        runId: run1.id,
        sessionId: run1SessionBackend.id,
        agentId: agTester.id,
        command: 'bun test middleware/auth.test.ts',
        status: 'failed',
        exitCode: 1,
        output: `FAIL middleware/auth.test.ts
  ✓ should return 401 when no token provided (12ms)
  ✓ should return 401 for invalid token (8ms)
  ✓ should attach user to req on valid token (10ms)
  ✗ should return 401 for expired token (5ms)
    Expected: 401
    Received: 200

Tests: 3 passed, 1 failed`,
        completedAt: new Date('2026-03-20T10:22:00Z'),
      },
    });

    await prisma.testExecution.create({
      data: {
        projectId: apiGateway.id,
        runId: run1.id,
        sessionId: run1SessionBackend.id,
        agentId: agTester.id,
        command: 'bun test middleware/auth.test.ts',
        status: 'passed',
        exitCode: 0,
        output: `PASS middleware/auth.test.ts
  ✓ should return 401 when no token provided (11ms)
  ✓ should return 401 for invalid token (9ms)
  ✓ should attach user to req on valid token (10ms)
  ✓ should return 401 for expired token (7ms)

Tests: 4 passed, 0 failed`,
        completedAt: new Date('2026-03-20T10:35:00Z'),
      },
    });

    // ── Run 2: Rate limiting implementation ───────────────────────────────
    const run2StartedAt = new Date('2026-03-22T14:00:00Z');
    const run2CompletedAt = new Date('2026-03-22T15:10:00Z');

    const run2 = await prisma.orchestrationRun.create({
      data: {
        projectId: apiGateway.id,
        coordinatorAgentId: agArchitect.id,
        title: 'Rate limiting implementation',
        prompt: 'Implement sliding window rate limiting with Redis',
        status: 'completed',
        phase: 'completed',
        agentCount: 4,
        summary:
          'Implemented sliding window rate limiter backed by Redis. Both unit and integration tests pass.',
        startedAt: run2StartedAt,
        completedAt: run2CompletedAt,
      },
    });

    const run2SessionBackend = await prisma.agentSession.create({
      data: {
        runId: run2.id,
        agentId: agBackend.id,
        role: 'implementer',
        workspacePath: '~/projects/api-gateway',
        branchName: 'feat/sliding-window-rate-limit',
        baseRevision: 'def5678',
        latestTask: 'Implement sliding window algorithm with Redis',
        status: 'completed',
        completedAt: run2CompletedAt,
      },
    });

    // RunEvents for Run 2 (4 events)
    await prisma.runEvent.create({
      data: {
        runId: run2.id,
        agentId: agArchitect.id,
        type: 'message',
        title: 'Architect: Rate limiter design',
        content: 'Sliding window with Redis sorted sets is the way to go...',
        payload: JSON.stringify({
          role: 'agent',
          agentName: 'Architect',
          content:
            'Sliding window with Redis sorted sets is the optimal approach. We store timestamps as scores, prune entries older than the window, and count remaining entries to enforce the limit. This avoids the burstiness of fixed-window counters.',
          title: 'Architect: Rate limiter design',
        }),
        createdAt: new Date('2026-03-22T14:05:00Z'),
      },
    });

    await prisma.runEvent.create({
      data: {
        runId: run2.id,
        agentId: agBackend.id,
        sessionId: run2SessionBackend.id,
        type: 'task',
        title: 'Implement sliding window rate limiter',
        payload: JSON.stringify({
          agentName: 'Backend',
          title: 'Implement sliding window rate limiter',
          detail: 'Using Redis ZADD/ZREMRANGEBYSCORE/ZCARD pipeline',
        }),
        createdAt: new Date('2026-03-22T14:12:00Z'),
      },
    });

    await prisma.runEvent.create({
      data: {
        runId: run2.id,
        agentId: agBackend.id,
        sessionId: run2SessionBackend.id,
        type: 'diff',
        title: 'Created lib/slidingWindowLimiter.ts',
        payload: JSON.stringify({
          agentName: 'Backend',
          title: 'Created lib/slidingWindowLimiter.ts',
          detail: '+68 -0 lines',
        }),
        createdAt: new Date('2026-03-22T14:30:00Z'),
      },
    });

    await prisma.runEvent.create({
      data: {
        runId: run2.id,
        type: 'status',
        title: 'Run completed',
        payload: JSON.stringify({
          title: 'Run completed',
          detail: 'All changes ready for review',
        }),
        createdAt: new Date('2026-03-22T15:10:00Z'),
      },
    });

    // FileChanges for Run 2 (2: both approved)
    await prisma.fileChange.create({
      data: {
        projectId: apiGateway.id,
        runId: run2.id,
        sessionId: run2SessionBackend.id,
        agentId: agBackend.id,
        filePath: 'lib/slidingWindowLimiter.ts',
        changeType: 'created',
        status: 'approved',
        summary: 'Sliding window rate limiter using Redis sorted sets',
        diffText: `@@ -0,0 +1,35 @@
+import { createClient } from 'redis';
+
+const redis = createClient({ url: process.env.REDIS_URL });
+await redis.connect();
+
+export async function slidingWindowLimit(
+  key: string,
+  limit: number,
+  windowMs: number
+): Promise<{ allowed: boolean; remaining: number }> {
+  const now = Date.now();
+  const windowStart = now - windowMs;
+
+  const pipeline = redis.multi();
+  pipeline.zRemRangeByScore(key, '-inf', windowStart.toString());
+  pipeline.zAdd(key, { score: now, value: \`\${now}-\${Math.random()}\` });
+  pipeline.zCard(key);
+  pipeline.expire(key, Math.ceil(windowMs / 1000));
+
+  const results = await pipeline.exec();
+  const count = results[2] as number;
+
+  return {
+    allowed: count <= limit,
+    remaining: Math.max(0, limit - count),
+  };
+}`,
        approvedAt: new Date('2026-03-22T15:20:00Z'),
      },
    });

    await prisma.fileChange.create({
      data: {
        projectId: apiGateway.id,
        runId: run2.id,
        sessionId: run2SessionBackend.id,
        agentId: agBackend.id,
        filePath: 'middleware/rateLimit.ts',
        changeType: 'modified',
        status: 'approved',
        summary: 'Replace fixed-window limiter with sliding window implementation',
        diffText: `@@ -1,8 +1,14 @@
-import rateLimit from 'express-rate-limit';
+import { Request, Response, NextFunction } from 'express';
+import { slidingWindowLimit } from '../lib/slidingWindowLimiter';

-export const rateLimiter = rateLimit({
-  windowMs: 15 * 60 * 1000,
-  max: 100,
-  keyGenerator: (req) => req.user?.id ?? req.ip,
-  skip: (req) => req.path === '/health',
-});
+export async function rateLimiter(req: Request, res: Response, next: NextFunction) {
+  if (req.path === '/health') return next();
+  const key = \`rl:\${req.user?.id ?? req.ip}\`;
+  const { allowed, remaining } = await slidingWindowLimit(key, 100, 15 * 60 * 1000);
+  res.setHeader('X-RateLimit-Remaining', remaining);
+  if (!allowed) return res.status(429).json({ error: 'Rate limit exceeded' });
+  next();
+}`,
        approvedAt: new Date('2026-03-22T15:22:00Z'),
      },
    });

    // TestExecutions for Run 2 (both passed)
    await prisma.testExecution.create({
      data: {
        projectId: apiGateway.id,
        runId: run2.id,
        sessionId: run2SessionBackend.id,
        agentId: agTester.id,
        command: 'bun test lib/slidingWindowLimiter.test.ts',
        status: 'passed',
        exitCode: 0,
        output: `PASS lib/slidingWindowLimiter.test.ts
  ✓ allows requests within limit (45ms)
  ✓ blocks requests exceeding limit (38ms)
  ✓ resets window after expiry (1002ms)
  ✓ tracks remaining count correctly (41ms)

Tests: 4 passed, 0 failed`,
        completedAt: new Date('2026-03-22T15:00:00Z'),
      },
    });

    await prisma.testExecution.create({
      data: {
        projectId: apiGateway.id,
        runId: run2.id,
        sessionId: run2SessionBackend.id,
        agentId: agTester.id,
        command: 'bun test middleware/rateLimit.test.ts',
        status: 'passed',
        exitCode: 0,
        output: `PASS middleware/rateLimit.test.ts
  ✓ should skip /health endpoint (8ms)
  ✓ should use userId as key when authenticated (12ms)
  ✓ should fall back to IP for unauthenticated requests (9ms)
  ✓ should set X-RateLimit-Remaining header (11ms)
  ✓ should return 429 when limit exceeded (14ms)

Tests: 5 passed, 0 failed`,
        completedAt: new Date('2026-03-22T15:05:00Z'),
      },
    });

    console.log('Created project "api-gateway" with all nested data.');
  }

  // ─── Project 2: data-pipeline ─────────────────────────────────────────────
  const existingDataPipeline = await prisma.project.findFirst({
    where: { name: 'data-pipeline' },
  });

  if (existingDataPipeline) {
    console.log('Project "data-pipeline" already exists, skipping.');
  } else {
    console.log('Creating project "data-pipeline"...');

    const dataPipeline = await prisma.project.create({
      data: {
        name: 'data-pipeline',
        description:
          'Real-time ETL pipeline for analytics data ingestion and transformation',
        folderPath: '~/projects/data-pipeline',
        workspaceStatus: 'connected',
        userId: user.id,
      },
    });

    // Agents (4)
    const dpOrchestrator = await prisma.agent.create({
      data: {
        projectId: dataPipeline.id,
        name: 'Orchestrator',
        role: 'Lead Coordinator',
        provider: 'anthropic',
        model: 'claude-opus-4-6',
        systemPrompt:
          'You are the Lead Coordinator. Plan and delegate data pipeline tasks across the team.',
        color: '#8b5cf6',
        positionX: 100,
        positionY: 100,
      },
    });

    const dpIngester = await prisma.agent.create({
      data: {
        projectId: dataPipeline.id,
        name: 'Ingester',
        role: 'Data Engineer',
        provider: 'openai',
        model: 'gpt-4o',
        systemPrompt:
          'You are a Data Engineer. Build ingestion pipelines that reliably load data from various sources.',
        color: '#3b82f6',
        positionX: 300,
        positionY: 100,
      },
    });

    const dpTransformer = await prisma.agent.create({
      data: {
        projectId: dataPipeline.id,
        name: 'Transformer',
        role: 'Data Architect',
        provider: 'anthropic',
        model: 'claude-sonnet-4-6',
        systemPrompt:
          'You are a Data Architect. Design and implement data transformation and schema mapping logic.',
        color: '#06b6d4',
        positionX: 500,
        positionY: 100,
      },
    });

    const dpValidator = await prisma.agent.create({
      data: {
        projectId: dataPipeline.id,
        name: 'Validator',
        role: 'QA Engineer',
        provider: 'openai',
        model: 'gpt-4o-mini',
        systemPrompt:
          'You are a QA Engineer. Validate data quality, schema correctness, and pipeline reliability.',
        color: '#f59e0b',
        positionX: 700,
        positionY: 100,
      },
    });

    // ── Run 1: CSV batch ingestion ─────────────────────────────────────────
    const dpRun1StartedAt = new Date('2026-03-25T09:00:00Z');
    const dpRun1CompletedAt = new Date('2026-03-25T09:55:00Z');

    const dpRun1 = await prisma.orchestrationRun.create({
      data: {
        projectId: dataPipeline.id,
        coordinatorAgentId: dpOrchestrator.id,
        title: 'CSV batch ingestion',
        prompt:
          'Build CSV batch ingestion with schema validation and error handling',
        status: 'completed',
        phase: 'completed',
        agentCount: 4,
        summary:
          'CSV ingestion module built with Zod schema validation and structured error reporting. Two of three test suites pass; row-level error recovery test requires a follow-up fix.',
        startedAt: dpRun1StartedAt,
        completedAt: dpRun1CompletedAt,
      },
    });

    const dpRun1SessionIngester = await prisma.agentSession.create({
      data: {
        runId: dpRun1.id,
        agentId: dpIngester.id,
        role: 'implementer',
        workspacePath: '~/projects/data-pipeline',
        branchName: 'feat/csv-batch-ingestion',
        baseRevision: 'ghi9012',
        latestTask: 'Build CSV parser with schema validation',
        status: 'completed',
        completedAt: dpRun1CompletedAt,
      },
    });

    // RunEvents for data-pipeline Run 1 (5 events)
    await prisma.runEvent.create({
      data: {
        runId: dpRun1.id,
        agentId: dpOrchestrator.id,
        type: 'message',
        title: 'Orchestrator: Ingestion plan',
        content: "We'll build a streaming CSV parser with row-level validation...",
        payload: JSON.stringify({
          role: 'agent',
          agentName: 'Orchestrator',
          content:
            "We'll build a streaming CSV parser with row-level validation. Each row is parsed against a Zod schema; validation errors are collected and written to a dead-letter file rather than aborting the whole batch. The Transformer will then normalise column names and cast types.",
          title: 'Orchestrator: Ingestion plan',
        }),
        createdAt: new Date('2026-03-25T09:05:00Z'),
      },
    });

    await prisma.runEvent.create({
      data: {
        runId: dpRun1.id,
        agentId: dpIngester.id,
        sessionId: dpRun1SessionIngester.id,
        type: 'task',
        title: 'Build CSV batch ingestion module',
        payload: JSON.stringify({
          agentName: 'Ingester',
          title: 'Build CSV batch ingestion module',
          detail: 'Streaming CSV parse with Zod schema validation and dead-letter queue',
        }),
        createdAt: new Date('2026-03-25T09:10:00Z'),
      },
    });

    await prisma.runEvent.create({
      data: {
        runId: dpRun1.id,
        agentId: dpIngester.id,
        sessionId: dpRun1SessionIngester.id,
        type: 'diff',
        title: 'Created ingestion/csvBatchIngestor.ts',
        payload: JSON.stringify({
          agentName: 'Ingester',
          title: 'Created ingestion/csvBatchIngestor.ts',
          detail: '+89 -0 lines',
        }),
        createdAt: new Date('2026-03-25T09:28:00Z'),
      },
    });

    await prisma.runEvent.create({
      data: {
        runId: dpRun1.id,
        agentId: dpValidator.id,
        type: 'test',
        title: 'Ran csvBatchIngestor.test.ts',
        payload: JSON.stringify({
          agentName: 'Validator',
          title: 'Ran csvBatchIngestor.test.ts',
          detail: '6/8 passed — row-level error recovery tests failed',
        }),
        createdAt: new Date('2026-03-25T09:45:00Z'),
      },
    });

    await prisma.runEvent.create({
      data: {
        runId: dpRun1.id,
        type: 'status',
        title: 'Run completed',
        payload: JSON.stringify({
          title: 'Run completed',
          detail: 'All changes ready for review',
        }),
        createdAt: new Date('2026-03-25T09:55:00Z'),
      },
    });

    // FileChanges for data-pipeline Run 1 (1 pending, 1 approved)
    await prisma.fileChange.create({
      data: {
        projectId: dataPipeline.id,
        runId: dpRun1.id,
        sessionId: dpRun1SessionIngester.id,
        agentId: dpIngester.id,
        filePath: 'ingestion/csvBatchIngestor.ts',
        changeType: 'created',
        status: 'pending',
        summary: 'Streaming CSV ingestor with Zod schema validation',
        diffText: `@@ -0,0 +1,40 @@
+import fs from 'fs';
+import { parse } from 'csv-parse';
+import { z } from 'zod';
+
+const RowSchema = z.object({
+  id: z.string().uuid(),
+  event: z.string().min(1),
+  timestamp: z.string().datetime(),
+  userId: z.string(),
+  properties: z.string().optional(),
+});
+
+export type IngestResult = {
+  processed: number;
+  failed: number;
+  errors: Array<{ row: number; message: string }>;
+};
+
+export async function ingestCsv(filePath: string): Promise<IngestResult> {
+  const result: IngestResult = { processed: 0, failed: 0, errors: [] };
+  const parser = fs.createReadStream(filePath).pipe(
+    parse({ columns: true, trim: true })
+  );
+  let rowIndex = 0;
+  for await (const row of parser) {
+    rowIndex++;
+    const parsed = RowSchema.safeParse(row);
+    if (!parsed.success) {
+      result.failed++;
+      result.errors.push({ row: rowIndex, message: parsed.error.message });
+      continue;
+    }
+    // TODO: write to database
+    result.processed++;
+  }
+  return result;
+}`,
        nextContent: `import fs from 'fs';
import { parse } from 'csv-parse';
import { z } from 'zod';

const RowSchema = z.object({
  id: z.string().uuid(),
  event: z.string().min(1),
  timestamp: z.string().datetime(),
  userId: z.string(),
  properties: z.string().optional(),
});

export type IngestResult = {
  processed: number;
  failed: number;
  errors: Array<{ row: number; message: string }>;
};

export async function ingestCsv(filePath: string): Promise<IngestResult> {
  const result: IngestResult = { processed: 0, failed: 0, errors: [] };
  const parser = fs.createReadStream(filePath).pipe(
    parse({ columns: true, trim: true })
  );
  let rowIndex = 0;
  for await (const row of parser) {
    rowIndex++;
    const parsed = RowSchema.safeParse(row);
    if (!parsed.success) {
      result.failed++;
      result.errors.push({ row: rowIndex, message: parsed.error.message });
      continue;
    }
    result.processed++;
  }
  return result;
}`,
      },
    });

    await prisma.fileChange.create({
      data: {
        projectId: dataPipeline.id,
        runId: dpRun1.id,
        sessionId: dpRun1SessionIngester.id,
        agentId: dpTransformer.id,
        filePath: 'transform/normaliseColumns.ts',
        changeType: 'created',
        status: 'approved',
        summary: 'Column name normalisation and type casting for ingested rows',
        diffText: `@@ -0,0 +1,22 @@
+export function normaliseColumns(row: Record<string, string>): Record<string, unknown> {
+  const out: Record<string, unknown> = {};
+  for (const [key, value] of Object.entries(row)) {
+    const normKey = key
+      .toLowerCase()
+      .replace(/\\s+/g, '_')
+      .replace(/[^a-z0-9_]/g, '');
+    // Attempt numeric cast
+    const num = Number(value);
+    if (!Number.isNaN(num) && value.trim() !== '') {
+      out[normKey] = num;
+    } else if (value === 'true' || value === 'false') {
+      out[normKey] = value === 'true';
+    } else {
+      out[normKey] = value;
+    }
+  }
+  return out;
+}`,
        approvedAt: new Date('2026-03-25T10:10:00Z'),
      },
    });

    // TestExecutions for data-pipeline Run 1 (2 passed, 1 failed)
    await prisma.testExecution.create({
      data: {
        projectId: dataPipeline.id,
        runId: dpRun1.id,
        sessionId: dpRun1SessionIngester.id,
        agentId: dpValidator.id,
        command: 'bun test ingestion/csvBatchIngestor.test.ts',
        status: 'failed',
        exitCode: 1,
        output: `FAIL ingestion/csvBatchIngestor.test.ts
  ✓ parses valid CSV rows (22ms)
  ✓ skips rows with missing required fields (18ms)
  ✓ counts processed and failed rows correctly (20ms)
  ✓ handles empty file gracefully (14ms)
  ✓ rejects invalid UUID in id field (16ms)
  ✓ rejects malformed ISO timestamp (15ms)
  ✗ continues processing after error row (19ms)
    Expected: processed=4, failed=1
    Received: processed=0, failed=5 — parser aborted on first error
  ✗ writes error details to dead-letter array (17ms)
    AssertionError: expected errors[0].row to be 2, got undefined

Tests: 6 passed, 2 failed`,
        completedAt: new Date('2026-03-25T09:45:00Z'),
      },
    });

    await prisma.testExecution.create({
      data: {
        projectId: dataPipeline.id,
        runId: dpRun1.id,
        sessionId: dpRun1SessionIngester.id,
        agentId: dpValidator.id,
        command: 'bun test transform/normaliseColumns.test.ts',
        status: 'passed',
        exitCode: 0,
        output: `PASS transform/normaliseColumns.test.ts
  ✓ lowercases and snake_cases column names (8ms)
  ✓ casts numeric strings to numbers (6ms)
  ✓ casts boolean strings to booleans (5ms)
  ✓ preserves non-numeric string values (7ms)
  ✓ strips special characters from keys (6ms)

Tests: 5 passed, 0 failed`,
        completedAt: new Date('2026-03-25T09:50:00Z'),
      },
    });

    await prisma.testExecution.create({
      data: {
        projectId: dataPipeline.id,
        runId: dpRun1.id,
        sessionId: dpRun1SessionIngester.id,
        agentId: dpValidator.id,
        command: 'bun test ingestion/integration.test.ts',
        status: 'passed',
        exitCode: 0,
        output: `PASS ingestion/integration.test.ts
  ✓ end-to-end ingest of sample.csv produces correct row count (134ms)
  ✓ normalised output matches expected schema (98ms)
  ✓ ingestor + transformer pipeline completes without error (112ms)

Tests: 3 passed, 0 failed`,
        completedAt: new Date('2026-03-25T09:52:00Z'),
      },
    });

    console.log('Created project "data-pipeline" with all nested data.');
  }

  console.log('\nSeed completed successfully.');
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
