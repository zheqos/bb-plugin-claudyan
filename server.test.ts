import { describe, expect, it, vi } from "vitest";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import plugin from "./server";

describe("Claudyan settings storage", () => {
  it("preserves nonoverlapping patches issued together", async () => {
    const { bb, harness } = createFakePluginHost({ pluginId: "claudyan" });
    try {
      await plugin(bb);
      const { callRpc } = harness.behavior;
      await Promise.all([
        callRpc("updateSettings", { accentPreset: "purple" }),
        callRpc("updateSettings", { chatFontSize: "18" }),
      ]);
      expect(await callRpc("getSettings", null)).toMatchObject({
        accentPreset: "purple",
        chatFontSize: "18",
      });
    } finally {
      await harness.lifecycle.dispose();
    }
  });

  it("serialises a reset after writes and recovers from a storage failure", async () => {
    const { bb, harness } = createFakePluginHost({ pluginId: "claudyan" });
    try {
      await plugin(bb);
      const { callRpc } = harness.behavior;
      const write = vi
        .spyOn(bb.storage.kv, "set")
        .mockRejectedValueOnce(new Error("Disk unavailable"));
      await expect(
        callRpc("updateSettings", { chatFontSize: "18" }),
      ).rejects.toThrow();
      write.mockRestore();
      await Promise.all([
        callRpc("updateSettings", { accentPreset: "green" }),
        callRpc("resetSettings", null),
        callRpc("updateSettings", { chatFontSize: "19" }),
      ]);
      expect(await callRpc("getSettings", null)).toMatchObject({
        accentPreset: "blue",
        chatFontSize: "19",
      });
    } finally {
      await harness.lifecycle.dispose();
    }
  });
});
