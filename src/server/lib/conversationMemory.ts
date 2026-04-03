import type { PrismaClient } from "../../../generated/prisma";

export const MAIN_CONVERSATION_TITLE = "Main";
export const MAIN_CONVERSATION_TYPE = "user-agents";

const MAX_CONTEXT_TOKENS = 250_000;
const RECENT_MESSAGE_LIMIT = 50;
const MAX_SUMMARY_CHARS = 120_000;
const MAX_SUMMARY_EXCERPT_CHARS = 220;
const MAX_SUMMARY_MESSAGE_LINES = 200;
const mainConversationLocks = new Map<string, Promise<{ id: string }>>();

type ConversationMessageRecord = {
  id: string;
  senderType: string;
  role: string;
  content: string;
  createdAt: Date;
  senderAgent: { id: string; name: string | null; role: string | null } | null;
  targetAgent: { id: string; name: string | null; role: string | null } | null;
};

export interface ConversationPromptContext {
  summary: string | null;
  summaryMessageCount: number;
  summaryUpdatedAt: Date | null;
  messages: ConversationMessageRecord[];
}

export interface ConversationPromptMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export async function ensureMainConversation(
  db: PrismaClient,
  projectId: string,
) {
  const existingLock = mainConversationLocks.get(projectId);
  if (existingLock) {
    return existingLock;
  }

  const creation = (async () => {
    const existing = await db.conversation.findFirst({
      where: {
        projectId,
        title: MAIN_CONVERSATION_TITLE,
        type: MAIN_CONVERSATION_TYPE,
      },
      select: { id: true },
    });

    if (existing) {
      return existing;
    }

    return db.conversation.create({
      data: {
        projectId,
        title: MAIN_CONVERSATION_TITLE,
        type: MAIN_CONVERSATION_TYPE,
      },
      select: { id: true },
    });
  })();

  mainConversationLocks.set(projectId, creation);

  try {
    return await creation;
  } finally {
    mainConversationLocks.delete(projectId);
  }
}

export async function loadConversationPromptContext(
  db: PrismaClient,
  conversationId: string,
): Promise<ConversationPromptContext> {
  const snapshot = await loadConversationSnapshot(db, conversationId);
  const compacted = await compactConversationSnapshotIfNeeded(
    db,
    snapshot,
    conversationId,
  );

  if (compacted.compacted) {
    return compacted.context;
  }

  return snapshot;
}

export function buildConversationPromptMessages(
  context: ConversationPromptContext,
  agentId: string,
) {
  const messages: ConversationPromptMessage[] = [];

  if (context.summary?.trim()) {
    const compactedCount = context.summaryMessageCount > 0
      ? `Older context compacted from approximately ${context.summaryMessageCount} message(s).`
      : "Older context compacted.";

    messages.push({
      role: "system",
      content: [
        "CONVERSATION MEMORY",
        compactedCount,
        context.summaryUpdatedAt
          ? `Last updated: ${context.summaryUpdatedAt.toISOString()}`
          : null,
        "",
        context.summary.trim(),
      ]
        .filter(Boolean)
        .join("\n"),
    });
  }

  for (const message of context.messages) {
    if (message.senderType === "system") {
      continue;
    }

    if (message.senderType === "user" || message.role === "user") {
      messages.push({
        role: "user",
        content: message.content,
      });
      continue;
    }

    const senderLabel =
      message.senderAgent?.id === agentId
        ? "You"
        : message.senderAgent?.name ?? "Another agent";

    const targetLabel = message.targetAgent?.name ? ` -> ${message.targetAgent.name}` : "";

    messages.push({
      role: "assistant",
      content: `[${senderLabel}${targetLabel} said]: ${message.content}`,
    });
  }

  return messages;
}

async function loadConversationSnapshot(
  db: PrismaClient,
  conversationId: string,
): Promise<ConversationPromptContext> {
  const conversation = await db.conversation.findUniqueOrThrow({
    where: { id: conversationId },
    select: {
      summary: true,
      summaryUpdatedAt: true,
      summaryMessageCount: true,
      messages: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          senderType: true,
          role: true,
          content: true,
          createdAt: true,
          senderAgent: {
            select: {
              id: true,
              name: true,
              role: true,
            },
          },
          targetAgent: {
            select: {
              id: true,
              name: true,
              role: true,
            },
          },
        },
      },
    },
  });

  return {
    summary: conversation.summary,
    summaryUpdatedAt: conversation.summaryUpdatedAt,
    summaryMessageCount: conversation.summaryMessageCount,
    messages: stripSystemMessages(conversation.messages),
  };
}

function stripSystemMessages(messages: ConversationMessageRecord[]) {
  return messages.filter((message) => message.senderType !== "system");
}

async function compactConversationSnapshotIfNeeded(
  db: PrismaClient,
  context: ConversationPromptContext,
  conversationId?: string,
): Promise<{
  compacted: boolean;
  context: ConversationPromptContext;
}> {
  const totalChars = calculateTotalChars(context.summary, context.messages);
  const approxTokens = approximateTokens(totalChars);

  if (approxTokens <= MAX_CONTEXT_TOKENS) {
    return { compacted: false, context };
  }

  const recentMessages = context.messages.slice(-RECENT_MESSAGE_LIMIT);
  const olderMessages = context.messages.slice(
    0,
    Math.max(0, context.messages.length - recentMessages.length),
  );

  if (olderMessages.length === 0) {
    return {
      compacted: false,
      context,
    };
  }

  const nextSummary = buildCompactSummary(context.summary, olderMessages);
  const nextSummaryMessageCount =
    context.summaryMessageCount + olderMessages.length;

  if (!conversationId) {
    return {
      compacted: true,
      context: {
        ...context,
        summary: nextSummary,
        summaryUpdatedAt: new Date(),
        summaryMessageCount: nextSummaryMessageCount,
        messages: recentMessages,
      },
    };
  }

  const updated = await db.conversation.update({
    where: { id: conversationId },
    data: {
      summary: nextSummary,
      summaryUpdatedAt: new Date(),
      summaryMessageCount: nextSummaryMessageCount,
    },
    select: {
      summary: true,
      summaryUpdatedAt: true,
      summaryMessageCount: true,
    },
  });

  await db.message.create({
    data: {
      conversationId,
      senderType: "system",
      role: "system",
      content: buildCompactionMarker(olderMessages.length, recentMessages.length),
      metadata: JSON.stringify({
        type: "conversation-compaction",
        compactedMessages: olderMessages.length,
        recentMessages: recentMessages.length,
      }),
    },
  });

  return {
    compacted: true,
    context: {
      summary: updated.summary,
      summaryUpdatedAt: updated.summaryUpdatedAt,
      summaryMessageCount: updated.summaryMessageCount,
      messages: recentMessages,
    },
  };
}

function buildCompactSummary(
  existingSummary: string | null,
  olderMessages: ConversationMessageRecord[],
) {
  const sections: string[] = [];

  if (existingSummary?.trim()) {
    sections.push(existingSummary.trim());
  }

  if (olderMessages.length > 0) {
    sections.push(formatCompactedMessages(olderMessages));
  }

  const merged = sections.join("\n\n");
  if (merged.length <= MAX_SUMMARY_CHARS) {
    return merged;
  }

  return merged.slice(merged.length - MAX_SUMMARY_CHARS);
}

function formatCompactedMessages(messages: ConversationMessageRecord[]) {
  const lines: string[] = [];
  const cappedMessages = messages.slice(-MAX_SUMMARY_MESSAGE_LINES);

  lines.push(`Compacted ${messages.length} message(s).`);
  for (const message of cappedMessages) {
    const speaker =
      message.senderType === "user" || message.role === "user"
        ? "User"
        : message.senderAgent?.name ?? "Agent";
    const target = message.targetAgent?.name ? ` -> ${message.targetAgent.name}` : "";
    const snippet = message.content
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_SUMMARY_EXCERPT_CHARS);

    lines.push(`- ${speaker}${target}: ${snippet}`);
  }

  if (messages.length > cappedMessages.length) {
    lines.push(`- ... and ${messages.length - cappedMessages.length} more message(s).`);
  }

  return lines.join("\n");
}

function buildCompactionMarker(compactedMessages: number, recentMessages: number) {
  return [
    "Conversation compacted.",
    `Older context summarized from ${compactedMessages} message(s).`,
    `The latest ${recentMessages} raw message(s) remain in the thread.`,
  ].join(" ");
}

function calculateTotalChars(
  summary: string | null,
  messages: ConversationMessageRecord[],
) {
  return (
    (summary?.length ?? 0) +
    messages.reduce((total, message) => total + message.content.length, 0)
  );
}

function approximateTokens(totalChars: number) {
  return Math.ceil(totalChars / 4);
}
