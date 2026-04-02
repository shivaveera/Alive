import type { PrismaClient } from "../../../generated/prisma";
import { parseArtifactsFromMessage, type ParsedArtifact } from "./artifactParser";

export async function saveArtifactsFromMessage(
  db: PrismaClient,
  projectId: string,
  agentId: string,
  messageId: string,
  messageContent: string,
): Promise<number> {
  const artifacts = parseArtifactsFromMessage(messageContent);
  let saved = 0;

  for (const artifact of artifacts) {
    await db.agentArtifact.upsert({
      where: { projectId_filePath: { projectId, filePath: artifact.filePath } },
      update: {
        content: artifact.content,
        language: artifact.language,
        agentId,
        messageId,
        version: { increment: 1 },
      },
      create: {
        projectId,
        agentId,
        messageId,
        filePath: artifact.filePath,
        fileName: artifact.fileName,
        content: artifact.content,
        language: artifact.language,
      },
    });
    saved++;
  }

  return saved;
}

export async function getProjectArtifacts(db: PrismaClient, projectId: string) {
  return db.agentArtifact.findMany({
    where: { projectId },
    orderBy: { filePath: "asc" },
    include: { agent: { select: { name: true, color: true } } },
  });
}

export async function updateArtifactContent(
  db: PrismaClient,
  artifactId: string,
  content: string,
) {
  return db.agentArtifact.update({
    where: { id: artifactId },
    data: { content, version: { increment: 1 } },
  });
}
