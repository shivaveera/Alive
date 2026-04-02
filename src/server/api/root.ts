import { projectRouter } from "~/server/api/routers/project";
import { agentRouter } from "~/server/api/routers/agent";
import { conversationRouter } from "~/server/api/routers/conversation";
import { providerRouter } from "~/server/api/routers/provider";
import { featureRouter } from "~/server/api/routers/feature";
import { artifactRouter } from "~/server/api/routers/artifact";
import { healthRouter } from "~/server/api/routers/health";
import { taskRouter } from "~/server/api/routers/task";
import { workspaceRouter } from "~/server/api/routers/workspace";
import { runRouter } from "~/server/api/routers/run";
import { createCallerFactory, createTRPCRouter } from "~/server/api/trpc";

export const appRouter = createTRPCRouter({
  project: projectRouter,
  agent: agentRouter,
  conversation: conversationRouter,
  provider: providerRouter,
  feature: featureRouter,
  artifact: artifactRouter,
  health: healthRouter,
  task: taskRouter,
  workspace: workspaceRouter,
  run: runRouter,
});

export type AppRouter = typeof appRouter;

export const createCaller = createCallerFactory(appRouter);
