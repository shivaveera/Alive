import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileTree, type FileNode as FileTreeNode } from "@/components/ui/file-tree";
import ContributorsTable, {
  type FileContributionRow,
} from "@/components/ui/ruixen-contributors-table";
import { trpcQuery, trpcMutation } from "@/lib/api";
import { ChevronRight, Loader2, FolderPlus } from "lucide-react";

type TreeNode = {
  name: string;
  type: "file" | "directory";
  path: string;
  hasChildren?: boolean;
  children?: TreeNode[];
  childrenLoaded?: boolean;
};

type FolderPreviewFile = {
  path: string;
  name: string;
  content: string;
  truncated: boolean;
};

type FolderPreviewResponse = {
  path?: string;
  files?: FolderPreviewFile[];
  nextCursor?: string | null;
  hasMore?: boolean;
};

function getExtension(fileName: string) {
  const parts = fileName.split(".");
  if (parts.length < 2) {
    return undefined;
  }

  return parts.at(-1)?.toLowerCase();
}

const PREVIEW_BATCH_SIZE = 8;

function normalizeTreeNodes(
  nodes: Array<{ name: string; type: "file" | "directory"; hasChildren?: boolean; path?: string }>,
  basePath = "",
): TreeNode[] {
  if (!Array.isArray(nodes)) {
    return [];
  }

  return nodes.map((node) => {
    const path = node.path ?? (basePath ? `${basePath}/${node.name}` : node.name);

    if (node.type === "directory") {
      return {
        name: node.name,
        type: "directory",
        path,
        hasChildren: node.hasChildren,
        childrenLoaded: false,
        children: [],
      };
    }

    return {
      name: node.name,
      type: "file",
      path,
    };
  });
}

function attachLoadedChildren(
  nodes: TreeNode[],
  loadedChildrenByPath: Record<string, TreeNode[]>,
): TreeNode[] {
  return nodes.map((node) => {
    if (node.type !== "directory") {
      return node;
    }

    const loadedChildren = loadedChildrenByPath[node.path] ?? node.children ?? [];

    return {
      ...node,
      childrenLoaded: Boolean(loadedChildrenByPath[node.path]),
      children: attachLoadedChildren(loadedChildren, loadedChildrenByPath),
    };
  });
}

function toFileTreeNodes(nodes: TreeNode[]): FileTreeNode[] {
  return nodes.map((node) =>
    node.type === "directory"
      ? {
          name: node.name,
          type: "folder",
          path: node.path,
          childrenLoaded: node.childrenLoaded,
          children: toFileTreeNodes(node.children ?? []),
        }
      : {
          name: node.name,
          type: "file",
          path: node.path,
          extension: getExtension(node.name),
        },
  );
}

function normalizeFolderFiles(files: Array<Record<string, any>>): FolderPreviewFile[] {
  return files.map((file) => ({
    path: String(file.path),
    name: String(file.name ?? file.path.split("/").at(-1) ?? file.path),
    content: String(file.content ?? ""),
    truncated: Boolean(file.truncated),
  }));
}

function findCachedFileContent(
  filePath: string,
  fileContentCache: Record<string, string>,
  folderPreviewCache: Record<string, FolderPreviewFile[]>,
) {
  if (Object.prototype.hasOwnProperty.call(fileContentCache, filePath)) {
    return fileContentCache[filePath];
  }

  for (const folderFiles of Object.values(folderPreviewCache)) {
    const match = folderFiles.find((file) => file.path === filePath);
    if (match) {
      return match.content;
    }
  }

  return null;
}

interface FileExplorerProps {
  projectId?: string;
  workspaceStatus?: string | null;
  fileChanges?: Array<{
    id: string;
    filePath: string;
    changeType?: string | null;
    status: string;
    createdAt: string;
    updatedAt?: string;
    summary?: string | null;
    agentId?: string;
    agent?: {
      id: string;
      name: string;
      role?: string | null;
      color?: string | null;
    } | null;
  }>;
  artifacts?: Array<{
    id: string;
    filePath: string;
    fileName: string;
    content: string;
    version: number;
    updatedAt: string;
    agentId: string;
    agent?: {
      id: string;
      name: string;
      role?: string | null;
      color?: string | null;
    } | null;
  }>;
}

type SelectedEntry =
  | { path: string; type: "file" | "folder"; name: string }
  | null;

function matchesSelectedEntry(
  filePath: string,
  selectedEntry: SelectedEntry,
) {
  if (!selectedEntry) return true;
  if (selectedEntry.type === "file") return filePath === selectedEntry.path;
  return filePath === selectedEntry.path || filePath.startsWith(`${selectedEntry.path}/`);
}

function toContributionRows(
  fileChanges: NonNullable<FileExplorerProps["fileChanges"]>,
  selectedEntry: SelectedEntry,
): FileContributionRow[] {
  const grouped = new Map<string, FileContributionRow>();

  for (const change of fileChanges) {
    if (!matchesSelectedEntry(change.filePath, selectedEntry)) continue;

    const existing = grouped.get(change.filePath);
    const contributor = change.agent
      ? {
          id: change.agent.id,
          name: change.agent.name,
          role: change.agent.role,
          color: change.agent.color,
          summary: change.summary ?? undefined,
          contributionCount: 1,
        }
      : null;

    const updatedAt = new Date(change.updatedAt ?? change.createdAt).toLocaleString();

    if (!existing) {
      grouped.set(change.filePath, {
        id: change.filePath,
        filePath: change.filePath,
        status: change.status,
        changeType: change.changeType ?? "modified",
        updatedAt,
        contributors: contributor ? [contributor] : [],
      });
      continue;
    }

    const contributorIndex = contributor
      ? existing.contributors.findIndex((item) => item.id === contributor.id)
      : -1;

    if (contributor && contributorIndex >= 0) {
      const current = existing.contributors[contributorIndex];
      existing.contributors[contributorIndex] = {
        ...current,
        contributionCount: (current.contributionCount ?? 1) + 1,
        summary: current.summary ?? contributor.summary,
      };
    } else if (contributor) {
      existing.contributors.push(contributor);
    }

    existing.status =
      existing.status === "promoted" || change.status !== "promoted"
        ? existing.status
        : change.status;
    existing.changeType =
      existing.changeType === change.changeType
        ? existing.changeType
        : `${existing.changeType}, ${change.changeType ?? "modified"}`;
    existing.updatedAt = updatedAt;
  }

  return [...grouped.values()].sort((a, b) => a.filePath.localeCompare(b.filePath));
}

function toArtifactContributionRows(
  artifacts: NonNullable<FileExplorerProps["artifacts"]>,
  selectedEntry: SelectedEntry,
): FileContributionRow[] {
  return artifacts
    .filter((artifact) => matchesSelectedEntry(artifact.filePath, selectedEntry))
    .map((artifact) => ({
      id: artifact.id,
      filePath: artifact.filePath,
      status: "artifact",
      changeType: `chat artifact v${artifact.version}`,
      updatedAt: new Date(artifact.updatedAt).toLocaleString(),
      contributors: artifact.agent
        ? [
            {
              id: artifact.agent.id,
              name: artifact.agent.name,
              role: artifact.agent.role,
              color: artifact.agent.color,
              summary: "Proposed from an agent chat reply.",
              contributionCount: artifact.version,
            },
          ]
        : [],
    }))
    .sort((a, b) => a.filePath.localeCompare(b.filePath));
}

export function FileExplorer({
  projectId,
  workspaceStatus,
  fileChanges = [],
  artifacts = [],
}: FileExplorerProps) {
  const queryClient = useQueryClient();
  const isMountedRef = useRef(true);
  const workspaceConnected = workspaceStatus === "connected";
  const [selectedEntry, setSelectedEntry] = useState<SelectedEntry>(null);
  const [folderChildrenByPath, setFolderChildrenByPath] = useState<Record<string, TreeNode[]>>({});
  const [treeLoadingPaths, setTreeLoadingPaths] = useState<Record<string, boolean>>({});
  const [fileContentCache, setFileContentCache] = useState<Record<string, string>>({});
  const [loadingFilePaths, setLoadingFilePaths] = useState<Record<string, boolean>>({});
  const [folderPreviewCache, setFolderPreviewCache] = useState<Record<string, FolderPreviewFile[]>>({});
  const [folderPreviewVisibleCounts, setFolderPreviewVisibleCounts] = useState<Record<string, number>>({});
  const [folderPreviewLoadingPaths, setFolderPreviewLoadingPaths] = useState<Record<string, boolean>>({});
  const [showStagedChanges, setShowStagedChanges] = useState(false);
  const [showArtifacts, setShowArtifacts] = useState(false);
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const { data: tree, isLoading: treeLoading, error: treeError } = useQuery({
    queryKey: ["workspace-folder", projectId, ""],
    queryFn: () => trpcQuery("workspace.listFolder", { projectId, path: "" }),
    enabled: !!projectId && workspaceConnected,
  });

  const rootEntries = useMemo(() => {
    const candidate = (tree as any)?.entries;
    return Array.isArray(candidate) ? candidate : [];
  }, [tree]);

  const rawRootTree = useMemo(
    () => normalizeTreeNodes(rootEntries as any[]),
    [rootEntries],
  );
  const treeData = useMemo(
    () => attachLoadedChildren(rawRootTree, folderChildrenByPath),
    [folderChildrenByPath, rawRootTree],
  );
  const treeNodes = useMemo(() => toFileTreeNodes(treeData), [treeData]);

  const selectedFolderPath = selectedEntry?.type === "folder" ? selectedEntry.path : null;
  const selectedFilePath = selectedEntry?.type === "file" ? selectedEntry.path : null;

  const selectedFolderFiles = selectedFolderPath ? folderPreviewCache[selectedFolderPath] ?? [] : [];
  const selectedFolderVisibleCount = selectedFolderPath
    ? folderPreviewVisibleCounts[selectedFolderPath] ?? 0
    : 0;
  const visibleFolderFiles = selectedFolderFiles.slice(0, selectedFolderVisibleCount || PREVIEW_BATCH_SIZE);
  const selectedFolderTotal = selectedFolderFiles.length;

  const selectedFileContent = useMemo(
    () =>
      selectedFilePath
        ? findCachedFileContent(selectedFilePath, fileContentCache, folderPreviewCache)
        : null,
    [fileContentCache, folderPreviewCache, selectedFilePath],
  );
  const isSelectedFileLoading = selectedFilePath
    ? Boolean(loadingFilePaths[selectedFilePath])
    : false;
  const isSelectedFolderLoading = selectedFolderPath
    ? Boolean(folderPreviewLoadingPaths[selectedFolderPath])
    : false;

  useEffect(
    () => () => {
      isMountedRef.current = false;
    },
    [],
  );

  useEffect(() => {
    if (!projectId || !workspaceConnected || !selectedFolderPath) return;
    if (folderPreviewCache[selectedFolderPath]) return;

    let cancelled = false;

    const loadFolderPreview = async () => {
      if (!isMountedRef.current || cancelled) return;
      setFolderPreviewLoadingPaths((previous) => ({ ...previous, [selectedFolderPath]: true }));

      try {
        let loadedFiles: FolderPreviewFile[] = [];
        let cursor: string | null | undefined = undefined;
        let guard = 0;

        do {
          guard += 1;
          const response = (await trpcQuery("workspace.readFolder", {
            projectId,
            path: selectedFolderPath,
            cursor,
            limit: PREVIEW_BATCH_SIZE,
            includeContent: true,
          })) as FolderPreviewResponse;

          const nextFiles = normalizeFolderFiles(response.files ?? []);
          loadedFiles = [...loadedFiles, ...nextFiles];

          for (const file of nextFiles) {
            setFileContentCache((previous) =>
              previous[file.path]
                ? previous
                : {
                    ...previous,
                    [file.path]: file.content,
                },
            );
          }

          if (cancelled) return;

          const snapshot = loadedFiles;
          setFolderPreviewCache((previous) => ({
            ...previous,
            [selectedFolderPath]: snapshot,
          }));
          setFolderPreviewVisibleCounts((previous) => ({
            ...previous,
            [selectedFolderPath]: snapshot.length,
          }));

          cursor = response.nextCursor ?? null;
          if (!response.hasMore || guard > 1000) {
            cursor = null;
          }
        } while (cursor);

        if (loadedFiles.length === 0) {
          if (!isMountedRef.current) return;
          setFolderPreviewCache((previous) => ({
            ...previous,
            [selectedFolderPath]: [],
          }));
          setFolderPreviewVisibleCounts((previous) => ({
            ...previous,
            [selectedFolderPath]: 0,
          }));
        }
      } catch {
        if (!isMountedRef.current || cancelled) return;
        setFolderPreviewCache((previous) => ({
          ...previous,
          [selectedFolderPath]: [],
        }));
        setFolderPreviewVisibleCounts((previous) => ({
          ...previous,
          [selectedFolderPath]: 0,
        }));
      } finally {
        if (!cancelled) {
          setFolderPreviewLoadingPaths((previous) => {
            const next = { ...previous };
            delete next[selectedFolderPath];
            return next;
          });
        }
      }
    };

    void loadFolderPreview();

    return () => {
      cancelled = true;
    };
  }, [projectId, selectedFolderPath, queryClient]);

  useEffect(() => {
    if (!projectId || !workspaceConnected || !selectedFilePath) return;
    if (selectedFileContent !== null) return;

    let cancelled = false;

    const loadFile = async () => {
      setLoadingFilePaths((previous) => ({ ...previous, [selectedFilePath]: true }));

      try {
        const response = await queryClient.fetchQuery({
          queryKey: ["workspace-file", projectId, selectedFilePath],
          queryFn: () =>
            trpcQuery("workspace.readFile", {
              projectId,
              path: selectedFilePath,
            }),
        });

        if (cancelled) return;

        const content = String((response as any)?.content ?? "");
        setFileContentCache((previous) =>
          previous[selectedFilePath]
            ? previous
            : {
                ...previous,
                [selectedFilePath]: content,
              },
        );
      } catch {
        if (cancelled) return;
      } finally {
        if (!cancelled) {
          setLoadingFilePaths((previous) => {
            const next = { ...previous };
            delete next[selectedFilePath];
            return next;
          });
        }
      }
    };

    void loadFile();

    return () => {
      cancelled = true;
    };
  }, [projectId, queryClient, selectedFileContent, selectedFilePath]);

  async function loadTreeChildren(folderPath: string) {
    if (!projectId || !workspaceConnected || folderChildrenByPath[folderPath] || treeLoadingPaths[folderPath]) {
      return;
    }

    setTreeLoadingPaths((previous) => ({ ...previous, [folderPath]: true }));

    try {
      const response = await queryClient.fetchQuery({
        queryKey: ["workspace-folder", projectId, folderPath],
        queryFn: () =>
          trpcQuery("workspace.listFolder", {
            projectId,
            path: folderPath,
          }),
      });

      const children = normalizeTreeNodes((response as any)?.entries ?? []);
      setFolderChildrenByPath((previous) => ({
        ...previous,
        [folderPath]: children,
      }));
    } finally {
      setTreeLoadingPaths((previous) => {
        const next = { ...previous };
        delete next[folderPath];
        return next;
      });
    }
  }

  if (!projectId) {
    return (
      <div className="flex items-center justify-center h-full text-sm text-muted-foreground">
        No project selected
      </div>
    );
  }

  if (treeLoading) {
    return (
      <div className="flex items-center justify-center h-full text-sm text-muted-foreground gap-2">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading workspace...
      </div>
    );
  }

  const contributionRows = toContributionRows(fileChanges, selectedEntry);
  const artifactRows = toArtifactContributionRows(artifacts, selectedEntry);
  const selectedArtifact = selectedFilePath
    ? artifacts.find((artifact) => artifact.filePath === selectedFilePath) ?? null
    : null;

  return (
    <div className="flex flex-col md:flex-row h-full">
      <div className="w-full md:w-[320px] overflow-y-auto border-b md:border-b-0 md:border-r border-border scrollbar-thin max-h-[40vh] md:max-h-none">
        <div className="flex items-center justify-between px-3 py-2 border-b border-border">
          <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">explorer</span>
          <button
            onClick={() => setIsCreatingFolder(true)}
            className="flex items-center justify-center w-5 h-5 rounded text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
            title="New folder"
          >
            <FolderPlus className="w-3.5 h-3.5" />
          </button>
        </div>
        {isCreatingFolder && (
          <div className="px-3 py-2 border-b border-border flex items-center gap-2">
            <FolderPlus className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            <input
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={async (e) => {
                if (e.key === 'Enter' && newFolderName.trim()) {
                  try {
                    const parentPath = selectedEntry?.type === 'folder' ? selectedEntry.path : '';
                    const fullPath = parentPath ? `${parentPath}/${newFolderName.trim()}` : newFolderName.trim();
                    await trpcMutation('workspace.createFolder', {
                      projectId,
                      folderPath: fullPath,
                    });
                    setIsCreatingFolder(false);
                    setNewFolderName('');
                    queryClient.invalidateQueries({ queryKey: ["workspace-folder", projectId] });
                  } catch (err) {
                    console.error('Failed to create folder:', err);
                  }
                } else if (e.key === 'Escape') {
                  setIsCreatingFolder(false);
                  setNewFolderName('');
                }
              }}
              placeholder="folder name"
              className="flex-1 text-xs bg-transparent border border-border rounded px-2 py-1 text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
            />
          </div>
        )}
        <div className="p-3">
        {rawRootTree.length === 0 ? (
          <div className="px-4 py-8 text-xs text-muted-foreground text-center">
            {!workspaceConnected
              ? "No workspace connected. You can still inspect staged changes and chat artifacts on the right."
              : treeError
                ? "Could not load the workspace tree."
                : "No files found"}
          </div>
        ) : (
          <FileTree
            data={treeNodes}
            selectedPath={selectedEntry?.path ?? null}
            loadingPaths={Object.keys(treeLoadingPaths)}
            onSelect={(node) =>
              setSelectedEntry(
                node.path
                  ? {
                      path: node.path,
                      type: node.type,
                      name: node.name,
                    }
                  : null,
              )
            }
            onFolderToggle={(node, expanded) => {
              if (expanded && node.path) {
                void loadTreeChildren(node.path);
              }
            }}
          />
        )}
        </div>
      </div>

      <div className="flex flex-1 flex-col overflow-hidden">
        <div className="flex-1 overflow-auto scrollbar-thin">
          {selectedFolderPath ? (
            <div className="p-0">
              <div className="border-b border-border bg-card px-4 py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-mono text-muted-foreground">
                    {selectedFolderPath}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {selectedFolderVisibleCount || (isSelectedFolderLoading ? 0 : selectedFolderFiles.length)} file
                    {(selectedFolderVisibleCount || selectedFolderFiles.length) === 1 ? "" : "s"}
                  </span>
                </div>
              </div>

              <div className="p-4">
                {selectedFolderPath && !isSelectedFolderLoading && selectedFolderFiles.length === 0 ? (
                  <div className="flex h-[240px] items-center justify-center text-sm text-muted-foreground">
                    This folder is empty.
                  </div>
                ) : (
                  <>
                    {visibleFolderFiles.length > 0 ? (
                      <div className="space-y-4">
                        {visibleFolderFiles.map((file) => (
                          <section
                            key={file.path}
                            className="overflow-hidden rounded-lg border border-border bg-card/40"
                          >
                            <div className="border-b border-border bg-card px-4 py-2.5">
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-xs font-mono text-muted-foreground">
                                  {file.path}
                                </span>
                                {file.truncated ? (
                                  <span className="text-[11px] text-warning">
                                    Preview truncated
                                  </span>
                                ) : null}
                              </div>
                            </div>
                            <pre className="whitespace-pre-wrap p-4 text-xs leading-6 text-foreground">
                              {file.content}
                            </pre>
                          </section>
                        ))}
                      </div>
                    ) : null}

                    {(isSelectedFolderLoading || selectedFolderVisibleCount < selectedFolderTotal) && selectedFolderTotal > 0 ? (
                      <div className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Loading more files...
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          ) : selectedFilePath ? (
            isSelectedFileLoading && !selectedFileContent ? (
              <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading file...
              </div>
            ) : selectedFileContent ? (
              <div className="p-0">
                <div className="border-b border-border bg-card px-4 py-2.5">
                  <span className="text-xs font-mono text-muted-foreground">{selectedFilePath}</span>
                </div>
                <pre className="whitespace-pre-wrap p-4 text-xs font-mono leading-6 text-foreground">
                  {selectedFileContent}
                </pre>
              </div>
            ) : selectedArtifact ? (
              <div className="p-0">
                <div className="border-b border-border bg-card px-4 py-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-mono text-muted-foreground">{selectedFilePath}</span>
                    <span className="rounded-full bg-violet-500/15 px-2 py-1 text-[11px] font-medium text-violet-600">
                      Chat artifact v{selectedArtifact.version}
                    </span>
                  </div>
                  <p className="mt-2 text-[11px] text-muted-foreground">
                    Proposed by {selectedArtifact.agent?.name ?? "an agent"} in chat. This file is not yet a staged workspace change.
                  </p>
                </div>
                <pre className="whitespace-pre-wrap p-4 text-xs font-mono leading-6 text-foreground">
                  {selectedArtifact.content}
                </pre>
              </div>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                {workspaceConnected
                  ? "Select a file or folder to preview"
                  : "Select a tracked artifact to preview"}
              </div>
            )
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              Select a file or folder to preview
            </div>
          )}
        </div>

        <div className="border-t border-border">
          <button
            onClick={() => setShowStagedChanges(!showStagedChanges)}
            className="flex items-center justify-between w-full px-4 py-2.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-card/50 transition-colors"
          >
            <div className="flex items-center gap-2">
              <ChevronRight className={`w-3.5 h-3.5 transition-transform ${showStagedChanges ? 'rotate-90' : ''}`} />
              <span>Staged Run Changes</span>
              {contributionRows.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-primary/10 text-primary text-[10px]">{contributionRows.length}</span>
              )}
            </div>
          </button>
          {showStagedChanges && (
            <div className="px-4 pb-4">
              <ContributorsTable
                data={contributionRows}
                selectedPath={selectedEntry?.path ?? null}
                title="Staged Run Changes"
                description="Real files written into an agent run workspace and tracked for approval/promotion."
                emptyMessage="No staged run changes match this selection yet."
                onPreview={(filePath) =>
                  setSelectedEntry({
                    path: filePath,
                    type: "file",
                    name: filePath.split("/").at(-1) ?? filePath,
                  })
                }
              />
            </div>
          )}
        </div>
        <div className="border-t border-border">
          <button
            onClick={() => setShowArtifacts(!showArtifacts)}
            className="flex items-center justify-between w-full px-4 py-2.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-card/50 transition-colors"
          >
            <div className="flex items-center gap-2">
              <ChevronRight className={`w-3.5 h-3.5 transition-transform ${showArtifacts ? 'rotate-90' : ''}`} />
              <span>Conversation Artifacts</span>
              {artifactRows.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-primary/10 text-primary text-[10px]">{artifactRows.length}</span>
              )}
            </div>
          </button>
          {showArtifacts && (
            <div className="px-4 pb-4">
              <ContributorsTable
                data={artifactRows}
                selectedPath={selectedEntry?.path ?? null}
                title="Conversation Artifacts"
                description="File blocks proposed in chat replies. These explain chat-generated files that are not yet staged in a run workspace."
                emptyMessage="No chat-generated file artifacts match this selection yet."
                onPreview={(filePath) =>
                  setSelectedEntry({
                    path: filePath,
                    type: "file",
                    name: filePath.split("/").at(-1) ?? filePath,
                  })
                }
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
