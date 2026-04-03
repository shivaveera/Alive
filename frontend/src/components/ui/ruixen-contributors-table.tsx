"use client";

import { useMemo, useState } from "react";
import { Eye, Filter } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface FileContributor {
  id: string;
  name: string;
  role?: string | null;
  color?: string | null;
  summary?: string | null;
  contributionCount?: number;
}

export interface FileContributionRow {
  id: string;
  filePath: string;
  status: string;
  changeType: string;
  updatedAt: string;
  contributors: FileContributor[];
}

interface ContributorsTableProps {
  data: FileContributionRow[];
  className?: string;
  selectedPath?: string | null;
  onPreview?: (filePath: string) => void;
  title?: string;
  description?: string;
  emptyMessage?: string;
}

const allColumns = [
  "File",
  "Change",
  "Contributors",
  "Updated",
  "Status",
  "Preview",
] as const;

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

function statusBadgeClass(status: string) {
  if (status === "promoted") return "bg-emerald-500 text-white";
  if (status === "approved") return "bg-sky-500 text-white";
  if (status === "rejected") return "bg-rose-500 text-white";
  if (status === "artifact") return "bg-violet-500 text-white";
  return "bg-amber-500 text-black";
}

export default function ContributorsTable({
  data,
  className,
  selectedPath,
  onPreview,
  title = "Agent Contributions",
  description,
  emptyMessage = "No matching contribution records yet.",
}: ContributorsTableProps) {
  const [visibleColumns, setVisibleColumns] = useState<string[]>([...allColumns]);
  const [pathFilter, setPathFilter] = useState("");
  const [agentFilter, setAgentFilter] = useState("");

  const filteredData = useMemo(() => {
    return data.filter((row) => {
      const matchesPath =
        !pathFilter ||
        row.filePath.toLowerCase().includes(pathFilter.toLowerCase());
      const matchesAgent =
        !agentFilter ||
        row.contributors.some((contributor) =>
          contributor.name.toLowerCase().includes(agentFilter.toLowerCase()),
        );

      return matchesPath && matchesAgent;
    });
  }, [agentFilter, data, pathFilter]);

  const toggleColumn = (column: string) => {
    setVisibleColumns((previous) =>
      previous.includes(column)
        ? previous.filter((value) => value !== column)
        : [...previous, column],
    );
  };

  return (
    <div className={cn("space-y-4 rounded-lg border border-border bg-background/80 p-4", className)}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-foreground">{title}</p>
          <p className="text-xs text-muted-foreground">
            {description ??
              (selectedPath
                ? `Changes affecting ${selectedPath}`
                : "Which agents changed, created, or contributed to each file.")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={pathFilter}
            onChange={(event) => setPathFilter(event.target.value)}
            placeholder="Filter by file..."
            className="h-9 w-[220px]"
          />
          <Input
            value={agentFilter}
            onChange={(event) => setAgentFilter(event.target.value)}
            placeholder="Filter by agent..."
            className="h-9 w-[180px]"
          />

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="gap-2">
                <Filter className="h-3.5 w-3.5" />
                Columns
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-44">
              {allColumns.map((column) => (
                <DropdownMenuCheckboxItem
                  key={column}
                  checked={visibleColumns.includes(column)}
                  onCheckedChange={() => toggleColumn(column)}
                >
                  {column}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <Table className="w-full">
        <TableHeader>
          <TableRow>
            {visibleColumns.includes("File") && <TableHead>File</TableHead>}
            {visibleColumns.includes("Change") && <TableHead>Change</TableHead>}
            {visibleColumns.includes("Contributors") && <TableHead>Contributors</TableHead>}
            {visibleColumns.includes("Updated") && <TableHead>Updated</TableHead>}
            {visibleColumns.includes("Status") && <TableHead>Status</TableHead>}
            {visibleColumns.includes("Preview") && <TableHead className="text-right">Preview</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {filteredData.length > 0 ? (
            filteredData.map((row) => (
              <TableRow key={row.id}>
                {visibleColumns.includes("File") && (
                  <TableCell className="max-w-[340px]">
                    <div className="font-mono text-xs text-foreground">{row.filePath}</div>
                  </TableCell>
                )}
                {visibleColumns.includes("Change") && (
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                    {row.changeType}
                  </TableCell>
                )}
                {visibleColumns.includes("Contributors") && (
                  <TableCell>
                    <TooltipProvider>
                      <div className="flex -space-x-2">
                        {row.contributors.map((contributor) => (
                          <Tooltip key={contributor.id}>
                            <TooltipTrigger asChild>
                              <Avatar
                                className="h-8 w-8 border-2 border-background ring-1 ring-border"
                                style={{
                                  backgroundColor: contributor.color ?? "hsl(var(--muted))",
                                }}
                              >
                                <AvatarFallback className="text-[10px] font-semibold text-white">
                                  {initials(contributor.name)}
                                </AvatarFallback>
                              </Avatar>
                            </TooltipTrigger>
                            <TooltipContent className="max-w-[240px] space-y-1">
                              <p className="font-medium">{contributor.name}</p>
                              {contributor.role ? (
                                <p className="text-xs text-muted-foreground">{contributor.role}</p>
                              ) : null}
                              {typeof contributor.contributionCount === "number" ? (
                                <p className="text-xs text-muted-foreground">
                                  {contributor.contributionCount} contribution
                                  {contributor.contributionCount === 1 ? "" : "s"}
                                </p>
                              ) : null}
                              {contributor.summary ? (
                                <p className="text-xs leading-relaxed text-muted-foreground">
                                  {contributor.summary}
                                </p>
                              ) : null}
                            </TooltipContent>
                          </Tooltip>
                        ))}
                      </div>
                    </TooltipProvider>
                  </TableCell>
                )}
                {visibleColumns.includes("Updated") && (
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                    {row.updatedAt}
                  </TableCell>
                )}
                {visibleColumns.includes("Status") && (
                  <TableCell className="whitespace-nowrap">
                    <Badge className={cn("capitalize", statusBadgeClass(row.status))}>
                      {row.status}
                    </Badge>
                  </TableCell>
                )}
                {visibleColumns.includes("Preview") && (
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="gap-2"
                      onClick={() => onPreview?.(row.filePath)}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Open
                    </Button>
                  </TableCell>
                )}
              </TableRow>
            ))
          ) : (
            <TableRow>
              <TableCell colSpan={visibleColumns.length} className="py-10 text-center text-sm text-muted-foreground">
                {emptyMessage}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}
