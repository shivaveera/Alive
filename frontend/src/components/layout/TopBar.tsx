import { ReactNode } from "react";

interface TopBarProps {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}

export function TopBar({ title, subtitle, actions }: TopBarProps) {
  return (
    <header className="h-14 border-b border-border flex items-center justify-between pl-14 md:pl-6 pr-6 shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <h1 className="text-sm font-semibold text-foreground truncate">{title}</h1>
        {subtitle && (
          <>
            <span className="text-border hidden sm:inline">/</span>
            <span className="text-sm text-muted-foreground hidden sm:inline truncate">{subtitle}</span>
          </>
        )}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  );
}
