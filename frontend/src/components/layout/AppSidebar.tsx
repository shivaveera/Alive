import { Link, useLocation, useParams } from "react-router-dom";
import {
  LayoutDashboard,
  Plus,
  Settings,
  Sparkles,
  Bot,
  FolderOpen,
  Activity,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { trpcQuery } from "@/lib/api";

export function AppSidebar() {
  const location = useLocation();
  const { id: activeProjectId } = useParams();
  const isActive = (path: string) => location.pathname === path;
  const isProjectActive = (id: string) =>
    location.pathname === `/project/${id}`;

  const { data: rawProjects = [] } = useQuery({
    queryKey: ['projects'],
    queryFn: () => trpcQuery('project.list'),
  });
  const projects = rawProjects.map((p: any) => ({
    id: p.id,
    name: p.name,
    description: p.description ?? '',
    agentCount: p.agents?.length ?? 0,
    isRunning: false,
    lastRun: p.updatedAt ? new Date(p.updatedAt).toLocaleDateString() : undefined,
    workspace: p.folderPath ?? undefined,
    agents: (p.agents ?? []).map((a: any) => ({
      name: a.name, role: a.role, task: 'Ready', status: 'idle' as const, isLead: false,
    })),
  }));

  const activeProject = projects.find((p) => p.id === activeProjectId);

  return (
    <aside className="fixed left-0 top-0 bottom-0 w-[260px] bg-sidebar border-r border-sidebar-border flex flex-col z-40">
      {/* Logo */}
      <div className="h-14 flex items-center px-5 border-b border-sidebar-border">
        <Link to="/" className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-primary flex items-center justify-center">
            <Bot className="w-4 h-4 text-primary-foreground" />
          </div>
          <span className="text-sm font-semibold text-foreground tracking-tight">
            Agent Orchestrator
          </span>
        </Link>
      </div>

      {/* New Project */}
      <div className="px-3 pt-4 pb-2">
        <Button variant="outline" className="w-full justify-start gap-2 h-9 text-sm border-sidebar-border text-sidebar-foreground hover:text-foreground hover:bg-sidebar-accent">
          <Plus className="w-4 h-4" />
          New Project
        </Button>
      </div>

      {/* Projects */}
      <div className="flex-1 overflow-y-auto scrollbar-thin px-2 py-2">
        <div className="px-2 pb-2">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Projects
          </span>
        </div>
        <nav className="space-y-0.5">
          {projects.map((project) => (
            <Link
              key={project.id}
              to={`/project/${project.id}`}
              className={cn(
                "flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm transition-colors",
                isProjectActive(project.id)
                  ? "bg-sidebar-accent text-foreground"
                  : "text-sidebar-foreground hover:text-foreground hover:bg-sidebar-accent/50"
              )}
            >
              <FolderOpen className="w-4 h-4 shrink-0 opacity-60" />
              <span className="truncate">{project.name}</span>
              {project.isRunning && (
                <div className="ml-auto w-1.5 h-1.5 rounded-full bg-success animate-pulse-subtle" />
              )}
            </Link>
          ))}
        </nav>
      </div>

      {/* Project context when active */}
      {activeProject && (
        <div className="px-3 py-3 border-t border-sidebar-border space-y-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Status</span>
              <span className={cn(
                "font-medium",
                activeProject.isRunning ? "text-success" : "text-muted-foreground"
              )}>
                {activeProject.isRunning ? "Running" : "Idle"}
              </span>
            </div>
            {activeProject.lastRun && (
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Last run</span>
                <span className="text-foreground">{activeProject.lastRun}</span>
              </div>
            )}
          </div>

          {/* Agent list */}
          <div>
            <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              Agents ({activeProject.agents.length})
            </span>
            <div className="mt-1.5 space-y-1">
              {activeProject.agents.map((agent) => (
                <div key={agent.name} className="flex items-start gap-2 py-1">
                  <div className={cn(
                    "w-1.5 h-1.5 rounded-full mt-1.5 shrink-0",
                    agent.status === "active" ? "bg-success" :
                    agent.status === "waiting" ? "bg-warning" : "bg-muted-foreground/40"
                  )} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-medium text-foreground">{agent.name}</span>
                      {agent.isLead && (
                        <span className="text-[9px] font-semibold uppercase tracking-wide px-1 py-px rounded bg-primary/15 text-primary">
                          Lead
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground truncate">{agent.task}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Footer nav */}
      <div className="px-2 py-3 border-t border-sidebar-border space-y-0.5">
        <Link
          to="/features"
          className={cn(
            "flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm transition-colors",
            isActive("/features")
              ? "bg-sidebar-accent text-foreground"
              : "text-sidebar-foreground hover:text-foreground hover:bg-sidebar-accent/50"
          )}
        >
          <Sparkles className="w-4 h-4 opacity-60" />
          Features
        </Link>
        <Link
          to="/settings"
          className={cn(
            "flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm transition-colors",
            isActive("/settings")
              ? "bg-sidebar-accent text-foreground"
              : "text-sidebar-foreground hover:text-foreground hover:bg-sidebar-accent/50"
          )}
        >
          <Settings className="w-4 h-4 opacity-60" />
          Settings
        </Link>
      </div>
    </aside>
  );
}
