import { TopBar } from "@/components/layout/TopBar";
import { cn } from "@/lib/utils";
import { Check, Clock, Zap, GitBranch, Shield, Globe } from "lucide-react";

const features = [
  { icon: Zap, title: "Multi-Agent Orchestration", description: "Run multiple specialized agents in parallel with intelligent task routing and dependency resolution.", status: "active" },
  { icon: GitBranch, title: "Diff Review & Promotion", description: "Review agent-generated diffs with unified view, approve changes, and promote to your codebase.", status: "active" },
  { icon: Shield, title: "Automated Testing", description: "Agents automatically generate and run tests for their changes. View results inline.", status: "active" },
  { icon: Globe, title: "Workspace Sync", description: "Connect local or remote workspaces. Agents read and write files directly in your project.", status: "active" },
  { icon: Clock, title: "Run History & Timeline", description: "Full audit trail of every agent action, diff, test, and decision across all runs.", status: "beta" },
  { icon: Check, title: "Team Collaboration", description: "Multi-user sessions with shared context, chat history, and role-based permissions.", status: "coming" },
];

export default function FeaturesPage() {
  return (
    <div className="flex flex-col h-screen">
      <TopBar title="Features" />
      <div className="flex-1 overflow-y-auto scrollbar-thin">
        <div className="max-w-2xl mx-auto px-6 py-10 space-y-8">
          <div>
            <h2 className="text-lg font-semibold text-foreground tracking-tight">Platform Features</h2>
            <p className="text-sm text-muted-foreground mt-1">Current capabilities and what's coming next.</p>
          </div>

          <div className="space-y-3">
            {features.map((feature) => (
              <div
                key={feature.title}
                className="flex items-start gap-4 rounded-lg border border-border bg-card px-4 py-4"
              >
                <div className="mt-0.5 w-8 h-8 rounded-md bg-muted flex items-center justify-center shrink-0">
                  <feature.icon className="w-4 h-4 text-muted-foreground" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-foreground">{feature.title}</span>
                    <span
                      className={cn(
                        "text-[10px] font-medium uppercase tracking-wide px-1.5 py-0.5 rounded",
                        feature.status === "active" && "bg-success/10 text-success",
                        feature.status === "beta" && "bg-warning/10 text-warning",
                        feature.status === "coming" && "bg-muted text-muted-foreground"
                      )}
                    >
                      {feature.status === "coming" ? "Coming Soon" : feature.status}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{feature.description}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
