import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Button } from "@/components/ui/button";

describe("Button", () => {
  it("renders its label as an accessible button", () => {
    render(<Button>Refresh</Button>);

    expect(screen.getByRole("button", { name: "Refresh" })).toBeDefined();
  });
});
