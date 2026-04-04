import { Outlet } from "react-router-dom";
import { useState } from "react";
import { Menu, X } from "lucide-react";
import { AppSidebar } from "./AppSidebar";

export function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <div className="flex min-h-screen w-full">
      {/* Mobile hamburger */}
      <button
        type="button"
        onClick={() => setSidebarOpen(true)}
        className="fixed top-3 left-3 z-50 md:hidden flex items-center justify-center w-9 h-9 rounded-lg bg-sidebar border border-sidebar-border text-foreground"
        aria-label="Open menu"
      >
        <Menu className="w-5 h-5" />
      </button>

      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar — always visible on md+, slide-in on mobile */}
      <div className={`
        fixed inset-y-0 left-0 z-50 w-[260px] transition-transform duration-200 ease-in-out
        md:translate-x-0
        ${sidebarOpen ? "translate-x-0" : "-translate-x-full"}
      `}>
        {/* Mobile close button */}
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="absolute top-3 right-3 z-10 md:hidden flex items-center justify-center w-7 h-7 rounded-md text-muted-foreground hover:text-foreground hover:bg-sidebar-accent"
          aria-label="Close menu"
        >
          <X className="w-4 h-4" />
        </button>
        <AppSidebar onNavigate={() => setSidebarOpen(false)} />
      </div>

      <main className="flex-1 md:ml-[260px] min-h-screen">
        <Outlet />
      </main>
    </div>
  );
}
