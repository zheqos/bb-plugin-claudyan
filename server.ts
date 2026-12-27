import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  ACCENT_PRESET_IDS,
  CHAT_FONT_SIZE_OPTIONS,
  DEFAULT_SETTINGS,
  HEX_COLOR_RE,
  HOVER_ACCENT_OPTIONS,
  PROVIDER_LOGOS_OPTIONS,
  normalizeSettings,
  type ClaudyanSettings,
} from "./shared";

const KV_SETTINGS_KEY = "settings";
const REALTIME_CHANNEL = "settings";

const accentPresetSchema = z.enum(ACCENT_PRESET_IDS as [string, ...string[]]);

const customAccentSchema = z
  .string()
  .refine((value) => value === "" || HEX_COLOR_RE.test(value), {
    message: "Use #RRGGBB format (e.g. #d97757) or leave empty.",
  });

const hoverAccentSchema = z.enum(HOVER_ACCENT_OPTIONS);
const providerLogosSchema = z.enum(PROVIDER_LOGOS_OPTIONS);
const chatFontSizeSchema = z.enum(CHAT_FONT_SIZE_OPTIONS);

const settingsSnapshotSchema = z.object({
  accentPreset: z.string(),
  customAccent: z.string(),
  hoverAccent: z.string(),
  providerLogos: z.string(),
  chatFontSize: z.string(),
});

export const claudyanRpcContract = defineRpcContract({
  getSettings: {
    experimental_description: "Read current Claudyan appearance settings.",
    input: z.null(),
    output: settingsSnapshotSchema,
  },
  updateSettings: {
    experimental_description: "Update one or more Claudyan appearance settings.",
    input: z.object({
      accentPreset: accentPresetSchema.optional(),
      customAccent: customAccentSchema.optional(),
      hoverAccent: hoverAccentSchema.optional(),
      providerLogos: providerLogosSchema.optional(),
      chatFontSize: chatFontSizeSchema.optional(),
    }),
    output: settingsSnapshotSchema,
  },
  resetSettings: {
    experimental_description: "Reset all Claudyan settings to their defaults.",
    input: z.null(),
    output: settingsSnapshotSchema,
  },
});

export type ClaudyanRpcContract = typeof claudyanRpcContract;

export default async function plugin(bb: BbPluginApi) {
  async function readSettings(): Promise<ClaudyanSettings> {
    const stored = await bb.storage.kv.get<Record<string, string | number | boolean>>(
      KV_SETTINGS_KEY,
    );
    return normalizeSettings(stored);
  }

  // Serialise read-modify-write and reset across all open windows. A failed
  // write rejects only its caller, so the next patch can still run.
  let writes = Promise.resolve();
  function enqueue(write: () => Promise<ClaudyanSettings>) {
    const result = writes.then(write);
    writes = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  bb.rpc.register(claudyanRpcContract, {
    getSettings: async () => {
      await writes;
      return readSettings();
    },
    updateSettings: (patch) =>
      enqueue(async () => {
        const prev = await readSettings();
        const next = normalizeSettings({ ...prev, ...patch });
        await bb.storage.kv.set(KV_SETTINGS_KEY, next);
        bb.realtime.publish(REALTIME_CHANNEL, next);
        return next;
      }),
    resetSettings: () =>
      enqueue(async () => {
        await bb.storage.kv.delete(KV_SETTINGS_KEY);
        bb.realtime.publish(REALTIME_CHANNEL, DEFAULT_SETTINGS);
        return DEFAULT_SETTINGS;
      }),
  });
}
