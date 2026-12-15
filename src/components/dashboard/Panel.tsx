import type { ReactNode } from "react";

import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

type PanelProps = { title: string; description?: ReactNode; children: ReactNode };

export function Panel({ title, description, children }: PanelProps): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <h2 className="font-semibold leading-none tracking-tight">{title}</h2>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export function PanelEmpty({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <p role="status" className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
      {children}
    </p>
  );
}

export function PanelSkeleton({ title, height = "h-40" }: { title: string; height?: string }): React.JSX.Element {
  return (
    <Panel title={title}>
      <div role="status" aria-label={`Loading ${title}`} className="space-y-2">
        <Skeleton className={`${height} w-full`} />
      </div>
    </Panel>
  );
}
