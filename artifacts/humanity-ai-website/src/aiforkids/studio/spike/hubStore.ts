/**
 * Kids AI Studio — one hub connection for the whole Robotics Lab.
 *
 * The Code Lab's Hub tab, the mission's build steps and the test steps all
 * look at the same hub, so the connection lives here, outside any component,
 * with a tiny subscribe/notify so each of them re-renders when the hub reports.
 */
import { SpikeHub, type HubLive, type HubStatus } from "./ble";

type Snapshot = { hub: SpikeHub | null; status: HubStatus; detail: string | null; live: HubLive | null; console: string[] };

let snapshot: Snapshot = { hub: null, status: "off", detail: null, live: null, console: [] };
const listeners = new Set<(s: Snapshot) => void>();

function emit() {
  for (const l of listeners) l(snapshot);
}

export function hubSnapshot(): Snapshot {
  return snapshot;
}

export function subscribeHub(fn: (s: Snapshot) => void): () => void {
  listeners.add(fn);
  fn(snapshot);
  return () => listeners.delete(fn);
}

/** The shared hub, made on first use (connecting still needs a click). */
export function getHub(): SpikeHub {
  if (!snapshot.hub) {
    const hub = new SpikeHub();
    hub.on("status", (status, detail) => {
      snapshot = { ...snapshot, status, detail: detail ?? null, live: status === "off" ? null : snapshot.live };
      emit();
    });
    hub.on("console", (line) => {
      snapshot = { ...snapshot, console: [...snapshot.console.slice(-19), line] };
      emit();
    });
    hub.on("live", (live) => {
      snapshot = { ...snapshot, live };
      emit();
    });
    snapshot = { ...snapshot, hub };
  }
  return snapshot.hub!;
}

export function clearHubConsole() {
  snapshot = { ...snapshot, console: [] };
  emit();
}

/** "motor in port A": what a build step wants plugged where, read from its words. Null when the step is not about a port. */
export function expectedDevice(text: string): { port: "A" | "B" | "C" | "D" | "E" | "F"; kind: "motor" | "distance" | "color" | "force" | null } | null {
  const m = text.match(/\bport\s+([A-F])\b/i);
  if (!m) return null;
  const port = m[1].toUpperCase() as "A" | "B" | "C" | "D" | "E" | "F";
  const t = text.toLowerCase();
  const kind = /distance|ultrasonic|eyes/.test(t) ? "distance" : /colou?r/.test(t) ? "color" : /force|push|button sensor|touch/.test(t) ? "force" : /motor/.test(t) ? "motor" : null;
  return { port, kind };
}
