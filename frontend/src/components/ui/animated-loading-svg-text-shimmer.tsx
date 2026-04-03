"use client";

import * as React from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

let cachedPathLength = 0;

interface LoaderProps extends React.SVGProps<SVGSVGElement> {
  size?: number | string;
  strokeWidth?: number | string;
}

export const Loader = React.forwardRef<SVGSVGElement, LoaderProps>(
  ({ className, size = 64, strokeWidth = 2, ...props }, ref) => {
    const pathRef = React.useRef<SVGPathElement>(null);
    const [pathLength, setPathLength] = React.useState<number>(cachedPathLength);

    React.useEffect(() => {
      if (!cachedPathLength && pathRef.current) {
        cachedPathLength = pathRef.current.getTotalLength();
        setPathLength(cachedPathLength);
      }
    }, []);

    const isReady = pathLength > 0;

    return (
      <svg
        ref={ref}
        role="status"
        aria-label="Loading"
        viewBox="0 0 19 19"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        className={cn("text-current", className)}
        {...props}
      >
        <path
          ref={pathRef}
          d="M4.43431 2.42415C-0.789139 6.90104 1.21472 15.2022 8.434 15.9242C15.5762 16.6384 18.8649 9.23035 15.9332 4.5183C14.1316 1.62255 8.43695 0.0528911 7.51841 3.33733C6.48107 7.04659 15.2699 15.0195 17.4343 16.9241"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          style={
            isReady
              ? ({
                  strokeDasharray: pathLength,
                  strokeDashoffset: pathLength,
                  animation: "loader-draw-stroke 2.5s ease-in-out infinite",
                } as React.CSSProperties)
              : undefined
          }
          className={cn("transition-opacity duration-300", isReady ? "opacity-100" : "opacity-0")}
        />
      </svg>
    );
  },
);
Loader.displayName = "Loader";

export interface LoadingBreadcrumbProps {
  text?: string;
  className?: string;
}

export function LoadingBreadcrumb({
  text = "Thinking",
  className,
}: LoadingBreadcrumbProps) {
  return (
    <>
      <style>{`
        @keyframes loader-draw-stroke {
          0% {
            stroke-dashoffset: var(--path-length, 120);
          }
          50% {
            stroke-dashoffset: 0;
          }
          100% {
            stroke-dashoffset: calc(var(--path-length, 120) * -1);
          }
        }
        @keyframes loading-text-shimmer {
          0% {
            background-position: -100% center;
          }
          100% {
            background-position: 100% center;
          }
        }
      `}</style>
      <div
        className={cn(
          "flex items-center gap-2 text-[13px] font-medium tracking-wide text-foreground/85",
          className,
        )}
      >
        <Loader size={18} strokeWidth={2.5} className="text-primary/80" />
        <span
          className="bg-[length:200%_auto] bg-clip-text text-transparent"
          style={{
            backgroundImage:
              "linear-gradient(90deg, hsl(var(--muted-foreground)) 0%, hsl(var(--muted-foreground)) 40%, hsl(var(--foreground)) 50%, hsl(var(--muted-foreground)) 60%, hsl(var(--muted-foreground)) 100%)",
            animation: "loading-text-shimmer 2s ease-in-out infinite",
          }}
        >
          {text}
        </span>
        <ChevronRight size={14} className="text-muted-foreground/70" />
      </div>
    </>
  );
}

export default LoadingBreadcrumb;
