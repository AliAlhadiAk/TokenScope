import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ChartTable } from "@/components/dashboard/ChartTable";
import { Figures } from "@/components/dashboard/Figures";
import { Header } from "@/components/dashboard/Header";
import { ModelsTable, type ModelRowView } from "@/components/dashboard/ModelsTable";
import { PanelError } from "@/components/dashboard/PanelError";
import { StatusLine } from "@/components/dashboard/StatusLine";
import { UnpricedModels } from "@/components/dashboard/UnpricedModels";
import { toChartRows } from "@/components/dashboard/chart-rows";
import type { TotalsView } from "@/components/dashboard/view";
import { parseDashboardParams } from "@/components/dashboard/view";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  refresh.mockClear();
});

const bounds = { source: "demo", from: "2026-03-01T00:00:00.000Z", to: "2026-03-08T00:00:00.000Z" } as const;
const tokens = { input: 1000, output: 500, cacheRead: 200, cacheWrite: 100 };

function totals(overrides: Partial<TotalsView> = {}): TotalsView {
  return { requests: 430, tokens, costMicrodollars: 12_340_000, pricedCount: 412, unpricedCount: 18, ...overrides };
}

describe("Figures", () => {
  it("shows the estimate with coverage beside it, and the source and bounds", () => {
    render(<Figures totals={totals()} bounds={bounds} />);
    expect(screen.getByText("~$12.34")).toBeDefined();
    expect(screen.getByText(/412 of 430 priced/)).toBeDefined();
    expect(screen.getByText("demo")).toBeDefined();
    expect(screen.getByText(/2026-03-01 00:00 to 2026-03-08 00:00 UTC/)).toBeDefined();
  });

  it("renders an unpriced total as unpriced, never $0", () => {
    render(<Figures totals={totals({ costMicrodollars: null, pricedCount: 0, unpricedCount: 430 })} bounds={bounds} />);
    expect(screen.getByText("unpriced")).toBeDefined();
    expect(screen.getByText(/0 of 430 priced/)).toBeDefined();
    expect(document.body.textContent).not.toMatch(/\$0/);
  });

  it("explains how to get data when empty", () => {
    render(<Figures totals={totals({ requests: 0, costMicrodollars: null, pricedCount: 0, unpricedCount: 0 })} bounds={bounds} />);
    expect(screen.getByRole("status").textContent).toMatch(/pnpm demo:seed/);
  });
});

describe("ModelsTable", () => {
  const rows: ModelRowView[] = [
    { model: "claude-a", ...totals({ requests: 10, costMicrodollars: 5_000_000 }) },
    { model: "claude-b", ...totals({ requests: 50, costMicrodollars: null, pricedCount: 0, unpricedCount: 50 }) },
  ];

  it("sorts by a column on click and shows unpriced rows as unpriced", async () => {
    render(<ModelsTable rows={rows} />);
    const firstModel = (): string | null => within(screen.getAllByRole("row")[1] as HTMLElement).getAllByRole("cell")[0]?.textContent ?? null;
    expect(firstModel()).toBe("claude-b");
    await userEvent.click(screen.getByRole("button", { name: "Model" }));
    expect(screen.getByRole("columnheader", { name: "Model" }).getAttribute("aria-sort")).toBe("descending");
    await userEvent.click(screen.getByRole("button", { name: "Model" }));
    expect(firstModel()).toBe("claude-a");
    expect(within(screen.getAllByRole("row")[2] as HTMLElement).getByText("unpriced")).toBeDefined();
  });
});

describe("UnpricedModels", () => {
  it("lists models and says their cost is not in the total", () => {
    render(<UnpricedModels rows={[{ model: "claude-x", requests: 7 }]} />);
    expect(screen.getByText(/claude-x/)).toBeDefined();
    expect(screen.getByText(/not in the dollar total/)).toBeDefined();
  });

  it("renders nothing when there are none", () => {
    const { container } = render(<UnpricedModels rows={[]} />);
    expect(container.innerHTML).toBe("");
  });
});

describe("ChartTable", () => {
  it("has the same values as the chart rows", () => {
    const points = [
      { bucket: "2026-03-01T00:00:00.000Z", partial: true, ...totals({ requests: 3, costMicrodollars: null, pricedCount: 0, unpricedCount: 3 }) },
      { bucket: "2026-03-02T00:00:00.000Z", partial: false, ...totals() },
    ];
    const rows = toChartRows(points);
    render(<ChartTable rows={rows} />);
    const body = screen.getAllByRole("row").slice(1);
    expect(body).toHaveLength(rows.length);
    rows.forEach((row, index) => {
      const cells = (body[index] as HTMLTableRowElement).cells;
      expect(cells[0]?.textContent).toBe(`${row.label}${row.partial ? " (partial)" : ""}`);
      expect(cells[1]?.textContent).toBe(row.requests.toLocaleString("en-US"));
      expect(cells[5]?.textContent).toBe(row.tokens.cacheWrite.toLocaleString("en-US"));
    });
    expect((body[0] as HTMLTableRowElement).cells[6]?.textContent).toBe("unpriced");
    expect((body[1] as HTMLTableRowElement).cells[6]?.textContent).toBe("~$12.34");
    expect(rows[1]?.totalTokens).toBe(1800);
  });
});

describe("StatusLine", () => {
  it("says status is unavailable when the route fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    render(<StatusLine />);
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Collector status unavailable"));
  });

  it("shows the last scan and a pending refresh", async () => {
    const body = { data: { lastScanAt: "2026-03-01T10:00:00.000Z", refreshPending: true } };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(body) }));
    render(<StatusLine />);
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/last scan 2026-03-01 10:00:00 UTC · Totals are updating/));
  });

  it("requests only this app's own path", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false });
    vi.stubGlobal("fetch", fetchMock);
    render(<StatusLine />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith("/api/"))).toBe(true);
  });
});

describe("PanelError", () => {
  it("offers a retry that refreshes the page data", async () => {
    render(<PanelError what="totals" />);
    expect(screen.getByRole("alert").textContent).toMatch(/Could not load totals/);
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refresh).toHaveBeenCalledOnce();
  });
});

describe("Header", () => {
  it("keeps the range when the source changes and marks the current source", () => {
    const view = parseDashboardParams({ source: "demo", range: "30d" }, new Date("2026-03-10T12:00:00Z"));
    render(<Header view={view} />);
    const live = within(screen.getByRole("navigation", { name: "Source" })).getByRole("link", { name: "live" });
    expect(live.getAttribute("href")).toBe("/?source=live&range=30d");
    expect(
      within(screen.getByRole("navigation", { name: "Source" })).getByRole("link", { name: "demo" }).getAttribute("aria-current"),
    ).toBe("true");
    expect(screen.getByText("2026-03-10 12:00 UTC")).toBeDefined();
  });
});
