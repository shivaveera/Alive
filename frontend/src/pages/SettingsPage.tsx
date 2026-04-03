import { useState, useEffect } from "react";
import { TopBar } from "@/components/layout/TopBar";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { trpcMutation, trpcQuery } from "@/lib/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";

const PROVIDERS = [
  { id: 'anthropic', name: 'Anthropic', placeholder: 'sk-ant-...' },
  { id: 'openai', name: 'OpenAI', placeholder: 'sk-...' },
  { id: 'gemini', name: 'Google Gemini', placeholder: 'AIza...' },
  { id: 'deepseek', name: 'DeepSeek', placeholder: 'sk-...' },
  { id: 'mistral', name: 'Mistral', placeholder: 'your-key...' },
  { id: 'dashscope', name: 'DashScope (Qwen, GLM, Kimi, MiniMax)', placeholder: 'sk-...' },
];

const SETTINGS_STORAGE_KEY = "ao-settings";

const settingsSections = [
  {
    title: "General",
    items: [
      { id: "auto-approve", label: "Auto-approve diffs", description: "Automatically approve agent-generated diffs without manual review", type: "toggle" as const, defaultValue: false },
      { id: "notifications", label: "Notifications", description: "Receive notifications when runs complete or fail", type: "toggle" as const, defaultValue: true },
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

function loadSettingsFromStorage(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export default function SettingsPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [values, setValues] = useState<Record<string, boolean>>(() => loadSettingsFromStorage());
  const [apiKeyValues, setApiKeyValues] = useState<Record<string, string>>({});
  const [savingProvider, setSavingProvider] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const { data: savedKeys = [] } = useQuery({
    queryKey: ['apiKeys'],
    queryFn: () => trpcQuery('provider.getApiKeys'),
  });

  const savedKeyMap = new Map(
    (savedKeys as any[]).map((k: any) => [k.provider, k])
  );

  const getValue = (id: string, defaultValue: boolean) =>
    values[id] !== undefined ? values[id] : defaultValue;

  const setValue = (id: string, value: boolean) =>
    setValues(prev => ({ ...prev, [id]: value }));

  const handleSaveKey = async (provider: string, apiKey: string) => {
    setSavingProvider(provider);
    try {
      await trpcMutation('provider.saveApiKey', { provider, apiKey });
      setApiKeyValues(prev => ({ ...prev, [provider]: '' }));
      await queryClient.invalidateQueries({ queryKey: ['apiKeys'] });
      toast({ title: 'API key saved', description: `${provider} key configured.` });
    } catch (e: any) {
      toast({ title: 'Save failed', description: e.message, variant: 'destructive' });
    } finally {
      setSavingProvider(null);
    }
  };

  const handleSave = async () => {
    setIsPending(true);
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(values));
      toast({ title: "Settings saved", description: "Your settings have been saved." });
    } catch (e: any) {
      toast({ title: "Save failed", description: e.message, variant: "destructive" });
    } finally {
      setIsPending(false);
    }
  };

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
                {section.items.map((item) => (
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
                    <Switch
                      id={item.id}
                      checked={getValue(item.id, item.defaultValue)}
                      onCheckedChange={(v) => setValue(item.id, v)}
                    />
                  </div>
                ))}
              </div>
            </div>
          ))}

          {/* API Configuration */}
          <div>
            <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground mb-4">
              API Configuration
            </h3>
            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-foreground">API Keys</h3>
              <p className="text-xs text-muted-foreground">Configure your LLM provider API keys to run agents.</p>
              {PROVIDERS.map((provider) => {
                const saved = savedKeyMap.get(provider.id) as any;
                const isConfigured = saved?.isValid;
                return (
                  <div key={provider.id} className="flex items-center gap-3 p-3 rounded-lg border border-border bg-card/50">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-sm font-medium text-foreground">{provider.name}</span>
                        {isConfigured ? (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-green-500/15 text-green-400 font-medium">
                            Configured {saved?.keyPreview ? `(${saved.keyPreview})` : ''}
                          </span>
                        ) : (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground">Not set</span>
                        )}
                      </div>
                      <input
                        type="password"
                        placeholder={provider.placeholder}
                        value={apiKeyValues[provider.id] ?? ''}
                        onChange={e => setApiKeyValues(prev => ({ ...prev, [provider.id]: e.target.value }))}
                        className="w-full text-xs bg-background border border-border rounded px-2 py-1.5 text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                      />
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="shrink-0 text-xs"
                      disabled={!apiKeyValues[provider.id] || savingProvider === provider.id}
                      onClick={() => handleSaveKey(provider.id, apiKeyValues[provider.id]!)}
                    >
                      {savingProvider === provider.id ? 'Saving…' : 'Save'}
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="pt-4">
            <Button onClick={handleSave} disabled={isPending}>Save Changes</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
