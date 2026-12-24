/**
 * Kids AI Studio — the Robotics Lab's Code Lab.
 *
 * Where a child codes their LEGO SPIKE robot without leaving the Studio:
 * Word-Block-style blocks on the left (the same words the mission's hints
 * use), and on the right a simulator to try the program on, the hub itself
 * over Bluetooth, and the Python the hub will run. Their program is kept on
 * this device per robot, and the helper chat reads the blocks on screen.
 *
 * Bluetooth needs Chrome or Edge and a hub on SPIKE firmware 3; everywhere
 * else the Python can be downloaded and opened in the SPIKE app instead.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { cx } from "../../components/ui";
import { ROBOT_KIT_LABEL, type RobotKit } from "../api";
import { Notice, SPIKE_APP_URL } from "../components";
import { setProgramReader, type LabSaver } from "../blocks/programContext";
import { BLOCKLY_MEDIA, loadQuietly } from "../blocks/BlocksStudio";
import { bluetoothAvailable } from "./ble";
import { clearHubConsole, getHub } from "./hubStore";
import { HubLiveView, useHub } from "./HubLive";
import { ARENA_H, ARENA_W, RobotSim } from "./sim";

type Mods = { B: typeof import("blockly"); defs: typeof import("./defs") };
let modsPromise: Promise<Mods> | null = null;
function loadMods(): Promise<Mods> {
  if (!modsPromise) {
    modsPromise = Promise.all([import("blockly"), import("./defs")]).then(([B, defs]) => {
      defs.defineSpikeBlocks(B);
      return { B, defs };
    });
    modsPromise.catch(() => (modsPromise = null));
  }
  return modsPromise;
}

const saveKey = (id: number) => `aik-spike-${id}`;
type SavedLab = { state: unknown; at: number };
function readSaved(id: number): SavedLab | null {
  try {
    const raw = localStorage.getItem(saveKey(id));
    if (!raw) return null;
    const j = JSON.parse(raw);
    // Older saves were the bare Blockly state.
    return j && typeof j === "object" && "state" in j && "at" in j ? (j as SavedLab) : { state: j, at: 0 };
  } catch {
    return null;
  }
}

type Tab = "sim" | "hub" | "python";

export function SpikeCodeLab({ artifactId, title, kit, defaultTab = "sim", initial, save }: { artifactId: number; title: string; kit: RobotKit; defaultTab?: Tab; /** The workspace saved with the robot on the server, if any. */ initial?: SavedLab | null; save?: LabSaver }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<import("blockly").WorkspaceSvg | null>(null);
  const modsRef = useRef<Mods | null>(null);
  const saveTimer = useRef<number | null>(null);
  const serverTimer = useRef<number | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [tab, setTab] = useState<Tab>(defaultTab);
  const [python, setPython] = useState("");
  const [lines, setLines] = useState<string[]>([]);

  const program = useCallback(() => {
    const m = modsRef.current;
    const ws = wsRef.current;
    return m && ws ? m.defs.readProgram(ws) : null;
  }, []);

  const refreshOutputs = useCallback(() => {
    const m = modsRef.current;
    const p = program();
    if (!m || !p) return;
    setPython(m.defs.toPython(p, title));
    setLines(m.defs.toLines(p));
  }, [program, title]);

  useEffect(() => {
    let alive = true;
    let ws: import("blockly").WorkspaceSvg | null = null;
    let onResize: (() => void) | null = null;
    loadMods()
      .then((m) => {
        if (!alive || !hostRef.current) return;
        modsRef.current = m;
        ws = m.B.inject(hostRef.current, {
          toolbox: m.defs.toolboxFor(kit) as never,
          renderer: "zelos",
          theme: m.defs.theme(),
          media: BLOCKLY_MEDIA,
          trashcan: true,
          scrollbars: true,
          sounds: false,
          zoom: { controls: true, wheel: false, startScale: 0.75, minScale: 0.45, maxScale: 1.3, pinch: true },
          move: { scrollbars: true, drag: true, wheel: true },
          grid: { spacing: 24, length: 2, colour: "#fde68a", snap: false },
        });
        wsRef.current = ws;
        // The newest of: the workspace saved with the robot (another device) and the one on this device.
        const local = readSaved(artifactId);
        const saved = initial && (!local || initial.at >= local.at) ? initial : local;
        loadQuietly(m.B as never, ws, () => {
          try {
            m.B.serialization.workspaces.load((saved?.state as never) ?? (m.defs.starterState() as never), ws!);
          } catch {
            m.B.serialization.workspaces.load(m.defs.starterState() as never, ws!);
          }
        });
        ws.addChangeListener((e) => {
          if (e.isUiEvent || !ws) return;
          if (saveTimer.current) window.clearTimeout(saveTimer.current);
          saveTimer.current = window.setTimeout(() => {
            const state = m.B.serialization.workspaces.save(ws!);
            const at = Date.now();
            try {
              localStorage.setItem(saveKey(artifactId), JSON.stringify({ state, at }));
            } catch {
              /* private window */
            }
            refreshOutputs();
            if (save) {
              if (serverTimer.current) window.clearTimeout(serverTimer.current);
              serverTimer.current = window.setTimeout(() => {
                setSaveState("saving");
                save({ state: { state, at } })
                  .then(() => setSaveState("saved"))
                  .catch(() => setSaveState("failed"));
              }, 1500);
            }
          }, 300);
        });
        onResize = () => m.B.svgResize(ws!);
        window.addEventListener("resize", onResize);
        setStatus("ready");
        refreshOutputs();
      })
      .catch((err) => {
        console.warn("[spike] editor failed", err);
        if (alive) setStatus("error");
      });
    return () => {
      alive = false;
      if (onResize) window.removeEventListener("resize", onResize);
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      if (serverTimer.current) window.clearTimeout(serverTimer.current);
      ws?.dispose();
      wsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artifactId, kit]);

  // The coach reads the blocks on screen.
  useEffect(() => {
    setProgramReader(() => {
      const m = modsRef.current;
      const p = program();
      return m && p ? m.defs.toLines(p).join("\n") : "";
    });
    return () => setProgramReader(null);
  }, [program]);

  // Blockly sizes itself to its container; when the editor is first shown inside a card that was still laying out, ask again.
  useEffect(() => {
    if (status !== "ready") return;
    const t = window.setTimeout(() => modsRef.current && wsRef.current && modsRef.current.B.svgResize(wsRef.current), 50);
    return () => window.clearTimeout(t);
  }, [status, tab]);

  return (
    <div className="aik-lab space-y-3" data-testid="spike-code-lab">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-black uppercase tracking-wide text-amber-800">
          💻 Code Lab · LEGO {ROBOT_KIT_LABEL[kit]}
          {saveState !== "idle" && <span className="ml-2 text-[10px] font-bold normal-case text-slate-500">{saveState === "saving" ? "saving…" : saveState === "saved" ? "✓ saved" : "⚠ saved here only"}</span>}
        </p>
        <div className="flex gap-1 rounded-full bg-amber-100 p-1" role="tablist">
          {(
            [
              ["sim", "🧪 Simulator"],
              ["hub", "📡 Hub"],
              ["python", "🐍 Python"],
            ] as [Tab, string][]
          ).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={cx("rounded-full px-3 py-1 text-xs font-extrabold", tab === id ? "bg-white text-amber-900 shadow" : "text-amber-800 hover:bg-amber-50")}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="aik-lab-grid">
        <div className="relative min-h-[440px] overflow-hidden rounded-2xl ring-2 ring-amber-200">
          <div ref={hostRef} className="absolute inset-0" data-testid="spike-editor" />
          {status === "loading" && <div className="absolute inset-0 flex items-center justify-center bg-white/80 text-sm font-bold text-slate-600">Getting the blocks ready…</div>}
          {status === "error" && <div className="absolute inset-0 flex items-center justify-center bg-white/90 p-4 text-center text-sm font-bold text-rose-700">The block editor didn't load. Check your connection and open the robot again.</div>}
        </div>
        <div className="space-y-3">
          {tab === "sim" && <Simulator program={program} mods={modsRef} kit={kit} wsRef={wsRef} />}
          {tab === "hub" && <HubPanel python={python} title={title} />}
          {tab === "python" && <PythonPanel python={python} title={title} lines={lines} />}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Simulator
 * ------------------------------------------------------------------ */

function Simulator({ program, mods, kit, wsRef }: { program: () => import("./defs").SpikeProgram | null; mods: React.MutableRefObject<Mods | null>; kit: RobotKit; wsRef: React.MutableRefObject<import("blockly").WorkspaceSvg | null> }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef<RobotSim | null>(null);
  const [running, setRunning] = useState(false);
  const [, bump] = useState(0);
  const [readings, setReadings] = useState({ distance: 0, color: "none", reflection: 82, heading: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const sim = new RobotSim(canvas);
    sim.onRunning = setRunning;
    sim.onChange = () => bump((n) => n + 1);
    sim.onHighlight = (id) => {
      try {
        wsRef.current?.highlightBlock(id);
      } catch {
        /* block gone */
      }
    };
    simRef.current = sim;
    const t = window.setInterval(() => setReadings(sim.readings()), 150);
    return () => {
      window.clearInterval(t);
      sim.dispose();
      simRef.current = null;
    };
  }, []);

  function run() {
    const m = mods.current;
    const p = program();
    const sim = simRef.current;
    if (!m || !p || !sim) return;
    sim.load(m.defs.toSim(p));
    sim.start();
  }

  const sim = simRef.current;
  const hold = (name: string) => ({
    onPointerDown: () => sim?.press(name, true),
    onPointerUp: () => sim?.press(name, false),
    onPointerLeave: () => sim?.press(name, false),
  });
  const prime = kit !== "spike_essential";

  return (
    <div className="space-y-2" data-testid="spike-sim">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={run} className="rounded-full bg-emerald-500 px-4 py-1.5 text-base font-black text-white shadow-sm ring-2 ring-emerald-300 hover:bg-emerald-400" data-testid="sim-run">
          ▶ Run in simulator
        </button>
        <button type="button" onClick={() => sim?.stopAll()} disabled={!running} className="rounded-full bg-rose-500 px-4 py-1.5 text-base font-black text-white shadow-sm ring-2 ring-rose-300 hover:bg-rose-400 disabled:opacity-40">
          ■ Stop
        </button>
        <button type="button" onClick={() => sim?.reset()} className="rounded-full bg-white px-3 py-1.5 text-sm font-extrabold text-slate-700 ring-2 ring-slate-200 hover:ring-slate-400">
          ↺ Reset
        </button>
        {running && <span className="text-xs font-bold text-emerald-700">running…</span>}
      </div>
      <canvas ref={canvasRef} className="block w-full rounded-2xl ring-2 ring-slate-200" style={{ aspectRatio: `${ARENA_W} / ${ARENA_H}`, touchAction: "none" }} aria-label="The robot's arena. Drag the brown box to move the obstacle." />
      <div className="grid grid-cols-[auto_1fr] gap-3 rounded-2xl bg-white p-3 ring-1 ring-slate-200">
        <div className="space-y-1">
          <p className="text-[10px] font-black uppercase tracking-wide text-slate-500">Hub</p>
          <div className="grid grid-cols-5 gap-0.5 rounded-lg bg-slate-800 p-1.5" aria-label="Light matrix">
            {(sim?.matrix ?? Array.from({ length: 5 }, () => Array(5).fill(false))).flat().map((on, i) => (
              <span key={i} className={cx("h-3 w-3 rounded-sm", on ? "bg-amber-300 shadow-[0_0_6px_#fcd34d]" : "bg-slate-600")} />
            ))}
          </div>
          <div className="flex items-center gap-1 text-[10px] font-bold text-slate-600">
            light <span className="inline-block h-3 w-3 rounded-full ring-1 ring-slate-300" style={{ background: { red: "#ef4444", green: "#22c55e", blue: "#3b82f6", yellow: "#facc15", white: "#f8fafc", magenta: "#d946ef", orange: "#f97316", off: "#334155" }[sim?.hubColor ?? "off"] }} />
          </div>
          {sim?.matrixText && <p className="text-[10px] font-bold text-amber-700">writes “{sim.matrixText}”</p>}
        </div>
        <div className="space-y-1 text-xs text-slate-700">
          <p>
            <b>Readings:</b> {prime && <>distance <b>{readings.distance} cm</b> · </>}color <b>{readings.color}</b> · light <b>{readings.reflection}%</b> · heading <b>{readings.heading}°</b>
          </p>
          <p className="text-[11px] text-slate-500">
            Movement motors: <b>{sim?.pair.join("+") ?? "A+B"}</b>. Drag the brown box to test the distance sensor; drive over the coloured patches for the colour sensor.
          </p>
          <div className="flex flex-wrap gap-1 pt-1">
            {prime && (
              <>
                <button type="button" {...hold("left")} className="rounded-full bg-slate-100 px-2 py-1 text-[11px] font-bold ring-1 ring-slate-300 active:bg-amber-200">
                  ◀ left button
                </button>
                <button type="button" {...hold("right")} className="rounded-full bg-slate-100 px-2 py-1 text-[11px] font-bold ring-1 ring-slate-300 active:bg-amber-200">
                  right button ▶
                </button>
                <button type="button" {...hold("force")} className="rounded-full bg-slate-100 px-2 py-1 text-[11px] font-bold ring-1 ring-slate-300 active:bg-amber-200">
                  ⏺ hold force sensor
                </button>
              </>
            )}
            <button type="button" onClick={() => sim?.shake()} className="rounded-full bg-slate-100 px-2 py-1 text-[11px] font-bold ring-1 ring-slate-300 active:bg-amber-200">
              🫨 shake hub
            </button>
          </div>
          {sim?.log.length ? <p className="font-mono text-[11px] text-slate-500">{sim.log.join(" · ")}</p> : null}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * The real hub, over Bluetooth
 * ------------------------------------------------------------------ */

function HubPanel({ python, title }: { python: string; title: string }) {
  const { hub, status, detail, console: consoleLines } = useHub();
  const [busy, setBusy] = useState(false);
  const can = bluetoothAvailable();

  async function connect() {
    setBusy(true);
    try {
      await getHub().connect();
    } catch {
      /* the status carries the message */
    } finally {
      setBusy(false);
    }
  }
  async function send() {
    setBusy(true);
    clearHubConsole();
    try {
      await getHub().run(python, 0);
    } catch {
      /* status carries the message */
    } finally {
      setBusy(false);
    }
  }

  const connected = status === "ready" || status === "running" || status === "uploading";
  return (
    <div className="space-y-2" data-testid="spike-hub">
      {!can ? (
        <Notice tone="info">
          Sending straight to the hub needs Chrome or Edge on a laptop or Android tablet. On this device, download the Python below and open it in the{" "}
          <a href={SPIKE_APP_URL} target="_blank" rel="noopener noreferrer" className="font-bold underline">
            SPIKE app
          </a>{" "}
          as a Python project.
        </Notice>
      ) : (
        <>
          {!connected && (
            <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
              <li>Turn the hub on and press its Bluetooth button until it blinks.</li>
              <li>
                Press <b>Connect hub</b> and pick it from the list.
              </li>
              <li>
                Press <b>Send &amp; run</b>. The program runs on the robot right away.
              </li>
            </ol>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {!connected ? (
              <button type="button" disabled={busy} onClick={() => void connect()} className="rounded-full bg-sky-600 px-4 py-1.5 text-base font-black text-white shadow-sm ring-2 ring-sky-300 hover:bg-sky-500 disabled:opacity-50" data-testid="hub-connect">
                📡 Connect hub
              </button>
            ) : (
              <>
                <button type="button" disabled={busy || status === "uploading"} onClick={() => void send()} className="rounded-full bg-emerald-500 px-4 py-1.5 text-base font-black text-white shadow-sm ring-2 ring-emerald-300 hover:bg-emerald-400 disabled:opacity-50" data-testid="hub-send">
                  🚀 Send &amp; run
                </button>
                <button type="button" disabled={status !== "running"} onClick={() => void hub?.stop()} className="rounded-full bg-rose-500 px-4 py-1.5 text-base font-black text-white shadow-sm ring-2 ring-rose-300 hover:bg-rose-400 disabled:opacity-40">
                  ■ Stop robot
                </button>
                <button type="button" onClick={() => hub?.disconnect()} className="text-xs font-bold text-slate-500 underline underline-offset-2">
                  disconnect
                </button>
              </>
            )}
            <span className={cx("text-xs font-bold", status === "error" ? "text-rose-700" : status === "running" ? "text-emerald-700" : "text-slate-600")} data-testid="hub-status">
              {status === "off" && "Not connected"}
              {status === "connecting" && "Looking for the hub…"}
              {status === "ready" && `Connected to ${hub?.name ?? "the hub"}${hub?.info ? ` (firmware ${hub.info.firmware})` : ""}`}
              {status === "uploading" && "Sending the program…"}
              {status === "running" && "Running on the robot"}
              {status === "error" && "Couldn't connect"}
            </span>
          </div>
          {detail && <Notice tone={status === "error" ? "warn" : "info"}>{detail}</Notice>}
          <HubLiveView />
          {consoleLines.length > 0 && <pre className="max-h-32 overflow-auto rounded-xl bg-slate-900 p-2 font-mono text-[11px] text-emerald-200">{consoleLines.join("\n")}</pre>}
        </>
      )}
      <DownloadRow python={python} title={title} />
    </div>
  );
}

function DownloadRow({ python, title }: { python: string; title: string }) {
  const [copied, setCopied] = useState(false);
  function download() {
    const blob = new Blob([python], { type: "text/x-python" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${title.replace(/[^a-z0-9]+/gi, "-") || "robot"}.py`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <button type="button" onClick={download} className="rounded-full bg-white px-3 py-1 font-extrabold text-slate-700 ring-2 ring-slate-200 hover:ring-slate-400">
        ⬇️ Download .py
      </button>
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard?.writeText(python).then(() => setCopied(true));
          setTimeout(() => setCopied(false), 1500);
        }}
        className="rounded-full bg-white px-3 py-1 font-extrabold text-slate-700 ring-2 ring-slate-200 hover:ring-slate-400"
      >
        {copied ? "✓ Copied" : "📋 Copy Python"}
      </button>
      <span className="text-slate-500">
        Also runs in the{" "}
        <a href={SPIKE_APP_URL} target="_blank" rel="noopener noreferrer" className="font-bold underline">
          SPIKE app
        </a>{" "}
        as a Python project.
      </span>
    </div>
  );
}

function PythonPanel({ python, title, lines }: { python: string; title: string; lines: string[] }) {
  return (
    <div className="space-y-2" data-testid="spike-python">
      <p className="text-sm text-slate-700">This is what your blocks become. The hub reads Python, a real text language. Spot your blocks in it!</p>
      <pre className="max-h-[380px] overflow-auto rounded-2xl bg-slate-900 p-3 font-mono text-[11px] leading-relaxed text-slate-100">{python}</pre>
      <DownloadRow python={python} title={title} />
      <details className="rounded-xl bg-amber-50 p-3 text-xs ring-1 ring-amber-200">
        <summary className="cursor-pointer font-bold text-amber-900">Your blocks, as words ({lines.filter(Boolean).length} lines)</summary>
        <pre className="mt-2 whitespace-pre-wrap font-mono text-[11px] text-slate-700">{lines.join("\n")}</pre>
      </details>
    </div>
  );
}
