import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DesignSystemChip } from "./design-system-chip";

describe("<DesignSystemChip />", () => {
  it("names the active design system", () => {
    render(<DesignSystemChip name="Northwind" />);
    expect(screen.getByTestId("design-system-chip")).toHaveTextContent("Northwind");
  });

  it("renders nothing without one", () => {
    const { container } = render(<DesignSystemChip name={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
