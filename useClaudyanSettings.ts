import {
  useRealtime,
  useRealtimeConnectionState,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { useEffect, useSyncExternalStore } from "react";
import type { ClaudyanRpcContract } from "./server";
import { DEFAULT_SETTINGS, normalizeSettings, type ClaudyanSettings } from "./shared";

type Patch = Partial<ClaudyanSettings>;
interface Snapshot {
  settings: ClaudyanSettings;
  isLoading: boolean;
  error: string | null;
}

// The app overlay and the settings section share one confirmed snapshot.
// Replay pending edits over it so an older acknowledgement can't undo a click.
const listeners = new Set<() => void>();
const pending: Patch[] = [];
let confirmed = DEFAULT_SETTINGS;
let snapshot: Snapshot = { settings: confirmed, isLoading: true, error: null };
let realtimeVersion = 0;
let needsRead = true;
let reading: object | null = null;
let saves = Promise.resolve();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      reading = null;
      needsRead = true;
    }
  };
}

function getSnapshot() {
  return snapshot;
}

function publish(error: string | null = null) {
  let settings = confirmed;
  for (const patch of pending)
    settings = normalizeSettings({ ...settings, ...patch });
  snapshot = { settings, isLoading: false, error };
  for (const notify of listeners) notify();
}

function confirm(raw: Record<string, string | number | boolean>) {
  reading = null; // An earlier getSettings response is now obsolete.
  confirmed = normalizeSettings(raw);
  needsRead = false;
  publish();
}

export function useClaudyanSettings() {
  const rpc = useRpc<ClaudyanRpcContract>();
  const connection = useRealtimeConnectionState();
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    if (connection === "reconnecting") {
      reading = null;
      needsRead = true;
      return;
    }
    if (!needsRead || reading) return;
    const request = {};
    reading = request;
    void rpc.call("getSettings", null).then(
      (saved) => {
        if (reading === request) confirm(saved);
      },
      () => {
        if (reading !== request) return;
        reading = null;
        publish("Could not load appearance settings.");
      },
    );
  }, [rpc, connection]);

  useRealtime("settings", (payload) => {
    if (payload && typeof payload === "object") {
      realtimeVersion++;
      confirm(payload as Record<string, string | number | boolean>);
    }
  });

  function save(patch: Patch | null) {
    pending.push(patch ?? DEFAULT_SETTINGS);
    publish();
    saves = saves.then(async () => {
      const startedAt = realtimeVersion;
      try {
        const saved = patch
          ? await rpc.call("updateSettings", patch)
          : await rpc.call("resetSettings", null);
        pending.shift();
        if (realtimeVersion === startedAt) confirm(saved);
        else publish(); // Realtime has already delivered the confirmed state.
      } catch {
        pending.shift();
        publish("Could not save appearance settings. Please try again.");
      }
    });
    return saves;
  }

  return { ...state, update: save, reset: () => save(null) };
}
