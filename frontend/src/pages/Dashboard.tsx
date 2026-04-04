import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  Plus,
  Settings,
  Sparkles,
  FolderOpen,
  Bot,
  Activity,
  GitBranch,
  ChevronLeft,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { TopBar } from "@/components/layout/TopBar";
import { cn } from "@/lib/utils";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { trpcQuery, trpcMutation } from "@/lib/api";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";

export default function Dashboard() {
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [pathPickerOpen, setPathPickerOpen] = useState(false);
  const [browsePath, setBrowsePath] = useState<string | undefined>(undefined);
  const [form, setForm] = useState({ name: '', description: '', folderPath: '' });

  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: rawProjects = [], isLoading } = useQuery({
    queryKey: ['projects'],
    queryFn: () => trpcQuery('project.list'),
  });

  const {
    data: browseData,
    isLoading: browsingLoading,
    error: browsingError,
  } = useQuery({
    queryKey: ['workspace-browse', browsePath ?? '__home__'],
    queryFn: () => trpcQuery('workspace.browseDirectories', browsePath ? { path: browsePath } : {}),
    enabled: pathPickerOpen,
  });

  const projects = rawProjects.map((p: any) => ({
    id: p.id,
    name: p.name,
    description: p.description ?? '',
    agentCount: p.agents?.length ?? 0,
    isRunning: (p.runs ?? []).some((r: any) => r.status === 'running'),
    lastRun: p.updatedAt ? new Date(p.updatedAt).toLocaleDateString() : undefined,
    workspace: p.folderPath ?? undefined,
    agents: (p.agents ?? []).map((a: any) => ({
      name: a.name,
      role: a.role,
      task: a.status === 'idle' ? 'Ready' : a.status,
      status: a.status as string,
      isLead: a.id === p.teamLeadAgentId || (!p.teamLeadAgentId && a.role === 'senior-dev'),
    })),
  }));

  const createProject = useMutation({
    mutationFn: (data: { name: string; description?: string; folderPath?: string }) =>
      trpcMutation('project.create', data),
    onSuccess: (project: any) => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      setOpen(false);
      setPathPickerOpen(false);
      setForm({ name: '', description: '', folderPath: '' });
      navigate(`/project/${project.id}`);
    },
    onError: (e: any) => toast({ title: 'Failed', description: e.message, variant: 'destructive' }),
  });

  useEffect(() => {
    const routeState = location.state as { openCreateProject?: boolean } | null;
    if (!routeState?.openCreateProject) return;

    setOpen(true);
    navigate(location.pathname, { replace: true, state: null });
  }, [location.pathname, location.state, navigate]);

  const stats = [
    { label: "Projects", value: projects.length, icon: FolderOpen },
    { label: "Agents", value: projects.reduce((s: number, p: any) => s + p.agentCount, 0), icon: Bot },
    { label: "Workspaces", value: projects.filter((p: any) => p.workspace).length, icon: GitBranch },
    { label: "Active Runs", value: projects.filter((p: any) => p.isRunning).length, icon: Activity },
  ];

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) return;
    createProject.mutate({
      name: form.name.trim(),
      description: form.description.trim() || undefined,
      folderPath: form.folderPath.trim() || undefined,
    });
  }

  function folderNameFromPath(value: string) {
    const trimmed = value.replace(/[\\/]+$/, "");
    const parts = trimmed.split(/[\\/]/).filter(Boolean);
    return parts.at(-1) ?? "";
  }

  function openPathPicker() {
    setBrowsePath(form.folderPath.trim() || undefined);
    setPathPickerOpen(true);
  }

  function selectFolderPath(folderPath: string) {
    setForm((current) => ({
      ...current,
      folderPath,
      name: current.name.trim() ? current.name : folderNameFromPath(folderPath),
    }));
    setPathPickerOpen(false);
  }

  if (isLoading) {
    return (
      <div className="flex flex-col h-screen">
        <TopBar title="Dashboard" />
        <div className="flex-1 flex items-center justify-center">
          <span className="text-sm text-muted-foreground">Loading projects…</span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen">
      <TopBar title="Dashboard" />
      <div className="flex-1 overflow-y-auto scrollbar-thin">
        <div className="max-w-3xl mx-auto px-6 py-10 space-y-10">
          {/* Header */}
          <div>
            <h2 className="text-xl font-semibold text-foreground tracking-tight">
              Agent Orchestrator
            </h2>
            <p className="text-sm text-muted-foreground mt-1.5 leading-relaxed max-w-lg">
              Multi-agent AI workspace. Orchestrate coding agents, review diffs, run tests, and ship faster.
            </p>
          </div>

          {/* Stats */}
          <div className="grid grid-cols-4 gap-4">
            {stats.map((stat) => (
              <div
                key={stat.label}
                className="rounded-lg border border-border bg-card px-4 py-4"
              >
                <div className="flex items-center gap-2 text-muted-foreground mb-2">
                  <stat.icon className="w-4 h-4" />
                  <span className="text-xs font-medium">{stat.label}</span>
                </div>
                <span className="text-2xl font-semibold text-foreground">
                  {stat.value}
                </span>
              </div>
            ))}
          </div>

          {/* Quick actions */}
          <div className="flex items-center gap-3">
            <Dialog open={open} onOpenChange={setOpen}>
              <Button size="sm" className="gap-2" onClick={() => setOpen(true)}>
                <Plus className="w-4 h-4" />
                New Project
              </Button>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>New Project</DialogTitle>
                </DialogHeader>
                <form onSubmit={handleSubmit} className="space-y-4 pt-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="proj-name">Name <span className="text-destructive">*</span></Label>
                    <Input
                      id="proj-name"
                      value={form.name}
                      onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                      placeholder="My Project"
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="proj-description">Description</Label>
                    <Textarea
                      id="proj-description"
                      value={form.description}
                      onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                      placeholder="What does this project do?"
                      rows={3}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="proj-folder">Folder Path</Label>
                    <div className="flex gap-2">
                      <Input
                        id="proj-folder"
                        value={form.folderPath}
                        onChange={(e) => setForm((f) => ({ ...f, folderPath: e.target.value }))}
                        placeholder="/absolute/path/to/project"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={openPathPicker}
                        className="shrink-0"
                      >
                        Browse
                      </Button>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Every new project starts with a default team: Team Lead, Architect, UI/UX Frontend, Backend, and Tester.
                    </p>
                  </div>
                  <DialogFooter>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setOpen(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      disabled={!form.name.trim() || createProject.isPending}
                    >
                      {createProject.isPending ? 'Creating…' : 'Create Project'}
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
            <Dialog open={pathPickerOpen} onOpenChange={setPathPickerOpen}>
              <DialogContent className="sm:max-w-[560px]">
                <DialogHeader>
                  <DialogTitle>Select Project Path</DialogTitle>
                </DialogHeader>
                <div className="space-y-4 pt-2">
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!browseData?.parentPath}
                      onClick={() => browseData?.parentPath && setBrowsePath(browseData.parentPath)}
                      className="gap-1.5"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Up
                    </Button>
                    <div className="min-w-0 flex-1 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs font-mono text-muted-foreground">
                      {browseData?.currentPath ?? browsePath ?? "Loading..."}
                    </div>
                  </div>

                  <div className="rounded-lg border border-border bg-card">
                    {browsingLoading ? (
                      <div className="flex items-center justify-center gap-2 px-4 py-12 text-sm text-muted-foreground">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Loading folders...
                      </div>
                    ) : browsingError ? (
                      <div className="px-4 py-10 text-sm text-muted-foreground text-center">
                        Failed to load folders.
                      </div>
                    ) : (
                      <div className="max-h-[320px] overflow-y-auto p-2 scrollbar-thin">
                        {(browseData?.directories ?? []).length > 0 ? (
                          browseData!.directories.map((directory: any) => (
                            <button
                              key={directory.path}
                              type="button"
                              onClick={() => setBrowsePath(directory.path)}
                              className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            >
                              <FolderOpen className="w-4 h-4 shrink-0 opacity-70" />
                              <span className="truncate">{directory.name}</span>
                            </button>
                          ))
                        ) : (
                          <div className="px-4 py-10 text-sm text-muted-foreground text-center">
                            No subfolders found here.
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <DialogFooter>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setPathPickerOpen(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      onClick={() =>
                        browseData?.currentPath && selectFolderPath(browseData.currentPath)
                      }
                      disabled={!browseData?.currentPath}
                    >
                      Use This Folder
                    </Button>
                  </DialogFooter>
                </div>
              </DialogContent>
            </Dialog>
            <Button variant="outline" size="sm" asChild>
              <Link to="/settings" className="gap-2">
                <Settings className="w-4 h-4" />
                Settings
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link to="/features" className="gap-2">
                <Sparkles className="w-4 h-4" />
                Features
              </Link>
            </Button>
          </div>

          {/* Project list */}
          <div>
            <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground mb-3">
              Projects
            </h3>
            <div className="divide-y divide-border rounded-lg border border-border overflow-hidden">
              {projects.map((project) => {
                return (
                  <Link
                    key={project.id}
                    to={`/project/${project.id}`}
                    className="block px-4 py-4 bg-card hover:bg-accent transition-colors group"
                  >
                    <div className="flex items-center justify-between mb-2.5">
                      <div className="flex items-center gap-3 min-w-0">
                        <FolderOpen className="w-4 h-4 text-muted-foreground shrink-0" />
                        <span className="text-sm font-medium text-foreground group-hover:text-primary transition-colors">
                          {project.name}
                        </span>
                      </div>
                      {project.isRunning ? (
                        <span className="flex items-center gap-1.5 text-xs text-success font-medium">
                          <Activity className="w-3 h-3" />
                          Running
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">{project.lastRun}</span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground mb-2">{project.description}</p>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground mb-2.5">
                      <span>{project.agentCount} agent{project.agentCount !== 1 ? 's' : ''}</span>
                      {project.workspace && <span>· {project.workspace}</span>}
                    </div>
                    <div className="flex items-center gap-3 flex-wrap">
                      {project.agents.map((agent: any) => (
                        <div key={agent.id ?? `${project.id}-${agent.name}`} className="flex items-center gap-1.5 text-xs">
                          <div className={cn(
                            "w-1.5 h-1.5 rounded-full",
                            agent.status === "active" ? "bg-success" :
                            agent.status === "waiting" ? "bg-warning" : "bg-muted-foreground/40"
                          )} />
                          <span className="text-muted-foreground">{agent.name}</span>
                          {agent.isLead && (
                            <span className="text-[9px] font-semibold uppercase tracking-wide px-1 py-px rounded bg-primary/15 text-primary">
                              Lead
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
