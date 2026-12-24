/**
 * Kids AI Studio — what the real hub is saying right now.
 *
 * Port by port: what is plugged in and what it reads, straight from the
 * hub's own reports over Bluetooth. A build step can check itself against
 * this ("the hub sees a motor in port A"), and a test step shows the
 * numbers the program is reacting to.
 */
import { useEffect, useState } from "react";
import { cx } from "../../components/ui";
import type { HubLive, PortDevice } from "./ble";
import { expectedDevice, hubSnapshot, subscribeHub } from "./hubStore";

const PORTS = ["A", "B", "C", "D", "E", "F"] as const;
const KIND_LABEL: Record<PortDevice["kind"], string> = { motor: "motor", force: "force sensor", color: "color sensor", distance: "distance sensor", matrix: "light matrix" };
const KIND_EMOJI: Record<PortDevice["kind"], string> = { motor: "⚙️", force: "🔘", color: "🎨", distance: "👀", matrix: "🟩" };

function reading(d: PortDevice): string {
  switch (d.kind) {
    case "motor":
      return `${d.angle}°${d.speed ? ` · ${d.speed > 0 ? "↻" : "↺"} ${Math.abs(d.speed)}%` : ""}`;
    case "force":
      return d.pressed ? `pressed (${d.value}%)` : "not pressed";
    case "color":
      return `${d.color} · light ${d.reflection}%`;
    case "distance":
      return d.cm === null ? "nothing in front" : `${d.cm} cm`;
    case "matrix":
      return "";
  }
}

export function useHub() {
  const [snap, setSnap] = useState(hubSnapshot);
  useEffect(() => subscribeHub(setSnap), []);
  return snap;
}

/** Every port of the hub, live. Shows nothing until the hub has reported. */
export function HubLiveView({ compact }: { compact?: boolean }) {
  const { status, live, hub } = useHub();
  const connected = status === "ready" || status === "running" || status === "uploading";
  if (!connected || !live) return null;
  const stale = Date.now() - live.at > 3000;
  return (
    <div className={cx("rounded-2xl bg-sky-50 ring-1 ring-sky-200", compact ? "p-2" : "p-3")} data-testid="hub-live">
      <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-sky-900">
        <span>📡 {hub?.name ?? "Hub"} live</span>
        {live.battery !== null && <span className="rounded-full bg-white px-2 py-0.5">🔋 {live.battery}%</span>}
        {live.tilt && !compact && (
          <span className="rounded-full bg-white px-2 py-0.5">
            tilt {live.tilt.pitch}° / {live.tilt.roll}°
          </span>
        )}
        {stale && <span className="text-amber-700">(no report for a moment)</span>}
      </div>
      <div className={cx("mt-1.5 grid gap-1", compact ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-3")}>
        {PORTS.map((p) => {
          const d = live.ports[p];
          return (
            <div key={p} className={cx("rounded-xl px-2 py-1 text-[11px] ring-1", d ? "bg-white ring-sky-200" : "bg-slate-50 text-slate-400 ring-slate-100")} data-testid={`hub-port-${p}`}>
              <span className="font-black text-slate-700">{p}</span>{" "}
              {d ? (
                <>
                  <span className="font-bold text-slate-800">
                    {KIND_EMOJI[d.kind]} {KIND_LABEL[d.kind]}
                  </span>
                  {reading(d) && <span className="block text-slate-600">{reading(d)}</span>}
                </>
              ) : (
                <span>empty</span>
              )}
            </div>
          );
        })}
      </div>
      {!compact && live.matrix && live.matrix.some((v) => v > 0) && (
        <div className="mt-2 inline-grid grid-cols-5 gap-0.5 rounded-lg bg-slate-800 p-1" aria-label="Hub light matrix">
          {live.matrix.map((v, i) => (
            <span key={i} className="h-2.5 w-2.5 rounded-sm" style={{ background: v > 0 ? `rgba(252,211,77,${0.3 + (v / 100) * 0.7})` : "#475569" }} />
          ))}
        </div>
      )}
    </div>
  );
}

/** A build step that names a port checks itself against the hub: "the hub sees a motor in port A". */
export function PortCheck({ stepText }: { stepText: string }) {
  const { status, live } = useHub();
  const want = expectedDevice(stepText);
  const connected = status === "ready" || status === "running" || status === "uploading";
  if (!want || !connected || !live) return null;
  const got = live.ports[want.port];
  const ok = got && (!want.kind || got.kind === want.kind);
  return (
    <p className={cx("mt-2 rounded-2xl px-3 py-2 text-sm font-bold ring-1", ok ? "bg-emerald-50 text-emerald-900 ring-emerald-200" : "bg-amber-50 text-amber-900 ring-amber-200")} data-testid="port-check">
      {ok ? (
        <>
          ✅ The hub sees a {KIND_LABEL[got.kind]} in port {want.port}. Nice plugging!
        </>
      ) : got ? (
        <>
          🤔 The hub sees a {KIND_LABEL[got.kind]} in port {want.port}, but this step wants a {want.kind ? KIND_LABEL[want.kind as PortDevice["kind"]] : "different part"}. Check the cable.
        </>
      ) : (
        <>⏳ The hub doesn't see anything in port {want.port} yet. Push the cable all the way in.</>
      )}
    </p>
  );
}
