import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { TopBar } from "@/components/layout/TopBar";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { trpcMutation } from "@/lib/api";

const settingsSections = [
  {
    title: "General",
    items: [
      { id: "auto-approve", label: "Auto-approve diffs", description: "Automatically approve agent-generated diffs without manual review", type: "toggle" as const, defaultValue: false },
      { id: "notifications", label: "Notifications", description: "Receive notifications when runs complete or fail", type: "toggle" as const, defaultValue: true },
    ],
  },
  {
    title: "API Configuration",
    items: [
      { id: "api-key", label: "API Key", description: "Your API key for agent orchestration", type: "input" as const, placeholder: "sk-..." },
      { id: "model", label: "Default Model", description: "Model used for new agent sessions", type: "input" as const, placeholder: "gpt-4o" },
    ],
  },
  {
    title: "Workspace",
    items: [
      { id: "team-mode", label: "Team Mode", description: "Enable collaborative multi-user sessions", type: "toggle" as const, defaultValue: false },
      { id: "telemetry", label: "Usage Analytics", description: "Send anonymous usage data to improve the product", type: "toggle" as const, defaultValue: true },
    ],
  },
];

export default function SettingsPage() {
  const { toast } = useToast();
  const [values, setValues] = useState<Record<string, string | boolean>>({});

  const getValue = (id: string, defaultValue: string | boolean) =>
    values[id] !== undefined ? values[id] : defaultValue;

  const setValue = (id: string, value: string | boolean) =>
    setValues(prev => ({ ...prev, [id]: value }));

  const { mutate: handleSave, isPending } = useMutation({
    mutationFn: async () => {
      const apiKey = values["api-key"] as string;
      if (apiKey) {
        await trpcMutation('provider.saveApiKey', { provider: 'openai', apiKey });
      }
    },
    onSuccess: () => toast({ title: "Settings saved", description: "Your settings have been saved." }),
    onError: (e: any) => toast({ title: "Save failed", description: e.message, variant: "destructive" }),
  });

  return (
    <div className="flex flex-col h-screen">
      <TopBar title="Settings" />
      <div className="flex-1 overflow-y-auto scrollbar-thin">
        <div className="max-w-2xl mx-auto px-6 py-10 space-y-10">
          {settingsSections.map((section) => (
            <div key={section.title}>
              <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground mb-4">
                {section.title}
              </h3>
              <div className="space-y-1 rounded-lg border border-border overflow-hidden">
                {section.items.map((item, i) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between px-4 py-4 bg-card"
                  >
                    <div className="space-y-0.5 mr-4">
                      <Label htmlFor={item.id} className="text-sm font-medium text-foreground cursor-pointer">
                        {item.label}
                      </Label>
                      <p className="text-xs text-muted-foreground">{item.description}</p>
                    </div>
                    {item.type === "toggle" ? (
                      <Switch id={item.id} checked={!!getValue(item.id, item.defaultValue as boolean)} onCheckedChange={(v) => setValue(item.id, v)} />
                    ) : (
                      <Input
                        id={item.id}
                        placeholder={item.placeholder}
                        className="w-56 h-8 text-sm bg-muted border-border"
                        value={getValue(item.id, '') as string}
                        onChange={(e) => setValue(item.id, e.target.value)}
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
          <div className="pt-4">
            <Button onClick={() => handleSave()} disabled={isPending}>Save Changes</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
