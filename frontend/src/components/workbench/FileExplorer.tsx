import { useState } from "react";
import { MOCK_FILES, FileNode } from "@/lib/mock-data";
import { cn } from "@/lib/utils";
import { ChevronRight, File, Folder } from "lucide-react";

function TreeNode({ node, depth = 0, onSelect, selected }: {
  node: FileNode;
  depth?: number;
  onSelect: (node: FileNode) => void;
  selected?: string;
}) {
  const [open, setOpen] = useState(depth < 2);

  if (node.type === "folder") {
    return (
      <div>
        <button
          onClick={() => setOpen(!open)}
          className="flex items-center gap-1.5 w-full px-2 py-1 text-sm text-muted-foreground hover:text-foreground hover:bg-accent/50 rounded transition-colors"
          style={{ paddingLeft: `${depth * 12 + 8}px` }}
        >
          <ChevronRight className={cn("w-3 h-3 transition-transform", open && "rotate-90")} />
          <Folder className="w-3.5 h-3.5 opacity-60" />
          <span className="truncate">{node.name}</span>
        </button>
        {open && node.children?.map((child) => (
          <TreeNode key={child.name} node={child} depth={depth + 1} onSelect={onSelect} selected={selected} />
        ))}
      </div>
    );
  }

  return (
    <button
      onClick={() => onSelect(node)}
      className={cn(
        "flex items-center gap-1.5 w-full px-2 py-1 text-sm rounded transition-colors",
        selected === node.name
          ? "bg-accent text-foreground"
          : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
      )}
      style={{ paddingLeft: `${depth * 12 + 20}px` }}
    >
      <File className="w-3.5 h-3.5 opacity-60" />
      <span className="truncate font-mono text-xs">{node.name}</span>
    </button>
  );
}

export function FileExplorer() {
  const [selectedFile, setSelectedFile] = useState<FileNode | null>(null);

  return (
    <div className="flex h-full">
      {/* Tree */}
      <div className="w-[260px] border-r border-border overflow-y-auto scrollbar-thin py-2">
        {MOCK_FILES.map((node) => (
          <TreeNode
            key={node.name}
            node={node}
            onSelect={setSelectedFile}
            selected={selectedFile?.name}
          />
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto scrollbar-thin">
        {selectedFile?.content ? (
          <div className="p-0">
            <div className="px-4 py-2.5 border-b border-border bg-card">
              <span className="text-xs font-mono text-muted-foreground">{selectedFile.name}</span>
            </div>
            <pre className="p-4 text-xs font-mono leading-6 text-foreground whitespace-pre-wrap">
              {selectedFile.content}
            </pre>
          </div>
        ) : (
          <div className="flex items-center justify-center h-full text-sm text-muted-foreground">
            Select a file to preview
          </div>
        )}
      </div>
    </div>
  );
}
