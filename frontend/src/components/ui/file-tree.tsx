"use client";

import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";

export interface FileNode {
  name: string;
  type: "file" | "folder";
  path?: string;
  children?: FileNode[];
  extension?: string;
  childrenLoaded?: boolean;
}

interface FileTreeProps {
  data: FileNode[];
  className?: string;
  selectedPath?: string | null;
  loadingPaths?: Iterable<string>;
  onSelect?: (node: FileNode) => void;
  onFolderToggle?: (node: FileNode, expanded: boolean) => void;
}

interface FileItemProps {
  node: FileNode;
  depth: number;
  selectedPath?: string | null;
  loadingPaths?: Set<string>;
  onSelect?: (node: FileNode) => void;
  onFolderToggle?: (node: FileNode, expanded: boolean) => void;
}

const getFileIcon = (extension?: string) => {
  const iconMap: Record<string, { color: string; icon: string }> = {
    tsx: { color: "text-[oklch(0.65_0.18_220)]", icon: "⚛" },
    ts: { color: "text-[oklch(0.6_0.15_230)]", icon: "◆" },
    jsx: { color: "text-[oklch(0.7_0.2_200)]", icon: "⚛" },
    js: { color: "text-[oklch(0.8_0.18_90)]", icon: "◆" },
    css: { color: "text-[oklch(0.65_0.2_280)]", icon: "◈" },
    json: { color: "text-[oklch(0.75_0.15_85)]", icon: "{}" },
    md: { color: "text-muted-foreground", icon: "◊" },
    svg: { color: "text-[oklch(0.7_0.15_160)]", icon: "◐" },
    png: { color: "text-[oklch(0.65_0.12_160)]", icon: "◑" },
    default: { color: "text-muted-foreground", icon: "◇" },
  };
  return iconMap[extension || "default"] || iconMap.default;
};

function shouldExpandForSelection(node: FileNode, selectedPath?: string | null) {
  if (!selectedPath || !node.path) {
    return false;
  }

  return selectedPath === node.path || selectedPath.startsWith(`${node.path}/`);
}

function FileItem({
  node,
  depth,
  selectedPath,
  loadingPaths,
  onSelect,
  onFolderToggle,
}: FileItemProps) {
  const isFolder = node.type === "folder";
  const hasChildren = isFolder && Boolean(node.children?.length);
  const isSelected = node.path === selectedPath;
  const fileIcon = getFileIcon(node.extension);
  const isLoading = Boolean(node.path && loadingPaths?.has(node.path));
  const childrenLoaded = Boolean(node.childrenLoaded || hasChildren);
  const shouldStartOpen = shouldExpandForSelection(node, selectedPath);
  const [isOpen, setIsOpen] = useState(shouldStartOpen);

  useEffect(() => {
    if (shouldExpandForSelection(node, selectedPath)) {
      setIsOpen(true);
    }
  }, [node, selectedPath]);

  const itemPadding = `${depth * 16 + 8}px`;

  if (isFolder) {
    return (
      <div className="select-none">
        <button
          type="button"
          className={cn(
            "group relative flex w-full items-center gap-2 rounded-md px-2 py-1 text-left",
            "transition-all duration-200 ease-out hover:bg-file-tree-hover",
            isSelected && "bg-file-tree-hover ring-1 ring-border/60",
          )}
          onClick={() => {
            const nextOpen = !isOpen;
            setIsOpen(nextOpen);
            onSelect?.(node);
            if (nextOpen) {
              onFolderToggle?.(node, true);
            }
          }}
          style={{ paddingLeft: itemPadding }}
        >
          {depth > 0 && (
            <div
              className="absolute left-0 top-0 bottom-0 flex"
              style={{ left: `${(depth - 1) * 16 + 16}px` }}
            >
              <div className="w-px bg-border/50 transition-colors duration-200 group-hover:bg-primary/40" />
            </div>
          )}

          <div
            className={cn(
              "flex h-4 w-4 items-center justify-center transition-transform duration-200 ease-out",
              isOpen && hasChildren && "rotate-90",
            )}
          >
            <svg
              width="6"
              height="8"
              viewBox="0 0 6 8"
              fill="none"
              className={cn(
                "transition-colors duration-200 group-hover:text-primary",
                isLoading ? "text-primary" : "text-muted-foreground",
              )}
            >
              <path
                d="M1 1L5 4L1 7"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>

          <div className="flex h-5 w-5 items-center justify-center rounded text-folder-icon/80 transition-all duration-200 group-hover:text-folder-icon group-hover:scale-110">
            <svg width="16" height="14" viewBox="0 0 16 14" fill="currentColor">
              <path d="M1.5 1C0.671573 1 0 1.67157 0 2.5V11.5C0 12.3284 0.671573 13 1.5 13H14.5C15.3284 13 16 12.3284 16 11.5V4.5C16 3.67157 15.3284 3 14.5 3H8L6.5 1H1.5Z" />
            </svg>
          </div>

          <span
            className={cn(
              "font-mono text-sm transition-colors duration-200 group-hover:text-foreground",
              isSelected ? "text-foreground" : "text-foreground/90",
            )}
          >
            {node.name}
          </span>

          <div
            className={cn(
              "absolute right-2 h-1.5 w-1.5 rounded-full bg-primary transition-all duration-200",
              isSelected
                ? "scale-100 opacity-100"
                : "scale-0 opacity-0 group-hover:scale-100 group-hover:opacity-100",
            )}
          />
        </button>

        {isOpen && (
          <div
            className={cn(
              "overflow-hidden transition-all duration-300 ease-out",
              isOpen ? "opacity-100" : "h-0 opacity-0",
            )}
            style={{
              maxHeight: isOpen ? `${Math.max(node.children?.length ?? 1, 1) * 84}px` : "0px",
            }}
          >
            {isLoading ? (
              <div className="px-2 py-2 pl-6 text-xs text-muted-foreground">
                Loading folder...
              </div>
            ) : childrenLoaded && node.children && node.children.length > 0 ? (
              node.children.map((child) => (
                <FileItem
                  key={child.path ?? `${node.name}-${child.name}`}
                  node={child}
                  depth={depth + 1}
                  selectedPath={selectedPath}
                  loadingPaths={loadingPaths}
                  onSelect={onSelect}
                  onFolderToggle={onFolderToggle}
                />
              ))
            ) : (
              <div className="px-2 py-2 pl-6 text-xs text-muted-foreground">
                {childrenLoaded ? "This folder is empty." : "Expand to load folder contents."}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      className={cn(
        "group relative flex w-full items-center gap-2 rounded-md px-2 py-1 text-left select-none",
        "transition-all duration-200 ease-out hover:bg-file-tree-hover",
        isSelected && "bg-file-tree-hover ring-1 ring-border/60",
      )}
      onClick={() => onSelect?.(node)}
      style={{ paddingLeft: itemPadding }}
    >
      {depth > 0 && (
        <div
          className="absolute left-0 top-0 bottom-0 flex"
          style={{ left: `${(depth - 1) * 16 + 16}px` }}
        >
          <div className="w-px bg-border/50 transition-colors duration-200 group-hover:bg-primary/40" />
        </div>
      )}

      <div className="flex h-4 w-4 items-center justify-center">
        <span className={cn("text-xs transition-opacity duration-200", fileIcon.color)}>
          {fileIcon.icon}
        </span>
      </div>

      <div className={cn("flex h-5 w-5 items-center justify-center rounded transition-all duration-200", fileIcon.color, isSelected ? "scale-110" : "opacity-70 group-hover:scale-110")}>
        <svg width="14" height="16" viewBox="0 0 14 16" fill="currentColor" opacity="0.8">
          <path d="M1.5 0C0.671573 0 0 0.671573 0 1.5V14.5C0 15.3284 0.671573 16 1.5 16H12.5C13.3284 16 14 15.3284 14 14.5V4.5L9.5 0H1.5Z" />
          <path d="M9 0V4.5H14" fill="currentColor" fillOpacity="0.5" />
        </svg>
      </div>

      <span
        className={cn(
          "font-mono text-sm transition-colors duration-200",
          isSelected ? "text-foreground" : "text-muted-foreground group-hover:text-foreground",
        )}
      >
        {node.name}
      </span>

      <div className={cn(
        "absolute right-2 h-1.5 w-1.5 rounded-full bg-primary transition-all duration-200",
        isSelected ? "scale-100 opacity-100" : "scale-0 opacity-0 group-hover:scale-100 group-hover:opacity-100",
      )} />
    </button>
  );
}

export function FileTree({
  data,
  className,
  selectedPath,
  loadingPaths,
  onSelect,
  onFolderToggle,
}: FileTreeProps) {
  const loadingPathSet = useMemo(
    () => new Set(Array.from(loadingPaths ?? [])),
    [loadingPaths],
  );

  const normalizedData = useMemo(
    () =>
      data.map((node) => ({
        ...node,
        path: node.path ?? node.name,
      })),
    [data],
  );

  return (
    <div
      className={cn(
        "rounded-lg border border-border/50 bg-file-tree-bg p-3 font-mono",
        className,
      )}
    >
      <div className="mb-2 flex items-center gap-2 border-b border-border/30 pb-3">
        <div className="flex gap-1.5">
          <div className="h-2.5 w-2.5 rounded-full bg-[oklch(0.65_0.2_25)]" />
          <div className="h-2.5 w-2.5 rounded-full bg-[oklch(0.75_0.18_85)]" />
          <div className="h-2.5 w-2.5 rounded-full bg-[oklch(0.65_0.18_150)]" />
        </div>
        <span className="ml-2 text-xs text-muted-foreground">explorer</span>
      </div>

      <div className="space-y-0.5">
        {normalizedData.map((node) => (
          <FileItem
            key={node.path ?? node.name}
            node={node}
            depth={0}
            selectedPath={selectedPath}
            loadingPaths={loadingPathSet}
            onSelect={onSelect}
            onFolderToggle={onFolderToggle}
          />
        ))}
      </div>
    </div>
  );
}
