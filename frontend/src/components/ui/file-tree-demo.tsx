import { FileTree } from "@/components/ui/file-tree";

const fileStructure = [
  {
    name: "src",
    type: "folder" as const,
    path: "src",
    children: [
      {
        name: "components",
        type: "folder" as const,
        path: "src/components",
        children: [
          { name: "button.tsx", type: "file" as const, path: "src/components/button.tsx", extension: "tsx" },
          { name: "card.tsx", type: "file" as const, path: "src/components/card.tsx", extension: "tsx" },
          { name: "input.tsx", type: "file" as const, path: "src/components/input.tsx", extension: "tsx" },
        ],
      },
      {
        name: "hooks",
        type: "folder" as const,
        path: "src/hooks",
        children: [
          { name: "use-theme.ts", type: "file" as const, path: "src/hooks/use-theme.ts", extension: "ts" },
          { name: "use-auth.ts", type: "file" as const, path: "src/hooks/use-auth.ts", extension: "ts" },
        ],
      },
      { name: "app.tsx", type: "file" as const, path: "src/app.tsx", extension: "tsx" },
      { name: "index.tsx", type: "file" as const, path: "src/index.tsx", extension: "tsx" },
    ],
  },
  {
    name: "public",
    type: "folder" as const,
    path: "public",
    children: [
      { name: "logo.svg", type: "file" as const, path: "public/logo.svg", extension: "svg" },
      { name: "favicon.png", type: "file" as const, path: "public/favicon.png", extension: "png" },
    ],
  },
  { name: "package.json", type: "file" as const, path: "package.json", extension: "json" },
  { name: "README.md", type: "file" as const, path: "README.md", extension: "md" },
  { name: "styles.css", type: "file" as const, path: "styles.css", extension: "css" },
];

export function FileTreeDemo() {
  return (
    <main className="flex min-h-screen items-center justify-center p-8">
      <div className="w-full max-w-xs">
        <FileTree data={fileStructure} />
      </div>
    </main>
  );
}
