// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const status = vi.hoisted(() => vi.fn());
const eventHandlers = vi.hoisted(
  () => new Map<string, (payload?: unknown) => void>(),
);
const unlisten = vi.hoisted(() => vi.fn());

vi.mock("../platform/ipc", () => ({
  auth: { customEndpointStatus: status },
}));

vi.mock("../platform/ipc-auth", () => ({
  CUSTOM_ENDPOINT_CHANGED: "custom-endpoint-changed",
}));

vi.mock("../platform/events", () => ({
  listenToThisWindow: vi.fn(
    (event: string, handler: (payload?: unknown) => void) => {
      eventHandlers.set(event, handler);
      return Promise.resolve(() => {
        eventHandlers.delete(event);
        unlisten();
      });
    },
  ),
}));

import {
  activeCustomModel,
  customModelLabel,
  mergeModelChoices,
  reconcileSavedModels,
  useCustomEndpoint,
  type CustomModelChoice,
} from "./custom-models";

function model(id: string, alias: string | null = null) {
  return { id, alias };
}

function endpoint(models: ReturnType<typeof model>[]) {
  return {
    base_url: "https://api.example/v1",
    api_key: null,
    has_api_key: true,
    models,
  };
}

function choice(
  id: string,
  selected: boolean,
  alias: string | null = null,
): CustomModelChoice {
  return { id, alias, selected };
}

describe("the custom endpoint's models", () => {
  it("falls back to its first enabled model when the saved choice is gone", () => {
    const models = [model("quick", "Quick Draft"), model("deep")];
    expect(activeCustomModel(models, "deep")?.id).toBe("deep");
    expect(activeCustomModel(models, "removed")?.id).toBe("quick");
    expect(activeCustomModel(models, "")?.id).toBe("quick");
    expect(activeCustomModel([], "quick")).toBeUndefined();
  });

  it("shows the alias when there is one, else the model id", () => {
    expect(customModelLabel(model("vendor/quick", "Quick Draft"))).toBe(
      "Quick Draft",
    );
    expect(customModelLabel(model("vendor/quick"))).toBe("vendor/quick");
  });
});

describe("the model picker's list", () => {
  it("keeps enabled models a refreshed catalog leaves out, and adds new ones disabled", () => {
    const choices = [
      choice("vendor/quick", true, "Quick Draft"),
      choice("vendor/removed", false),
    ];

    expect(
      mergeModelChoices(choices, [
        " vendor/quick ",
        "vendor/deep",
        "vendor/deep",
      ]),
    ).toEqual([
      choice("vendor/quick", true, "Quick Draft"),
      { id: "vendor/deep", alias: null, selected: false },
    ]);
  });

  it("takes the backend's trimmed aliases and drops a model it did not save", () => {
    const choices = [
      choice("vendor/quick", true, "  Quick Draft "),
      choice("vendor/archive", false),
      choice("vendor/duplicate", true),
    ];

    expect(
      reconcileSavedModels(choices, [
        model("vendor/quick", "Quick Draft"),
        model("vendor/deep", "Deep Review"),
      ]),
    ).toEqual([
      choice("vendor/quick", true, "Quick Draft"),
      choice("vendor/archive", false),
      { id: "vendor/deep", alias: "Deep Review", selected: true },
    ]);
  });
});

describe("the saved endpoint in the pickers", () => {
  beforeEach(() => {
    cleanup();
    status.mockReset();
    eventHandlers.clear();
    unlisten.mockReset();
  });

  afterEach(cleanup);

  it("does not read the endpoint until a custom provider needs it", () => {
    const { result } = renderHook(() => useCustomEndpoint(false));

    expect(result.current).toBeNull();
    expect(status).not.toHaveBeenCalled();
  });

  it("refreshes when another window saves the endpoint", async () => {
    status
      .mockResolvedValueOnce(endpoint([model("vendor/quick")]))
      .mockResolvedValueOnce(
        endpoint([model("vendor/quick"), model("vendor/deep", "Deep Review")]),
      );
    const { result } = renderHook(() => useCustomEndpoint(true));

    await waitFor(() => expect(result.current?.models).toHaveLength(1));
    const handler = eventHandlers.get("custom-endpoint-changed");
    expect(handler).toBeDefined();

    await act(async () => {
      handler?.(null);
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current?.models).toHaveLength(2));
    expect(result.current?.models[1].alias).toBe("Deep Review");
  });

  it("stops listening when the provider is no longer active", async () => {
    status.mockResolvedValue(endpoint([model("vendor/quick")]));
    const { result, unmount } = renderHook(() => useCustomEndpoint(true));

    await waitFor(() => expect(result.current).not.toBeNull());
    unmount();

    await waitFor(() => expect(eventHandlers.size).toBe(0));
    expect(unlisten).toHaveBeenCalled();
  });
});
