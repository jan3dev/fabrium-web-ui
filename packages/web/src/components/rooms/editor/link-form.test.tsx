import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LinkForm, linkAddress } from "./link-form";

afterEach(cleanup);

it.each([
  ["https://a.org/x?y=1", "https://a.org/x?y=1"],
  [" example.com/docs ", "https://example.com/docs"],
  ["http://localhost:3000", "http://localhost:3000"],
  ["ana@example.com", "mailto:ana@example.com"],
  ["#next-steps", "#next-steps"],
  ["javascript:alert(1)", null],
  ["data:text/html,x.y", null],
  ["two words", null],
  ["plan", null],
])("reads the address %s", (typed, expected) => expect(linkAddress(typed)).toBe(expected));

it("keeps the form open with an error for a wrong address, and never submits a form around it", () => {
  const onSave = vi.fn();
  const outer = vi.fn();
  render(
    <div onSubmit={outer}>
      <LinkForm href="" onSave={onSave} onRemove={() => {}} />
    </div>,
  );
  const field = screen.getByRole("textbox", { name: "Link address" });
  fireEvent.change(field, { target: { value: "two words" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByRole("alert")).toBeInTheDocument();
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: "example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(onSave).toHaveBeenCalledWith("https://example.com");
  expect(outer).not.toHaveBeenCalled();
});
