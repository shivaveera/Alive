import { Link } from "react-router-dom";
import { Plus, Settings, Sparkles, FolderOpen, Bot, Activity, GitBranch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TopBar } from "@/components/layout/TopBar";
import { cn } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { trpcQuery } from "@/lib/api";

export default function Dashboard() {
  const { data: rawProjects = [], isLoading } = useQuery({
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
      name: a.name,
      role: a.role,
      task: 'Ready',
      status: 'idle' as const,
      isLead: false,
    })),
  }));

  const stats = [
    { label: "Projects", value: projects.length, icon: FolderOpen },
    { label: "Agents", value: projects.reduce((s: number, p: any) => s + p.agentCount, 0), icon: Bot },
    { label: "Workspaces", value: projects.filter((p: any) => p.workspace).length, icon: GitBranch },
  ];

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
          <div className="grid grid-cols-3 gap-4">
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
            <Button size="sm" className="gap-2">
              <Plus className="w-4 h-4" />
              New Project
            </Button>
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
                const lead = project.agents.find((a: any) => a.isLead);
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
                    <p className="text-xs text-muted-foreground mb-3">{project.description}</p>
                    <div className="flex items-center gap-3 flex-wrap">
                      {project.agents.map((agent: any) => (
                        <div key={agent.name} className="flex items-center gap-1.5 text-xs">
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
