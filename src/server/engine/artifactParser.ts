export interface ParsedArtifact {
  filePath: string;
  fileName: string;
  content: string;
  language: string | null;
}

const LANG_EXTENSIONS: Record<string, string> = {
  typescript: "ts", tsx: "tsx", javascript: "js", jsx: "jsx",
  python: "py", rust: "rs", go: "go", sql: "sql",
  prisma: "prisma", json: "json", yaml: "yml", css: "css",
  html: "html", markdown: "md", bash: "sh", shell: "sh",
};

/**
 * Parse code blocks from agent message content into file artifacts.
 * Detects patterns:
 *   ```tsx:src/components/Button.tsx
 *   ```typescript // src/components/Button.tsx  (first line comment)
 */
export function parseArtifactsFromMessage(content: string): ParsedArtifact[] {
  const artifacts: ParsedArtifact[] = [];
  // Match fenced code blocks: ```lang:path or ```lang\n// path
  const codeBlockRegex = /```(\w+)?(?::([^\n]+))?\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  let untitledCount = 0;

  while ((match = codeBlockRegex.exec(content)) !== null) {
    const langHint = match[1] ?? "";
    const inlinePath = match[2]?.trim();
    const code = match[3] ?? "";

    let filePath: string | null = null;
    let language = langHint || null;

    // Priority 1: inline path after colon  ```tsx:src/path/file.tsx
    if (inlinePath && (inlinePath.includes("/") || inlinePath.includes("."))) {
      filePath = inlinePath;
    }

    // Priority 2: lang hint itself contains / or . (treat as path)
    if (!filePath && langHint && (langHint.includes("/") || langHint.includes("."))) {
      filePath = langHint;
      language = null;
    }

    // Priority 3: first line comment  // src/path/file.tsx
    if (!filePath) {
      const firstLine = code.split("\n")[0]?.trim() ?? "";
      const commentMatch = firstLine.match(/^(?:\/\/|#|--|\/\*)\s*(.+\.\w+)/);
      if (commentMatch?.[1] && (commentMatch[1].includes("/") || commentMatch[1].includes("."))) {
        filePath = commentMatch[1];
      }
    }

    // Priority 4: fallback — generate name from language
    if (!filePath) {
      untitledCount++;
      const ext = (language && LANG_EXTENSIONS[language]) ?? "txt";
      filePath = `untitled-${untitledCount}.${ext}`;
    }

    // Clean the path
    filePath = filePath.replace(/^[./]+/, "");
    const fileName = filePath.split("/").pop() ?? filePath;

    // Detect language from extension if not set
    if (!language) {
      const ext = fileName.split(".").pop()?.toLowerCase();
      language = Object.entries(LANG_EXTENSIONS).find(([, e]) => e === ext)?.[0] ?? ext ?? null;
    }

    // Strip the first-line path comment from content if we extracted it
    let cleanContent = code;
    const firstLine = code.split("\n")[0]?.trim() ?? "";
    if (firstLine.match(/^(?:\/\/|#|--|\/\*)\s*.+\.\w+/) && firstLine.includes(filePath.split("/").pop() ?? "")) {
      cleanContent = code.split("\n").slice(1).join("\n");
    }

    if (cleanContent.trim()) {
      artifacts.push({ filePath, fileName, content: cleanContent.trim(), language });
    }
  }

  return artifacts;
}
