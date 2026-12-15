import { Button } from "@/components/ui/button";
import { formatCount } from "@/lib/format";

import type { Preview } from "./api";

const stamp = (iso: string): string => `${iso.slice(0, 16).replace("T", " ")} UTC`;

function skippedText(skipped: Preview["skipped"]): string {
  const parts = Object.entries(skipped)
    .filter(([, count]) => count > 0)
    .map(([reason, count]) => `${count} ${reason}`);
  return parts.length === 0 ? "none" : parts.join(", ");
}

type Props = { preview: Preview; busy: boolean; onCommit: () => void; onCancel: () => void };

/** What the file contains, shown before anything is stored. */
export function PreviewView({ preview, busy, onCommit, onCancel }: Props): React.JSX.Element {
  return (
    <section aria-label="Preview" className="space-y-3 rounded-md border p-4">
      <p className="text-sm">
        {formatCount(preview.requests)} requests from {formatCount(preview.records)} lines, {stamp(preview.from)} to {stamp(preview.to)} (end
        exclusive). They will be stored under <strong>history</strong>.
      </p>
      <p className="text-sm">
        Estimated cost covers {formatCount(preview.pricedCount)} priced requests; {formatCount(preview.unpricedCount)} are unpriced (counted,
        but without a dollar figure).
      </p>
      <p className="text-sm text-muted-foreground">
        Skipped lines: {skippedText(preview.skipped)}. Repeated snapshots merged: {formatCount(preview.groupedSnapshots)}.
      </p>
      <ul className="text-sm">
        {preview.models.map((entry) => (
          <li key={entry.model ?? "unknown"}>
            {entry.model ?? "unknown model"}: {formatCount(entry.requests)} requests
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Button onClick={onCommit} disabled={busy}>
          {busy ? "Importing" : "Import"}
        </Button>
        <Button variant="outline" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </section>
  );
}
