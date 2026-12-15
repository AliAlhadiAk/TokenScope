import Link from "next/link";

import { ImportForm } from "@/components/import/ImportForm";

export default function ImportPage(): React.JSX.Element {
  return (
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-6">
      <h1 className="text-2xl font-semibold">Import a session</h1>
      <p className="text-sm text-muted-foreground">
        Choose a <strong>finished</strong> Claude Code session file, up to 10 MB and 50,000 records. You see what it contains before anything is
        stored. Imported requests go to the <strong>history</strong> source, which is separate from the collected data and never added to it. A
        request that was imported before is kept as it was.
      </p>
      <ImportForm />
      <Link href="/" className="text-sm underline">
        Back to the dashboard
      </Link>
    </main>
  );
}
