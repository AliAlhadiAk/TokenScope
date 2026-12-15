"use client";

import type { ComponentProps, ReactNode } from "react";
import * as RechartsPrimitive from "recharts";

import { cn } from "@/lib/utils";

export type ChartConfig = Record<string, { label: string; color: string }>;

type ChartContainerProps = ComponentProps<"div"> & {
  config: ChartConfig;
  children: ReactNode;
};

/** Exposes each series color as `--color-<key>` so charts reference theme variables. */
export function ChartContainer({ config, className, children, style, ...props }: ChartContainerProps): React.JSX.Element {
  const colors = Object.fromEntries(Object.entries(config).map(([key, value]) => [`--color-${key}`, value.color]));
  return (
    <div className={cn("h-64 w-full text-xs", className)} style={{ ...colors, ...style }} {...props}>
      <RechartsPrimitive.ResponsiveContainer width="100%" height="100%">
        {children as React.ReactElement}
      </RechartsPrimitive.ResponsiveContainer>
    </div>
  );
}

export const ChartTooltip = RechartsPrimitive.Tooltip;
export const ChartLegend = RechartsPrimitive.Legend;
