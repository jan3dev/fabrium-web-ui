import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DEVELOPER_MODE_STORAGE_KEY, setDeveloperMode, useDeveloperMode } from "./use-developer-mode";

afterEach(() => act(() => setDeveloperMode(false)));

describe("useDeveloperMode", () => {
  it("is off by default", () => {
    expect(renderHook(() => useDeveloperMode()).result.current).toBe(false);
  });

  it("follows the setting and keeps it on this browser", () => {
    const { result } = renderHook(() => useDeveloperMode());
    act(() => setDeveloperMode(true));
    expect(result.current).toBe(true);
    expect(localStorage.getItem(DEVELOPER_MODE_STORAGE_KEY)).toBe("on");
  });
});
