import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useState, useMemo } from "react";
import {
  Plus,
  Settings,
  Sparkles,
  Bot,
  FolderOpen,
  Eye,
  EyeOff,
} from "lucide-react";
import { PixelAgentOffice } from "@/components/pixel-office";
import type { AgentVisualState } from "@/components/pixel-office";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { trpcQuery, trpcMutation } from "@/lib/api";
import { Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";

const PROVIDERS = ["anthropic", "openai", "gemini", "deepseek", "mistral", "dashscope"] as const;

function providerLabel(provider: (typeof PROVIDERS)[number] | string) {
  if (provider === "dashscope") {
    return "Qwen / GLM / Kimi / MiniMax";
  }
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

type AgentForm = {
  name: string;
  role: string;
  provider: string;
  model: string;
};

const defaultForm: AgentForm = {
  name: "",
  role: "",
  provider: "anthropic",
  model: "",
};

export function AppSidebar({ onNavigate }: { onNavigate?: () => void } = {}) {
  const location = useLocation();
  const navigate = useNavigate();
  const { id: activeProjectId } = useParams();
  const isActive = (path: string) => location.pathname === path;
  const isProjectActive = (id: string) =>
    location.pathname === `/project/${id}`;

  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [addAgentOpen, setAddAgentOpen] = useState(false);
  const [editAgentOpen, setEditAgentOpen] = useState(false);
  const [editingAgent, setEditingAgent] = useState<{ id: string } & AgentForm | null>(null);
  const [form, setForm] = useState<AgentForm>(defaultForm);
  const [submitting, setSubmitting] = useState(false);

  const [showOffice, setShowOffice] = useState(() => {
    try { return localStorage.getItem('ao-show-office') !== 'false'; } catch { return true; }
  });
  const toggleOffice = () => {
    const next = !showOffice;
    setShowOffice(next);
    localStorage.setItem('ao-show-office', String(next));
  };

  const { data: availableModels = [], isLoading: modelsLoading } = useQuery({
    queryKey: ['models-by-provider', form.provider],
    queryFn: () => trpcQuery('provider.modelsByProvider', { provider: form.provider }),
    enabled: !!form.provider && addAgentOpen,
    staleTime: 60000,
  });

  const { data: editAvailableModels = [], isLoading: editModelsLoading } = useQuery({
    queryKey: ['models-by-provider', editingAgent?.provider],
    queryFn: () => trpcQuery('provider.modelsByProvider', { provider: editingAgent!.provider }),
    enabled: !!editingAgent?.provider && editAgentOpen,
    staleTime: 60000,
  });

  const { data: rawProjects = [] } = useQuery({
    queryKey: ['projects'],
    queryFn: () => trpcQuery('project.list'),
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
      id: a.id,
      name: a.name,
      role: a.role,
      task: a.status === 'idle' ? 'Ready' : a.status,
      status: a.status as string,
      isLead: a.id === p.teamLeadAgentId || (!p.teamLeadAgentId && a.role === 'senior-dev'),
    })),
  }));

  const activeProject = projects.find((p) => p.id === activeProjectId);

  const handleOpenAddAgent = () => {
    setForm({ ...defaultForm });
    setAddAgentOpen(true);
  };

  const handleOpenNewProject = () => {
    navigate("/", { state: { openCreateProject: true } });
  };

  const handleAddAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProjectId) return;
    if (!form.name.trim() || !form.role.trim()) {
      toast({ title: "Name and Role are required.", variant: "destructive" });
      return;
    }
    setSubmitting(true);
    try {
      await trpcMutation('agent.create', {
        projectId: activeProjectId,
        name: form.name.trim(),
        role: form.role.trim(),
        provider: form.provider,
        model: form.model.trim(),
        systemPrompt: '',
        color: '#' + Math.floor(Math.random() * 16777215).toString(16).padStart(6, '0'),
      });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      setAddAgentOpen(false);
      toast({ title: "Agent added." });
    } catch (err: any) {
      toast({ title: "Failed to add agent.", description: err?.message, variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteAgent = async (agentId: string) => {
    if (!confirm('Delete this agent?')) return;
    try {
      await trpcMutation('agent.delete', { id: agentId });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    } catch (err: any) {
      toast({ title: "Failed to delete agent.", description: err?.message, variant: "destructive" });
    }
  };

  const handleOpenEditAgent = (agent: { id: string; name: string; role: string; status: string }) => {
    // Find full agent data from the active project's raw data
    const raw = (rawProjects as any[])
      .flatMap((p: any) => p.agents ?? [])
      .find((a: any) => a.id === agent.id);
    setEditingAgent({
      id: agent.id,
      name: raw?.name ?? agent.name,
      role: raw?.role ?? agent.role,
      provider: raw?.provider ?? 'anthropic',
      model: raw?.model ?? '',
    });
    setEditAgentOpen(true);
  };

  const handleEditAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAgent) return;
    if (!editingAgent.name.trim() || !editingAgent.role.trim()) {
      toast({ title: "Name and Role are required.", variant: "destructive" });
      return;
    }
    setSubmitting(true);
    try {
      await trpcMutation('agent.update', {
        id: editingAgent.id,
        name: editingAgent.name.trim(),
        provider: editingAgent.provider,
        model: editingAgent.model.trim(),
      });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      setEditAgentOpen(false);
      toast({ title: "Agent updated." });
    } catch (err: any) {
      toast({ title: "Failed to update agent.", description: err?.message, variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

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
        <Button
          type="button"
          variant="outline"
          className="w-full justify-start gap-2 h-9 text-sm border-sidebar-border text-sidebar-foreground hover:text-foreground hover:bg-sidebar-accent"
          onClick={handleOpenNewProject}
        >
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
              onClick={() => onNavigate?.()}
              className={cn(
                "flex items-center gap-2.5 px-2.5 py-2.5 rounded-md text-sm transition-colors",
                isProjectActive(project.id)
                  ? "bg-sidebar-accent text-foreground border-l-2 border-l-primary"
                  : "text-sidebar-foreground hover:text-foreground hover:bg-sidebar-accent/50 border-l-2 border-l-transparent"
              )}
            >
              <FolderOpen className="w-4 h-4 shrink-0 opacity-60" />
              <span className="truncate">{project.name}</span>
              {project.agentCount > 0 && (
                <span className="ml-auto shrink-0 text-[10px] font-medium tabular-nums px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground">
                  {project.agentCount}
                </span>
              )}
              {project.isRunning && (
                <div className="w-1.5 h-1.5 rounded-full bg-success animate-pulse-subtle shrink-0" />
              )}
            </Link>
          ))}
        </nav>
      </div>

      {/* Pixel Agent Office - fills remaining space */}
      {activeProject && activeProject.agents.length > 0 && (
        <div className="flex-1 min-h-0 border-t border-sidebar-border flex flex-col">
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              Agents ({activeProject.agents.length})
            </span>
            <div className="flex items-center gap-1">
              <button
                onClick={toggleOffice}
                className="flex items-center justify-center w-4 h-4 rounded text-muted-foreground hover:text-foreground hover:bg-sidebar-accent transition-colors"
                title={showOffice ? "Hide live office" : "Show live office"}
                type="button"
              >
                {showOffice ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
              </button>
              <button
                onClick={handleOpenAddAgent}
                className="flex items-center justify-center w-4 h-4 rounded text-muted-foreground hover:text-foreground hover:bg-sidebar-accent transition-colors"
                title="Add agent"
                type="button"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>
          {showOffice ? (
            <PixelAgentOffice
              agents={activeProject.agents.map((a): AgentVisualState => ({
                id: a.id,
                name: a.name,
                role: a.role,
                status: (a.status === 'active' ? 'writing' : a.status === 'idle' || a.status === 'Ready' ? 'idle' : a.status) as AgentVisualState['status'],
              }))}
              className="flex-1 min-h-0"
              zoom={3}
            />
          ) : (
            <div className="flex-1 min-h-0 overflow-y-auto px-3 py-1 space-y-0.5">
              {activeProject.agents.map((a) => (
                <div key={a.id} className="flex items-center gap-2 py-1.5 px-2 rounded text-xs">
                  <div className={`w-1.5 h-1.5 rounded-full ${
                    a.status === 'active' ? 'bg-emerald-500' : 'bg-zinc-500'
                  }`} />
                  <span className="text-foreground truncate">{a.name}</span>
                  <span className="text-muted-foreground ml-auto truncate text-[10px]">{a.role}</span>
                </div>
              ))}
            </div>
          )}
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

      {/* Add Agent Dialog */}
      <Dialog open={addAgentOpen} onOpenChange={setAddAgentOpen}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>Add Agent</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleAddAgent} className="space-y-4 pt-1">
            <div className="space-y-1.5">
              <Label htmlFor="agent-name">Name <span className="text-destructive">*</span></Label>
              <Input
                id="agent-name"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Alice"
                required
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="agent-role">Role <span className="text-destructive">*</span></Label>
              <Input
                id="agent-role"
                value={form.role}
                onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}
                placeholder="Backend Engineer"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="agent-provider">Provider</Label>
              <Select
                value={form.provider}
                onValueChange={(v) => setForm((f) => ({ ...f, provider: v, model: '' }))}
              >
                <SelectTrigger id="agent-provider">
                  <SelectValue placeholder="Select provider" />
                </SelectTrigger>
                <SelectContent>
                  {PROVIDERS.map((p) => (
                    <SelectItem key={p} value={p}>
                      {providerLabel(p)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="agent-model">Model</Label>
              {modelsLoading ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Loading models…
                </div>
              ) : (availableModels as any[]).length > 0 ? (
                <Select
                  value={form.model}
                  onValueChange={(v) => setForm((f) => ({ ...f, model: v }))}
                >
                  <SelectTrigger id="agent-model">
                    <SelectValue placeholder="Select model" />
                  </SelectTrigger>
                  <SelectContent>
                    {(availableModels as any[]).map((m: any) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  id="agent-model"
                  value={form.model}
                  onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))}
                  placeholder="model-id"
                />
              )}
            </div>
            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddAgentOpen(false)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? "Adding…" : "Add Agent"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {/* Edit Agent Dialog */}
      <Dialog open={editAgentOpen} onOpenChange={setEditAgentOpen}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>Edit Agent</DialogTitle>
          </DialogHeader>
          {editingAgent && (
            <form onSubmit={handleEditAgent} className="space-y-4 pt-1">
              <div className="space-y-1.5">
                <Label htmlFor="edit-agent-name">Name <span className="text-destructive">*</span></Label>
                <Input
                  id="edit-agent-name"
                  value={editingAgent.name}
                  onChange={(e) => setEditingAgent((a) => a ? { ...a, name: e.target.value } : a)}
                  placeholder="Alice"
                  required
                  autoFocus
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-agent-provider">Provider</Label>
                <Select
                  value={editingAgent.provider}
                  onValueChange={(v) => setEditingAgent((a) => a ? { ...a, provider: v, model: '' } : a)}
                >
                  <SelectTrigger id="edit-agent-provider">
                    <SelectValue placeholder="Select provider" />
                  </SelectTrigger>
                  <SelectContent>
                    {PROVIDERS.map((p) => (
                      <SelectItem key={p} value={p}>
                        {providerLabel(p)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-agent-model">Model</Label>
                {editModelsLoading ? (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Loading models…
                  </div>
                ) : (editAvailableModels as any[]).length > 0 ? (
                  <Select
                    value={editingAgent.model}
                    onValueChange={(v) => setEditingAgent((a) => a ? { ...a, model: v } : a)}
                  >
                    <SelectTrigger id="edit-agent-model">
                      <SelectValue placeholder="Select model" />
                    </SelectTrigger>
                    <SelectContent>
                      {(editAvailableModels as any[]).map((m: any) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id="edit-agent-model"
                    value={editingAgent.model}
                    onChange={(e) => setEditingAgent((a) => a ? { ...a, model: e.target.value } : a)}
                    placeholder="model-id"
                  />
                )}
              </div>
              <DialogFooter className="pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditAgentOpen(false)}
                  disabled={submitting}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting}>
                  {submitting ? "Saving…" : "Save Changes"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </aside>
  );
}
