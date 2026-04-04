import { NextRequest, NextResponse } from "next/server";
import * as fs from "fs/promises";
import * as path from "path";
import { db } from "~/server/db";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".ts": "application/javascript; charset=utf-8",
  ".tsx": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".webp": "image/webp",
};

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? "application/octet-stream";
}

/**
 * Serves static files from a project workspace for live preview.
 * URL: /api/preview/{projectId}/{...filePath}
 * e.g. /api/preview/abc123/index.html
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ projectId: string; filePath: string[] }> },
) {
  const { projectId, filePath: filePathSegments } = await params;

  // Look up the project's workspace folder
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: { folderPath: true, workspaceStatus: true },
  });

  if (!project?.folderPath || project.workspaceStatus !== "connected") {
    return NextResponse.json(
      { error: "Project workspace not connected" },
      { status: 404 },
    );
  }

  // Build the requested file path, defaulting to index.html
  let requestedPath = filePathSegments.join("/");
  if (!requestedPath || requestedPath === "") {
    requestedPath = "index.html";
  }

  // Resolve and validate the path is within the workspace
  const absolutePath = path.resolve(project.folderPath, requestedPath);
  if (!absolutePath.startsWith(path.resolve(project.folderPath))) {
    return NextResponse.json(
      { error: "Path traversal not allowed" },
      { status: 403 },
    );
  }

  try {
    // Check if it's a directory — try index.html inside it
    const stat = await fs.stat(absolutePath);
    if (stat.isDirectory()) {
      const indexPath = path.join(absolutePath, "index.html");
      try {
        const content = await fs.readFile(indexPath);
        return new NextResponse(content, {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
          },
        });
      } catch {
        // No index.html — return a simple directory listing
        const files = await fs.readdir(absolutePath);
        const html = `<!DOCTYPE html>
<html><head><title>Preview: ${requestedPath}/</title>
<style>body{font-family:system-ui;padding:2rem;background:#1a1a2e;color:#e0e0e0}
a{color:#64b5f6;text-decoration:none}a:hover{text-decoration:underline}
li{margin:0.3rem 0}</style></head>
<body><h2>${requestedPath}/</h2><ul>
${files.map((f) => `<li><a href="/api/preview/${projectId}/${requestedPath}/${f}">${f}</a></li>`).join("\n")}
</ul></body></html>`;
        return new NextResponse(html, {
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
        });
      }
    }

    // Serve the file
    const content = await fs.readFile(absolutePath);
    const contentType = getMimeType(absolutePath);
    return new NextResponse(content, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json(
      { error: `File not found: ${requestedPath}` },
      { status: 404 },
    );
  }
}
