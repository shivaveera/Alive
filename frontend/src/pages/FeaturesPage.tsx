import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { TopBar } from "@/components/layout/TopBar";
import { trpcMutation, trpcQuery } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { Check, Clock, GitBranch, Shield, Zap } from "lucide-react";

function getIconForFeature(name: string) {
  const lower = name.toLowerCase();
  if (lower.includes("agent") || lower.includes("multi")) return Zap;
  if (lower.includes("diff") || lower.includes("git")) return GitBranch;
  if (lower.includes("test") || lower.includes("security")) return Shield;
  if (lower.includes("history") || lower.includes("timeline")) return Clock;
  return Check;
}

export default function FeaturesPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [savingFeatureId, setSavingFeatureId] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  const { data: projects = [] } = useQuery({
    queryKey: ["projects"],
    queryFn: () => trpcQuery("project.list"),
  });

  useEffect(() => {
    const firstProjectId = (projects as any[])[0]?.id as string | undefined;
    if (!selectedProjectId && firstProjectId) {
      setSelectedProjectId(firstProjectId);
    }
  }, [projects, selectedProjectId]);

  const { data: features = [], isLoading } = useQuery({
    queryKey: ["projectFeatures", selectedProjectId],
    queryFn: () => trpcQuery("feature.getProjectFeatures", { projectId: selectedProjectId }),
    enabled: Boolean(selectedProjectId),
  });

  const groupedFeatures = useMemo(() => {
    const groups = new Map<string, any[]>();
    for (const feature of (features as any[])) {
      const items = groups.get(feature.category) ?? [];
      items.push(feature);
      groups.set(feature.category, items);
    }
    return [...groups.entries()];
  }, [features]);

  const selectedProject = (projects as any[]).find((project) => project.id === selectedProjectId);

  const toggleFeature = async (featureId: string, enabled: boolean) => {
    if (!selectedProjectId) return;
    setSavingFeatureId(featureId);
    try {
      await trpcMutation("feature.toggleFeature", {
        projectId: selectedProjectId,
        featureId,
        enabled,
      });
      await queryClient.invalidateQueries({ queryKey: ["projectFeatures", selectedProjectId] });
    } catch (error: any) {
      toast({
        title: "Failed to update feature",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setSavingFeatureId(null);
    }
  };

  const resetFeatures = async () => {
    if (!selectedProjectId) return;
    setResetting(true);
    try {
      await trpcMutation("feature.resetProjectFeatures", {
        projectId: selectedProjectId,
      });
      await queryClient.invalidateQueries({ queryKey: ["projectFeatures", selectedProjectId] });
      toast({
        title: "Features reset",
        description: "Project feature flags are back to their defaults.",
      });
    } catch (error: any) {
      toast({
        title: "Reset failed",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="flex flex-col h-screen">
      <TopBar title="Features" />
      <div className="flex-1 overflow-y-auto scrollbar-thin">
        <div className="max-w-4xl mx-auto px-6 py-10 space-y-8">
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-foreground tracking-tight">Project Feature Flags</h2>
              <p className="text-sm text-muted-foreground mt-1">
                Toggle project-scoped capabilities for orchestration, tools, providers, and autonomous work.
              </p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="flex flex-col gap-1">
                <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Project
                </label>
                <select
                  value={selectedProjectId}
                  onChange={(event) => setSelectedProjectId(event.target.value)}
                  className="min-w-[240px] rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground"
                >
                  {(projects as any[]).map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
                </select>
              </div>
              <Button
                variant="outline"
                onClick={() => void resetFeatures()}
                disabled={!selectedProjectId || resetting}
              >
                {resetting ? "Resetting..." : "Reset Defaults"}
              </Button>
            </div>
          </div>

          {!selectedProjectId ? (
            <div className="rounded-lg border border-dashed border-border bg-card/40 px-6 py-12 text-center text-sm text-muted-foreground">
              Create a project to manage feature flags.
            </div>
          ) : (
            <div className="space-y-6">
              <div className="rounded-lg border border-border bg-card px-4 py-4">
                <p className="text-sm font-medium text-foreground">
                  {selectedProject?.name ?? "Selected project"}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  These settings affect this project only. The new <span className="font-medium">Autonomous Mode</span> flag
                  controls whether scheduled heartbeats can trigger autonomous runs.
                </p>
              </div>

              {isLoading ? (
                <div className="rounded-lg border border-border bg-card px-6 py-12 text-center text-sm text-muted-foreground">
                  Loading feature flags...
                </div>
              ) : (
                groupedFeatures.map(([category, items]) => (
                  <section key={category} className="space-y-3">
                    <div>
                      <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                        {category}
                      </h3>
                    </div>
                    <div className="space-y-3">
                      {items.map((feature: any) => {
                        const Icon = getIconForFeature(feature.name);
                        const saving = savingFeatureId === feature.id;
                        return (
                          <div
                            key={feature.id}
                            className="flex items-start gap-4 rounded-lg border border-border bg-card px-4 py-4"
                          >
                            <div className="mt-0.5 w-8 h-8 rounded-md bg-muted flex items-center justify-center shrink-0">
                              <Icon className="w-4 h-4 text-muted-foreground" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-medium text-foreground">{feature.name}</span>
                                {feature.experimental ? (
                                  <span className="text-[10px] font-medium uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400">
                                    Experimental
                                  </span>
                                ) : null}
                                <span
                                  className={cn(
                                    "text-[10px] font-medium uppercase tracking-wide px-1.5 py-0.5 rounded",
                                    feature.enabled
                                      ? "bg-green-500/15 text-green-400"
                                      : "bg-muted text-muted-foreground",
                                  )}
                                >
                                  {feature.enabled ? "Enabled" : "Disabled"}
                                </span>
                              </div>
                              <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                                {feature.description}
                              </p>
                            </div>
                            <Switch
                              checked={Boolean(feature.enabled)}
                              onCheckedChange={(checked) => void toggleFeature(feature.id, checked)}
                              disabled={saving}
                              aria-label={`Toggle ${feature.name}`}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
