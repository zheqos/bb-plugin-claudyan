// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, fireEvent, waitFor } from "@testing-library/react";
import { DEFAULT_SETTINGS, type ClaudyanSettings } from "./shared";

afterEach(() => {
  vi.useRealTimers();
});

describe("Claudyan user changes", () => {
  it("does not let late initial data replace more recent realtime settings", async () => {
    const app = await loadPluginApp(() => import("./app"));
    let resolve!: (value: ClaudyanSettings) => void;
    const first = new Promise<ClaudyanSettings>((done) => {
      resolve = done;
    });
    const slot = renderSlot(
      app.settingsSections[0]!,
      {},
      { rpc: { getSettings: () => first } },
    );
    try {
      const selected = () =>
        slot.getByRole("radio", { name: "Orange" }).getAttribute("aria-checked");
      await slot.behavior.emitRealtime("settings", {
        ...DEFAULT_SETTINGS,
        accentPreset: "orange",
      });
      expect(selected()).toBe("true");
      await act(async () => {
        resolve(DEFAULT_SETTINGS);
        await first;
      });
      expect(selected()).toBe("true");
    } finally {
      slot.lifecycle.unmount();
    }
  });

  it("keeps the newer preset when the previous color picker is debouncing", async () => {
    const app = await loadPluginApp(() => import("./app"));
    vi.useFakeTimers();
    const slot = renderSlot(
      app.settingsSections[0]!,
      {},
      {
        rpc: {
          getSettings: () => DEFAULT_SETTINGS,
          updateSettings: (patch) => ({ ...DEFAULT_SETTINGS, ...(patch as object) }),
        },
      },
    );
    try {
      await act(async () => {
        await Promise.resolve();
      });
      fireEvent.change(slot.getByLabelText("Pick custom accent color"), {
        target: { value: "#123456" },
      });
      fireEvent.click(slot.getByRole("radio", { name: "Purple" }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(150);
      });
      const writes = slot.inspection.rpcCalls.filter(
        (c) => c.method === "updateSettings",
      );
      expect(writes.map((c) => c.input)).toEqual([{ accentPreset: "purple" }]);
      expect(
        slot.getByRole("radio", { name: "Purple" }).getAttribute("aria-checked"),
      ).toBe("true");
    } finally {
      slot.lifecycle.unmount();
    }
  });

  it("restores confirmed values after a failure and accepts the next update", async () => {
    const app = await loadPluginApp(() => import("./app"));
    let writes = 0;
    const original = { ...DEFAULT_SETTINGS, accentPreset: "pink" };
    const slot = renderSlot(
      app.settingsSections[0]!,
      {},
      {
        rpc: {
          getSettings: () => original,
          updateSettings: (patch) => {
            if (++writes === 1) throw new Error("Offline");
            return { ...original, ...(patch as object) };
          },
          resetSettings: () => {
            throw new Error("Offline");
          },
        },
      },
    );
    try {
      const radio = (name: string) => slot.getByRole("radio", { name });
      await act(async () => {});
      fireEvent.click(radio("Purple"));
      await slot.findByRole("alert");
      expect(radio("Pink").getAttribute("aria-checked")).toBe("true");
      await act(async () => {
        fireEvent.click(radio("Orange"));
      });
      expect(radio("Orange").getAttribute("aria-checked")).toBe("true");
      expect(Boolean(slot.queryByRole("alert"))).toBe(false);
      fireEvent.click(slot.getByText("Reset defaults"));
      await slot.findByRole("alert");
      expect(radio("Orange").getAttribute("aria-checked")).toBe("true");
    } finally {
      slot.lifecycle.unmount();
    }
  });

  it("shares one initial read across the two consumers and refreshes after reconnect", async () => {
    const app = await loadPluginApp(() => import("./app"));
    const Overlay = app.appOverlays[0]!.component;
    const Section = app.settingsSections[0]!.component;
    let reads = 0;
    const slot = renderSlot(
      {
        ...app.settingsSections[0]!,
        component: () => (
          <>
            <Overlay />
            <Section />
          </>
        ),
      },
      {},
      {
        rpc: {
          getSettings: () => ({
            ...DEFAULT_SETTINGS,
            chatFontSize: ++reads === 1 ? "14" : "17",
          }),
        },
      },
    );
    try {
      await slot.findByText("14px");
      expect(reads).toBe(1);
      await slot.behavior.setRealtimeConnectionState("reconnecting");
      await slot.behavior.setRealtimeConnectionState("connected");
      await slot.findByText("17px");
      expect(reads).toBe(2);
    } finally {
      slot.lifecycle.unmount();
    }
  });

  it("keeps a write made before the first read resolves, even without realtime", async () => {
    const app = await loadPluginApp(() => import("./app"));
    let load!: (s: ClaudyanSettings) => void;
    let save!: (s: ClaudyanSettings) => void;
    const initial = new Promise<ClaudyanSettings>((resolve) => {
      load = resolve;
    });
    const updated = new Promise<ClaudyanSettings>((resolve) => {
      save = resolve;
    });
    const slot = renderSlot(
      app.settingsSections[0]!,
      {},
      {
        rpc: { getSettings: () => initial, updateSettings: () => updated },
      },
    );
    try {
      const orange = () => slot.getByRole("radio", { name: "Orange" });
      await act(async () => {
        fireEvent.click(orange());
      });
      await act(async () => {
        load(DEFAULT_SETTINGS);
      });
      expect(orange().getAttribute("aria-checked")).toBe("true");
      await act(async () => {
        save({ ...DEFAULT_SETTINGS, accentPreset: "orange" });
      });
      expect(orange().getAttribute("aria-checked")).toBe("true");
    } finally {
      slot.lifecycle.unmount();
    }
  });

  it("removes and reapplies overrides when bb replaces the theme text in place", async () => {
    const app = await loadPluginApp(() => import("./app"));
    const theme = document.createElement("style");
    theme.id = "bb-app-theme";
    theme.textContent = ":root { --cc-l: 32px; }";
    document.head.appendChild(theme);
    const override = () => document.getElementById("claudyan-settings-overrides");
    const slot = renderSlot(
      app.appOverlays[0]!,
      {},
      {
        rpc: { getSettings: () => ({ ...DEFAULT_SETTINGS, chatFontSize: "18" }) },
      },
    );
    try {
      await waitFor(() => expect(override()?.textContent).toContain("18px"));
      theme.textContent = ":root { --other-theme: 1; }";
      await waitFor(() => expect(Boolean(override())).toBe(false));
      theme.textContent = ":root { --cc-l: 32px; }";
      await waitFor(() => expect(override()?.textContent).toContain("18px"));
    } finally {
      slot.lifecycle.unmount();
      theme.remove();
    }
    expect(Boolean(override())).toBe(false);
  });

  it("loads settings before realtime connects without an extra read on first connection", async () => {
    const app = await loadPluginApp(() => import("./app"));
    let reads = 0;
    const slot = renderSlot(
      app.settingsSections[0]!,
      {},
      {
        realtimeConnectionState: "connecting",
        rpc: {
          getSettings: () => {
            reads++;
            return { ...DEFAULT_SETTINGS, chatFontSize: "19" };
          },
        },
      },
    );
    try {
      await act(async () => {
        await Promise.resolve();
      });
      expect(reads).toBe(1);
      expect(slot.getByText("19px")).toBeTruthy();
      await slot.behavior.setRealtimeConnectionState("connected");
      expect(reads).toBe(1);
    } finally {
      slot.lifecycle.unmount();
    }
  });
});
