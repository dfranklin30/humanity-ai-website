/**
 * The Hub — /aiforkids/hub
 *
 * One signed-in place where Humanity + AI does its AI work. No code required:
 * every tool is a form, every result is a card, and everything files itself
 * under a project.
 *
 * It runs on the same screened pipeline as the children's Studio. A staff
 * workspace is a class row with no children, so Azure AI Content Safety,
 * prompt shields, output screening, the game code scan and the audit log all
 * apply to adult work exactly as they do to a child's. The only differences
 * are the limits: no ticket meter, every tool unlocked, media approved on
 * arrival because the adult here is the approver.
 *
 * Four things live here:
 *   Tools    — the multimodal studios, each a no-code form
 *   Projects — everything made, grouped and named
 *   Program  — the eight week modules of "Make It With AI", with run-sheets
 *   Classes  — the live children's classes, and the way into the dashboard
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import {
  ApiError,
  adminAccounts,
  adminSetRole,
  authForgot,
  authReset,
  authSignup,
  authVerify,
  fLogin,
  fLogout,
  fMe,
  getArtifact,
  hubCreateProject,
  hubDeleteProject,
  hubFileArtifact,
  hubLoad,
  hubPatchProject,
  hubProject,
  hubRequest,
  hubReview,
  hubAudit,
  fApproveArtifact,
  hubSubmit,
  getConfig,
  googleStartUrl,
  waitForRequest,
  type Artifact,
  type ArtifactMeta,
  type Facilitator,
  type HubState,
  type ModeDef,
  type ModeId,
  type Project,
  type PendingItem,
  type AuditEntry,
  type Role,
  type StudioConfig,
  type StudioRequest, hubExportZipUrl } from "./api";
import { ArtifactView, BigButton, Card, ChangeBox, ForgeSteps, ModeForm, Notice, RequestStatus, SpikeAppLink, Spinner, kindEmoji } from "./components";
import { RobotViewContext } from "./RobotMission";
import { readProgram, setHelperAsker } from "./blocks/programContext";
import { MicButton } from "./ChoiceField";
import { fLounge, fLoungeAdd, fLoungeRemove, type LoungeItem } from "./api";
import { BASE } from "../content/program";
import { WEEK_MODULES, SESSION_RHYTHM, type WeekModule } from "../content/weeks";
import ClaudeConsole from "../ClaudeConsole";
import { LibraryTab, RemixInto, RemixTab, type OpenTool, type ToolStart } from "./RemixWorkflow";
import { FilesList } from "./components";
import { HubMap, LoungeFinder, MenuAssist } from "./HubExtras";
import { ToolDrawer, ToolDrawerButtons, autoSaveName, readAutosave, writeAutosave, type DrawerTab } from "./ToolSidePanels";

const STAFF_FIELD_CHARS = 1200;
const STAFF_CHAT_CHARS = 4000;

type Tab = "map" | "remix" | "library" | "claude" | "tools" | "projects" | "program" | "classes" | "review" | "lounge" | "people";

/** Adults here: a robot build mission shows as its answer key, with the maker's progress. */
const STAFF_ROBOT_VIEW = { audience: "staff" as const };
/** The facilitator's own piece in their workspace: the answer key for a robot, the editor for a block program. */
const OWN_WORK_VIEW = { audience: "staff" as const, interactive: true };

export default function HubApp() {
  return (
    <RobotViewContext.Provider value={STAFF_ROBOT_VIEW}>
      <HubAppInner />
    </RobotViewContext.Provider>
  );
}

function HubAppInner() {
  const [location] = useLocation();
  const [me, setMe] = useState<Facilitator | null | undefined>(undefined);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    fMe()
      .then((r) => setMe(r.facilitator))
      .catch(() => setMe(null));
  }, []);

  // If the session lapses mid-work (any Hub call answers 401), show the sign-in
  // form right here; HubShell remembers the tab and tool, so signing in picks up
  // where you were instead of starting over.
  useEffect(() => {
    const onLost = (e: Event) => {
      const path = String((e as CustomEvent).detail?.path ?? "");
      if (path.startsWith("/child") || path.startsWith("/auth") || path === "/facilitator/login") return;
      setMe((m) => {
        if (m) setExpired(true);
        return m ? null : m;
      });
    };
    window.addEventListener("aik:unauthorized", onLost);
    return () => window.removeEventListener("aik:unauthorized", onLost);
  }, []);

  // /aiforkids/week/3 and /aiforkids/hub/week/3 both open a week module.
  const weekMatch = /\/week\/(\d+)/.exec(location);
  const week = weekMatch ? WEEK_MODULES.find((w) => w.n === Number(weekMatch[1])) : undefined;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-3">
          <Link href={`${BASE}/hub`} className="flex items-center gap-3">
            <span className="text-2xl">🛠️</span>
            <span>
              <span className="block text-lg font-extrabold tracking-tight text-violet-800">Humanity + AI Hub</span>
              <span className="block text-xs text-slate-500">Guarded AI workspace</span>
            </span>
          </Link>
          {me && (
            <div className="flex items-center gap-3 text-sm">
              <span className="hidden text-slate-600 sm:inline">{me.displayName} · {me.email}</span>
              <BigButton variant="ghost" href={`${BASE}/facilitator`} className="!px-3 !py-1.5 !text-sm">
                Class dashboard
              </BigButton>
              <BigButton
                variant="ghost"
                className="!px-3 !py-1.5 !text-sm"
                onClick={async () => {
                  await fLogout().catch(() => {});
                  setMe(null);
                }}
              >
                Sign out
              </BigButton>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-5 py-6">
        {me === undefined && <Spinner label="Loading the Hub…" />}
        {me === null && (
          <div className="space-y-4">
            {expired && <Notice tone="info">You were signed out (sessions end after a while). Sign in and you'll be right back where you were.</Notice>}
            <HubLogin onDone={(f) => { setExpired(false); setMe(f); }} />
          </div>
        )}
        {me && week && <WeekView week={week} />}
        {me && !week && <HubShell />}
      </main>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Sign-in
 * ------------------------------------------------------------------ */

type AuthMode = "signin" | "signup" | "forgot" | "reset" | "sent" | "verifying";

/**
 * One card for every way in: sign in, create an account, forget a password,
 * choose a new one, and Google.
 *
 * Verification and reset links land on this page as ?verify= / ?reset=, so
 * there is no second page to keep in step.
 */
function HubLogin({ onDone }: { onDone: (f: Facilitator) => void }) {
  const [config, setConfig] = useState<StudioConfig | null>(null);
  const [mode, setMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getConfig().then(setConfig).catch(() => setConfig(null));
  }, []);

  // A link from an email, or an error bounced back from Google.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const verify = q.get("verify");
    const reset = q.get("reset");
    const err = q.get("error");
    if (err) setError(err);
    if (reset) {
      setToken(reset);
      setMode("reset");
      clean();
    } else if (verify) {
      setMode("verifying");
      authVerify(verify)
        .then((r) => onDone(r.facilitator))
        .catch((e) => {
          setError(e instanceof ApiError ? e.message : "That link didn't work.");
          setMode("signin");
        })
        .finally(clean);
    }
    function clean() {
      window.history.replaceState({}, "", `${BASE}/hub`);
    }
  }, [onDone]);

  const heading =
    mode === "signup" ? "Create your account"
    : mode === "forgot" ? "Reset your password"
    : mode === "reset" ? "Choose a new password"
    : mode === "sent" ? "Check your email"
    : mode === "verifying" ? "Confirming your email…"
    : "Sign in to the Hub";

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (mode === "verifying") {
    return (
      <Card className="mx-auto max-w-md text-center">
        <h1 className="text-2xl font-extrabold">{heading}</h1>
        <div className="mt-6"><Spinner /></div>
      </Card>
    );
  }

  if (mode === "sent") {
    return (
      <Card className="mx-auto max-w-md">
        <p className="text-5xl">📬</p>
        <h1 className="mt-2 text-2xl font-extrabold">{heading}</h1>
        <p className="mt-2 text-slate-700">{note}</p>
        <p className="mt-4 text-sm text-slate-500">
          Nothing after a few minutes? Check spam, and make sure the address is right — for your safety we don't say whether an
          address has an account here.
        </p>
        <BigButton variant="ghost" className="mt-6 w-full" onClick={() => { setMode("signin"); setNote(null); }}>
          ← Back to sign in
        </BigButton>
      </Card>
    );
  }

  return (
    <Card className="mx-auto max-w-md">
      <h1 className="text-2xl font-extrabold">{heading}</h1>
      {mode === "signin" && (
        <p className="mt-1 text-sm text-slate-600">
          Children have their own door at{" "}
          <Link href={`${BASE}/studio`} className="font-semibold text-violet-700 underline">/aiforkids/studio</Link>.
        </p>
      )}
      {mode === "signup" && (
        <p className="mt-1 text-sm text-slate-600">
          You'll get your own private workspace and the AI tools. Working with a class of children needs separate approval from a
          Humanity + AI admin.
        </p>
      )}
      {mode === "forgot" && <p className="mt-1 text-sm text-slate-600">We'll email you a link that works once, for an hour.</p>}

      {config?.googleReady && (mode === "signin" || mode === "signup") && (
        <>
          <a
            href={googleStartUrl}
            className="mt-5 flex w-full items-center justify-center gap-3 rounded-2xl border-2 border-slate-200 bg-white px-5 py-3 text-base font-bold text-slate-700 transition hover:border-violet-300 hover:bg-slate-50"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
              <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.7v3h3.9c2.3-2.1 3.5-5.2 3.5-8.9z" />
              <path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2-3.1 0-5.7-2.1-6.6-4.9H1.4v3.1A12 12 0 0 0 12 24z" />
              <path fill="#FBBC05" d="M5.4 14.4a7.2 7.2 0 0 1 0-4.6V6.7H1.4a12 12 0 0 0 0 10.8l4-3.1z" />
              <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.5 1.8l3.4-3.4C17.9 1.2 15.2 0 12 0A12 12 0 0 0 1.4 6.7l4 3.1C6.3 6.9 8.9 4.8 12 4.8z" />
            </svg>
            Continue with Google
          </a>
          <div className="my-4 flex items-center gap-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
            <span className="h-px flex-1 bg-slate-200" /> or <span className="h-px flex-1 bg-slate-200" />
          </div>
        </>
      )}

      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          void run(async () => {
            if (mode === "signin") {
              const r = await fLogin(email, password);
              onDone(r.facilitator);
            } else if (mode === "signup") {
              await authSignup({ email, password, displayName });
              setNote(`If that address can take mail, a confirmation link is on its way to ${email}. Click it and you're in.`);
              setMode("sent");
            } else if (mode === "forgot") {
              await authForgot(email);
              setNote(`If an account exists for ${email}, a reset link is on its way.`);
              setMode("sent");
            } else if (mode === "reset") {
              const r = await authReset(token, password);
              onDone(r.facilitator);
            }
          });
        }}
      >
        {mode === "signup" && (
          <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Your name" autoComplete="name" className={inputCls} maxLength={80} />
        )}
        {mode !== "reset" && (
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" autoComplete="username" className={inputCls} />
        )}
        {mode !== "forgot" && (
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === "signin" ? "Password" : "New password — at least 10 characters"}
            autoComplete={mode === "signin" ? "current-password" : "new-password"}
            className={inputCls}
          />
        )}
        {error && <Notice>{error}</Notice>}
        <BigButton
          type="submit"
          disabled={
            busy ||
            (mode === "signin" && (!email || !password)) ||
            (mode === "signup" && (!email || password.length < 10 || displayName.trim().length < 2)) ||
            (mode === "forgot" && !email) ||
            (mode === "reset" && password.length < 10)
          }
          className="w-full"
        >
          {busy ? "Working…" : mode === "signin" ? "Sign in" : mode === "signup" ? "Create account" : mode === "forgot" ? "Email me a link" : "Set new password"}
        </BigButton>
      </form>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 text-sm">
        {mode === "signin" && (
          <>
            <button onClick={() => { setMode("forgot"); setError(null); }} className="font-semibold text-violet-700 hover:underline">
              Forgot your password?
            </button>
            {config?.signupsOpen !== false && (
              <button onClick={() => { setMode("signup"); setError(null); }} className="font-semibold text-violet-700 hover:underline">
                Create an account
              </button>
            )}
          </>
        )}
        {mode !== "signin" && (
          <button onClick={() => { setMode("signin"); setError(null); }} className="font-semibold text-violet-700 hover:underline">
            ← Back to sign in
          </button>
        )}
      </div>
    </Card>
  );
}

const inputCls = "w-full rounded-xl border-2 border-slate-200 px-3 py-2 text-base focus:border-violet-500 focus:outline-none";

/* ------------------------------------------------------------------ *
 * The Hub itself
 * ------------------------------------------------------------------ */

const VIEW_KEY = "aik.hub.view";
type SavedView = { tab?: Tab; tool?: { id: ModeId; start?: ToolStart } | null; projectId?: number | null };
function readView(): SavedView {
  try {
    const v = JSON.parse(sessionStorage.getItem(VIEW_KEY) || localStorage.getItem(VIEW_KEY) || "null");
    return v && typeof v === "object" ? (v as SavedView) : {};
  } catch {
    return {};
  }
}
function writeView(v: SavedView) {
  try {
    const s = JSON.stringify(v);
    sessionStorage.setItem(VIEW_KEY, s);
    localStorage.setItem(VIEW_KEY, s);
  } catch {
    /* storage unavailable */
  }
}

function HubShell() {
  const saved = useMemo(readView, []);
  const [state, setState] = useState<HubState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(saved.tab ?? "remix");
  const [tool, setToolState] = useState<{ id: ModeId; start?: ToolStart } | null>(saved.tool ?? null);
  const [projectId, setProjectIdState] = useState<number | null>(saved.projectId ?? null);

  /*
   * The browser's Back button. A tool or a project is drawn inside the Hub
   * page, so without a history entry of its own, Back left the Hub entirely
   * and landed on the sign-in screen, which looked like being logged out.
   * Opening a tool or project now pushes an entry; Back pops it and returns to
   * the dashboard. A view restored after a reload gets its entry too.
   */
  const pushInner = () => {
    try {
      if (window.history.state?.aikHub !== "inner") window.history.pushState({ ...(window.history.state ?? {}), aikHub: "inner" }, "");
    } catch {
      /* history unavailable: the on-screen back button still works */
    }
  };
  const setTool = (id: ModeId | null) => {
    if (id) pushInner();
    setToolState(id ? { id } : null);
  };
  const openTool: OpenTool = (id, start) => {
    pushInner();
    setToolState({ id, start });
  };
  const setProjectId = (id: number | null) => {
    if (id !== null) pushInner();
    setProjectIdState(id);
  };
  useEffect(() => {
    if (saved.tool || saved.projectId != null) pushInner();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Remember where you are, so a reload or a fresh sign-in lands back here.
  useEffect(() => {
    writeView({ tab, tool, projectId });
  }, [tab, tool, projectId]);
  /** Bumped when the AI finder adds videos, so the Lounge list reloads. */
  const [loungeKey, setLoungeKey] = useState(0);

  const load = useCallback(
    () =>
      hubLoad()
        .then(setState)
        .catch((e) => setError(e instanceof ApiError ? e.message : "Could not open the Hub.")),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onPop = () => {
      setToolState(null);
      setProjectIdState(null);
      void load();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [load]);

  /** On-screen "back to dashboard": the same as the browser's Back, so the two never disagree. */
  const backToDashboard = () => {
    if (window.history.state?.aikHub === "inner") {
      window.history.back();
      return;
    }
    setToolState(null);
    setProjectIdState(null);
    void load();
  };

  if (error) return <Notice>{error}</Notice>;
  if (!state) return <Spinner label="Opening your workspace…" />;

  const activeTool = tool ? state.tools.find((t) => t.id === tool.id) ?? null : null;
  if (activeTool)
    return (
      <ToolRunner
        key={`${tool!.id}:${tool!.start?.remixFrom ?? "new"}:${JSON.stringify(tool!.start?.values ?? {}).length}`}
        state={state}
        mode={activeTool}
        start={tool!.start}
        onOpenTool={openTool}
        onBack={backToDashboard}
      />
    );
  if (projectId !== null) return <ProjectView id={projectId} projects={state.projects} onBack={backToDashboard} />;

  return (
    <div className="space-y-6">
      <Welcome state={state} />
      <nav className="flex flex-wrap gap-2">
        {(
          [
            ["map", "🗺️ Map"],
            ["remix", "🔁 Remix workflow"],
            ["library", "📚 Library"],
            ["claude", "🤖 Claude"],
            ["tools", `🧰 Tools · ${state.tools.length}`],
            ["projects", `📁 Projects · ${state.projects.length}`],
            ["program", "🗓️ 8-week program"],
            ["classes", `👋 Classes · ${state.classes.length}`],
            ["review", "🛡️ Review"],
            ["lounge", "📺 Lounge"],
            ...(state.facilitator.isAdmin ? ([["people", "🔑 People"]] as [Tab, string][]) : []),
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={
              tab === id
                ? "rounded-full bg-violet-700 px-4 py-2 text-sm font-bold text-white"
                : "rounded-full bg-white px-4 py-2 text-sm font-bold text-slate-700 ring-1 ring-slate-200 hover:ring-violet-300"
            }
          >
            {label}
          </button>
        ))}
      </nav>

      <MenuAssist menu={tab} />
      {tab === "map" && <HubMap state={state} onGo={(id) => setTab(id as Tab)} />}
      {tab === "remix" && <RemixTab state={state} onOpenTool={openTool} onChanged={() => void load()} />}
      {tab === "library" && <LibraryTab state={state} onOpenTool={openTool} />}
      {tab === "claude" && <ClaudeConsole />}
      {tab === "tools" && <ToolsTab state={state} onOpen={setTool} />}
      {tab === "projects" && <ProjectsTab state={state} onOpen={setProjectId} onChanged={load} />}
      {tab === "program" && <ProgramTab />}
      {tab === "classes" && <ClassesTab state={state} />}
      {tab === "review" && <ReviewTab />}
      {tab === "people" && <PeopleTab me={state.facilitator} />}
      {tab === "lounge" && <LoungeFinder classes={state.classes} onAdded={() => setLoungeKey((k) => k + 1)} />}
      {tab === "lounge" && <LoungeTab key={loungeKey} classes={state.classes} />}
    </div>
  );
}

function Welcome({ state }: { state: HubState }) {
  const c = state.capabilities;
  const chips: { label: string; ready: boolean; detail: string }[] = [
    { label: "Text & code", ready: c.text.ready, detail: c.text.provider },
    { label: "Open-source text", ready: c.ossText.ready, detail: c.ossText.provider },
    { label: "Images", ready: c.image.ready, detail: c.image.provider },
    { label: "Video", ready: c.video.ready, detail: c.video.provider },
    { label: "Music", ready: c.music.ready, detail: c.music.provider },
    { label: "Read aloud", ready: c.tts.ready, detail: c.tts.provider },
  ];
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold">Welcome back, {state.facilitator.displayName}.</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            Everything here runs through the same safety pipeline the children use — screening on the way in, screening on the way
            out, and every request recorded. Nothing you make is visible to a class unless you put it there.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {chips.map((ch) => (
            <span
              key={ch.label}
              title={ch.ready ? `Provider: ${ch.detail}` : "Not switched on yet"}
              className={
                ch.ready
                  ? "rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800 ring-1 ring-emerald-200"
                  : "rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-500 ring-1 ring-slate-200"
              }
            >
              {ch.ready ? "●" : "○"} {ch.label}
            </span>
          ))}
          <span
            className={
              state.capabilities.screening.configured
                ? "rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800 ring-1 ring-emerald-200"
                : "rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-900 ring-1 ring-amber-200"
            }
          >
            🛡️ Screening {state.capabilities.screening.configured ? "on" : "off"}
            {state.capabilities.screening.required ? " · fail closed" : ""}
          </span>
          <a href={hubExportZipUrl} className="rounded-full bg-violet-600 px-3 py-1 text-xs font-bold text-white hover:bg-violet-700" title="Every piece in your Hub, as files">
            ⬇️ Export all my work (.zip)
          </a>
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ *
 * Tools
 * ------------------------------------------------------------------ */

const TOOL_ICON: Record<ModeId, string> = {
  music: "🎵",
  game: "🎮",
  blocks: "🧩",
  lingo: "🗣️",
  agent: "🕵️",
  story: "📚",
  prompt: "🎨",
  quest: "🧭",
  video: "🎬",
  robot: "🤖",
  homework: "📝",
  language: "🛂",
  advanced: "🧪",
};

/**
 * The tool blurbs in modes.ts are written for eight-year-olds, which is right
 * in the Studio and wrong here. These are the same tools described to an adult.
 */
const STAFF_BLURB: Record<ModeId, string> = {
  game: "A complete single-file browser game from a short brief. Playable here in a locked sandbox, then changed one instruction at a time. Good for demo games and Week 1 backups.",
  lingo: "An AI word (RAG, agent, hallucination…) taught through a five-page story starring the maker's hero, with a three-question check and a real-life example. Good for a vocabulary lesson and for seeing how the Studio explains itself.",
  agent: "A small agent with a job, a personality, a rule, a notebook and a tool. Talk to it and watch the thinking panel (goal, plan, tool, answer); run its behaviour tests before launching it to the Hub. Good for teaching what agentic AI is and why agents are tested before they are hosted.",
  blocks: "A Scratch-style starter program (one sprite, real blocks) from a short brief, opened in the Code Blocks editor with a simulator stage. Good for a first coding session and for seeing what a child will be handed before they take it apart.",
  story: "A six-panel comic script or short illustrated story, with a cover description you can hand to an image model. Good for samples, family handouts and Week 2 exemplars.",
  prompt: "Prompt engineering as a form: who or what, where, mood. Shows the assembled prompt, and renders it when an image model is switched on. Good for posters and the Prompt Detective set.",
  quest: "A fact list, quiz or outline on a topic, with every claim flagged for checking. Good for Explorer supports and anything you will verify before it reaches a child.",
  video: "A three-shot storyboard, and a short clip when a video model is switched on. Good for promo pieces and Week 3 examples.",
  robot: "A parts list, build steps, micro:bit starter code, a LEGO SPIKE version (kit, parts, Word Blocks) and a safety note. Good for Robotics Lab planning and the Inventor Quest path.",
  music: "Lyrics a child can sing on first hearing, plus a sound description for a music model. Listen to it yourself before you play it to a class. Good for the Week 3 club anthem.",
  homework: "Socratic tutoring: it asks questions and works step by step rather than handing over an answer. Good for testing what children will actually get back.",
  advanced: "Advanced Special Training: a one-page website (sandboxed HTML, hardened like a game) or a choose-your-own-adventure (pages and choices). The opt-in track a class can switch on for kids who have outgrown the themes; try it here first.",
  language: "A six-page picture book that teaches 8–12 first words in Spanish, French, Mandarin, Swahili, Arabic, Hindi or Japanese by weaving them into an English story. Every word is checked by a second model, recorded in a voice that speaks the language, and practised in Word Catch. Check the words yourself before a class sees them.",
};

function toolReady(state: HubState, id: ModeId): boolean {
  const c = state.capabilities;
  if (id === "prompt") return c.text.ready;
  if (id === "video") return c.text.ready;
  return c.text.ready;
}

function toolNote(state: HubState, id: ModeId): string | null {
  const c = state.capabilities;
  if (id === "prompt" && !c.image.ready) return "Writes and assembles the prompt. Turn on an image model to see the picture.";
  if (id === "video" && c.video.outage) return `Writes the storyboard. The video model has been unavailable since ${new Date(c.video.outage.since).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}; clips are paused until it is back.`;
  if (id === "video" && !c.video.ready) return "Writes the storyboard. Turn on a video model to render the clip.";
  if (id === "music" && !c.music.ready) return "Writes the lyrics. Turn on a music model to hear it performed.";
  return null;
}

function ToolsTab({ state, onOpen }: { state: HubState; onOpen: (id: ModeId) => void }) {
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {state.tools.map((t) => {
          const ready = toolReady(state, t.id);
          const note = toolNote(state, t.id);
          return (
            <button
              key={t.id}
              disabled={!ready}
              onClick={() => onOpen(t.id)}
              className="flex h-full flex-col rounded-2xl bg-white p-5 text-left ring-1 ring-slate-200 transition enabled:hover:-translate-y-0.5 enabled:hover:ring-violet-400 disabled:opacity-50"
            >
              <span className="text-3xl">{TOOL_ICON[t.id]}</span>
              <span className="mt-2 text-lg font-extrabold">{t.name}</span>
              <span className="mt-1 flex-1 text-sm text-slate-600">{STAFF_BLURB[t.id] ?? t.blurb}</span>
              {note && <span className="mt-3 rounded-lg bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900">{note}</span>}
              <span className="mt-3 text-xs font-bold uppercase tracking-wide text-violet-700">
                {t.interaction === "chat" ? "Conversation" : t.interaction === "both" ? "Form + conversation" : "Form"}
              </span>
            </button>
          );
        })}
      </div>
      <Card tone="tint">
        <p className="text-sm text-slate-700">
          <strong>No code required.</strong> Each tool is a short form. Fill it in, press the button, and the result arrives as a
          card you can play, read, change or file under a project. To change something, open it and describe the change in a
          sentence — you never edit the output by hand.
        </p>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Running a tool
 * ------------------------------------------------------------------ */

type ChatTurn = { role: "user" | "assistant"; text: string };

/* ------------------------------------------------------------------ *
 * Filing
 *
 * A generated piece is already saved on the server the moment it exists —
 * what used to go missing was only the *pointer* to it. So the draft we keep
 * in the browser is just an id and the tool it came from: a few bytes that
 * survive a trip to Projects and back, rather than a copy of the work that
 * could drift out of step with the real thing.
 *
 * The old bar had a dead end in it: a facilitator with no projects saw a
 * greyed-out button, no explanation, and no way forward without leaving the
 * screen — which threw away the story they were trying to file. Three things
 * fix that. You can make a project from right here; there is always an
 * Unfiled bucket so nothing is ever stranded; and when the button is disabled
 * it says why.
 * ------------------------------------------------------------------ */

const DRAFT_KEY = "hpai.hub.draft.v1";
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const UNFILED = "Unfiled";

type Draft = { modeId: string; artifactId: number; savedAt: number };

function readDraft(modeId: string): number | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as Draft;
    if (d.modeId !== modeId) return null;
    if (Date.now() - d.savedAt > DRAFT_TTL_MS) return null;
    return typeof d.artifactId === "number" ? d.artifactId : null;
  } catch {
    return null; // private mode, blocked storage, corrupt value — all fine, just no draft
  }
}

function writeDraft(modeId: string, artifactId: number): void {
  try {
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify({ modeId, artifactId, savedAt: Date.now() } satisfies Draft));
  } catch {
    /* never let storage break a generation */
  }
}

function clearDraft(): void {
  try {
    window.localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
}

type FileTarget = number | "" | "__new__" | "__unfiled__";

function FileItBar({
  artifact,
  projects,
  onRefresh,
  onFiled,
  autoSave,
  onAutoSaveChange,
  autoName,
  skipAuto,
}: {
  artifact: Artifact;
  projects: Project[];
  onRefresh: () => Promise<Project[]>;
  onFiled: (projectName: string) => void;
  /** On by default: a new piece files itself under `autoName` the moment it exists. */
  autoSave: boolean;
  onAutoSaveChange: (on: boolean) => void;
  autoName: string;
  /** The piece was already filed (e.g. a remix started inside a project). */
  skipAuto: boolean;
}) {
  const [target, setTarget] = useState<FileTarget>(projects[0]?.id ?? "__unfiled__");
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [filedTo, setFiledTo] = useState<string | null>(null);
  const [autoFiled, setAutoFiled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoDone = useRef<number | null>(null);

  // Auto-save: find or make the project named `autoName`, then file the piece there.
  useEffect(() => {
    if (!autoSave || skipAuto || autoDone.current === artifact.id) return;
    autoDone.current = artifact.id;
    let gone = false;
    void (async () => {
      setBusy(true);
      setError(null);
      try {
        const fresh = (await onRefresh().catch(() => null)) ?? projects;
        const existing = fresh.find((p) => p.name === autoName);
        const projectId = existing ? existing.id : (await hubCreateProject({ name: autoName, summary: "Saved automatically from the Hub tools." })).project.id;
        await hubFileArtifact(artifact.id, projectId);
        if (gone) return;
        clearDraft();
        setFiledTo(autoName);
        setAutoFiled(true);
        onFiled(autoName);
        await onRefresh().catch(() => null);
      } catch (err) {
        if (!gone) setError(err instanceof ApiError ? `Auto-save didn't work: ${err.message}` : "Auto-save didn't work. Choose where to file it below.");
      } finally {
        if (!gone) setBusy(false);
      }
    })();
    return () => {
      gone = true;
    };
    // Runs once per new piece. Filing flips `skipAuto` in the parent; that must
    // not cancel the save in flight, so only a new piece re-runs this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artifact.id]);

  // A project made in another tab, or on the Projects screen, has to show up
  // here without a reload — otherwise the dropdown quietly lies.
  const refresh = useCallback(async () => {
    const fresh = await onRefresh().catch(() => null);
    if (fresh && target === "" && fresh[0]) setTarget(fresh[0].id);
  }, [onRefresh, target]);

  useEffect(() => {
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artifact.id]);

  const needsName = target === "__new__" && newName.trim().length === 0;
  const disabled = busy || needsName;
  const why = needsName ? "Give the new project a name first." : null;

  async function file() {
    setBusy(true);
    setError(null);
    try {
      let projectId: number;
      let name: string;

      if (target === "__new__") {
        const { project } = await hubCreateProject({ name: newName.trim() });
        projectId = project.id;
        name = project.name;
      } else if (target === "__unfiled__") {
        // Find-or-create, so nothing is ever unreachable just because the
        // facilitator hasn't decided where it belongs yet.
        const existing = projects.find((p) => p.name === UNFILED);
        if (existing) {
          projectId = existing.id;
          name = existing.name;
        } else {
          const { project } = await hubCreateProject({ name: UNFILED, summary: "Pieces not yet sorted into a project." });
          projectId = project.id;
          name = project.name;
        }
      } else if (typeof target === "number") {
        projectId = target;
        name = projects.find((p) => p.id === target)?.name ?? "that project";
      } else {
        setError("Choose where this should go.");
        return;
      }

      await hubFileArtifact(artifact.id, projectId);
      clearDraft();
      setFiledTo(name);
      onFiled(name);
      await onRefresh().catch(() => null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't file that. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const autoToggle = (
    <label className="flex items-center gap-2 text-sm text-slate-700">
      <input type="checkbox" checked={autoSave} onChange={(e) => onAutoSaveChange(e.target.checked)} className="h-4 w-4 accent-violet-700" />
      Auto-save new work
    </label>
  );

  if (filedTo) {
    return (
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4 text-sm">
        <span className="font-semibold text-emerald-700">{autoFiled ? "Auto-saved ✓" : "Filed ✓"}</span>
        <span className="text-slate-600">in “{filedTo}”</span>
        <button onClick={() => setFiledTo(null)} className="font-semibold text-violet-700 underline underline-offset-2">
          File somewhere else
        </button>
        <span className="ml-auto">{autoToggle}</span>
      </div>
    );
  }

  return (
    <div className="mt-4 border-t border-slate-100 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="file-under" className="text-sm font-semibold text-slate-700">
          File under
        </label>
        <select
          id="file-under"
          value={typeof target === "number" ? String(target) : target}
          onFocus={() => void refresh()}
          onMouseDown={() => void refresh()}
          onChange={(e) => {
            const v = e.target.value;
            setTarget(v === "__new__" || v === "__unfiled__" || v === "" ? (v as FileTarget) : Number(v));
          }}
          className="rounded-xl border-2 border-slate-200 px-3 py-2 text-sm focus:border-violet-500 focus:outline-none"
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
          <option value="__unfiled__">{UNFILED}</option>
          <option value="__new__">+ New project…</option>
        </select>

        {target === "__new__" && (
          <input
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !disabled) void file();
            }}
            placeholder="Name it — e.g. Fall cohort"
            className="min-w-[12rem] flex-1 rounded-xl border-2 border-slate-200 px-3 py-2 text-sm focus:border-violet-500 focus:outline-none"
          />
        )}

        <BigButton className="!px-3 !py-1.5 !text-sm" disabled={disabled} onClick={() => void file()}>
          {busy ? "Filing…" : target === "__new__" ? "Create & file" : "File it"}
        </BigButton>
        <span className="ml-auto">{autoToggle}</span>
      </div>

      {why && <p className="mt-2 text-sm text-slate-600">{why}</p>}
      {error && <p className="mt-2 text-sm font-semibold text-rose-700">{error}</p>}
    </div>
  );
}

function ToolRunner({ state, mode, onBack, start, onOpenTool }: { state: HubState; mode: ModeDef; onBack: () => void; start?: ToolStart; onOpenTool?: OpenTool }) {
  /* Remix workflow: the piece this run starts from. It stays attached to the
     create; once something is made, changes are ordinary changes. */
  const [remix, setRemix] = useState<ToolStart | undefined>(start);
  const [files, setFiles] = useState<import("./api").FileLink[]>([]);
  const [request, setRequest] = useState<StudioRequest | null>(null);
  const [artifact, setArtifact] = useState<Artifact | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [chatText, setChatText] = useState("");
  const [photo, setPhoto] = useState<{ dataUri: string; name: string } | null>(null);
  const photoRef = useRef<HTMLInputElement | null>(null);
  const [projects, setProjects] = useState<Project[]>(state.projects);
  const [filed, setFiled] = useState(false);
  const [restored, setRestored] = useState(false);
  const [drawer, setDrawer] = useState<DrawerTab | null>(null);
  const [saveName, setSaveName] = useState("");
  const [autoSave, setAutoSaveState] = useState<boolean>(readAutosave);
  const setAutoSave = (on: boolean) => {
    setAutoSaveState(on);
    writeAutosave(on);
  };
  const heroTitle = remix?.sourceKind === "hero" ? remix.sourceTitle : null;
  const defaultSaveName = autoSaveName({ typed: "", heroTitle, pieceTitle: "", toolName: mode.name });

  /** The dropdown must never be stale: a project made elsewhere has to appear here. */
  const refreshProjects = useCallback(async () => {
    const fresh = await hubLoad();
    setProjects(fresh.projects);
    return fresh.projects;
  }, []);

  /**
   * Bring back the last piece made with this tool. Only its id is stored —
   * the piece itself never left the server — so going to Projects to make a
   * folder and coming back no longer destroys the work.
   */
  useEffect(() => {
    if (artifact || restored) return;
    if (start) return void setRestored(true); // a remix starts fresh, never on the last draft
    const id = readDraft(mode.id);
    setRestored(true);
    if (id === null) return;
    getArtifact(id)
      .then(({ artifact: a }) => setArtifact(a))
      .catch(() => clearDraft()); // deleted or not ours any more
  }, [artifact, restored, mode.id]);

  const run = useCallback(
    async (kind: "create" | "change" | "chat", input: Record<string, string>, photo?: string) => {
      setBusy(true);
      setError(null);
      try {
        const { request: started } = await hubSubmit({
          mode: mode.id,
          kind,
          photo,
          projectArtifactId: kind !== "create" && artifact ? artifact.id : undefined,
          remixFrom: kind === "create" ? remix?.remixFrom : undefined,
          projectId: kind === "create" ? remix?.projectId ?? undefined : undefined,
          // Code Blocks / Code Lab: the blocks on screen go with a question to the helper.
          input: kind === "chat" && (mode.id === "blocks" || mode.id === "robot") && readProgram() ? { ...input, program: readProgram()! } : input,
        });
        setRequest(started);
        const done = await waitForRequest(started.id, hubRequest, setRequest, 300_000);
        setRequest(done);
        if (done.status === "done" && done.resultArtifactId) {
          const { artifact: a } = await getArtifact(done.resultArtifactId);
          if (kind === "chat" || a.kind === "chat") {
            // A question to the helper is a conversation ABOUT the piece, never a
            // replacement for it. Writing the chat into `artifact` used to wipe the
            // card, the build trace and the File button in one go -- a finished
            // six-panel story could vanish with no undo. The transcript lives in its
            // own state and the piece stays exactly where it was.
            try {
              const parsed = JSON.parse(a.content);
              setTurns(parsed.turns ?? []);
            } catch {
              /* leave the transcript as it is */
            }
          } else {
            setArtifact(a);
            setFiled(Boolean(remix?.projectId));
            writeDraft(mode.id, a.id);
          }
        }
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "That didn't go through.");
      } finally {
        setBusy(false);
      }
    },
    [mode.id, artifact, remix],
  );
  // The block editors can ask the helper on the maker's behalf ("what does this block do?").
  useEffect(() => {
    if (mode.interaction !== "both") return;
    setHelperAsker((text) => void run("chat", { message: text }));
    return () => setHelperAsker(null);
  }, [mode.interaction, run]);

  // Every file of the piece, so nothing made here is ever hard to find.
  useEffect(() => {
    if (!artifact || artifact.kind === "chat") return setFiles([]);
    let gone = false;
    fetch(`/api/aik/artifacts/${artifact.id}/files`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : { files: [] }))
      .then((j) => !gone && setFiles(j.files ?? []))
      .catch(() => !gone && setFiles([]));
    return () => {
      gone = true;
    };
  }, [artifact]);

  const canChat = mode.interaction !== "form";
  const canForm = mode.interaction !== "chat";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <BigButton variant="ghost" onClick={onBack} className="!px-3 !py-1.5 !text-sm">
            ← Back to dashboard
          </BigButton>
          <h1 className="mt-2 text-2xl font-extrabold">
            {TOOL_ICON[mode.id]} {mode.name}
          </h1>
          <p className="max-w-2xl text-sm text-slate-600">{STAFF_BLURB[mode.id] ?? mode.blurb}</p>
          {mode.id === "robot" && (
            <div className="mt-2">
              <SpikeAppLink />
            </div>
          )}
        </div>
        <ToolDrawerButtons busy={busy} onOpen={setDrawer} />
      </div>
      {drawer && <ToolDrawer tab={drawer} onTab={setDrawer} onClose={() => setDrawer(null)} busy={busy} />}

      {error && <Notice>{error}</Notice>}

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-4">
          {canForm && !artifact && (
            <Card>
              <h2 className="mb-3 text-lg font-extrabold">{remix ? "Remix it" : "Make something"}</h2>
              {remix && (
                <div className="mb-4 rounded-2xl bg-violet-50 p-3 text-sm text-violet-900 ring-1 ring-violet-200">
                  <p className="font-bold">
                    🔁 Starting from {remix.sourceKind === "hero" ? "the hero" : `the ${remix.sourceKind}`} “{remix.sourceTitle}”
                  </p>
                  <p className="mt-0.5 text-xs text-violet-800">
                    {remix.sourceKind === "hero"
                      ? mode.id === "game"
                        ? "They become the character you play: painted from their portrait, named on the title screen. "
                        : "Their name, look and voice go into this. "
                      : "Its characters, world and words go to the AI as source material. "}
                    {remix.ai ? "The boxes below were filled from it. Change anything you like." : "Fill in or change the boxes below."}
                    {remix.projectId ? " The result is saved in your project." : ""}
                  </p>
                  <button type="button" className="mt-1 text-xs font-semibold underline underline-offset-2" onClick={() => setRemix(undefined)}>
                    Don't use it — start from scratch
                  </button>
                </div>
              )}
              <div className="mb-4 rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200">
                <label htmlFor="save-as" className="block text-sm font-semibold text-slate-700">
                  Name this work <span className="font-normal text-slate-500">(optional)</span>
                </label>
                <input
                  id="save-as"
                  value={saveName}
                  maxLength={80}
                  onChange={(e) => setSaveName(e.target.value)}
                  placeholder={heroTitle ? `Leave blank to save as “${defaultSaveName}”` : "Leave blank to save it under the piece's own title"}
                  className="mt-1 w-full rounded-xl border-2 border-slate-200 px-3 py-2 text-sm focus:border-violet-500 focus:outline-none"
                />
                <label className="mt-2 flex items-center gap-2 text-xs text-slate-600">
                  <input type="checkbox" checked={autoSave} onChange={(e) => setAutoSave(e.target.checked)} className="h-4 w-4 accent-violet-700" />
                  Auto-save into a project with this name (on by default)
                </label>
              </div>
              <ModeForm key={remix ? `remix-${remix.remixFrom}` : "blank"} mode={mode} maxChars={STAFF_FIELD_CHARS} busy={busy} initialValues={remix?.values} onSubmit={(v) => void run("create", v)} submitLabel={remix ? "Remix it" : "Run it"} />
            </Card>
          )}

          {artifact && canForm && (
            <Card>
              <h2 className="mb-2 text-lg font-extrabold">Change it</h2>
              <p className="mb-3 text-sm text-slate-600">Describe one change in a sentence. The rest stays as it is.</p>
              <ChangeBox hint={mode.changeHint ? `e.g. ${mode.changeHint}` : "e.g. change one thing and keep the rest"} maxChars={STAFF_FIELD_CHARS} busy={busy} onSubmit={(change) => void run("change", { change })} />
              <div className="mt-4 border-t border-slate-100 pt-4">
                <BigButton
                  variant="ghost"
                  className="!px-3 !py-1.5 !text-sm"
                  onClick={() => {
                    setArtifact(null);
                    setRequest(null);
                    setTurns([]);
                  }}
                >
                  Start something new
                </BigButton>
              </div>
            </Card>
          )}

          {canChat && (
            <Card>
              <h2 className="mb-3 text-lg font-extrabold">{canForm ? "Ask the helper" : "Conversation"}</h2>
              <div className="max-h-80 space-y-3 overflow-y-auto pr-1">
                {turns.length === 0 && <p className="text-sm text-slate-500">{mode.chatGreeting ?? "Ask a question to start."}</p>}
                {turns.map((t, i) => (
                  <div key={i} className={t.role === "user" ? "text-right" : ""}>
                    <span
                      className={
                        t.role === "user"
                          ? "inline-block max-w-[85%] rounded-2xl bg-violet-700 px-3 py-2 text-left text-sm text-white"
                          : "inline-block max-w-[85%] rounded-2xl bg-slate-100 px-3 py-2 text-sm text-slate-800"
                      }
                    >
                      {t.text}
                    </span>
                  </div>
                ))}
                {busy && <Spinner label="Thinking…" />}
              </div>
              {photo && (
                <div className="mt-2 flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-sm ring-1 ring-violet-200">
                  <span>📎</span>
                  <span className="min-w-0 flex-1 truncate text-slate-700">{photo.name}</span>
                  <span className="hidden text-xs text-slate-500 sm:inline">Looked at once, never saved</span>
                  <button type="button" onClick={() => setPhoto(null)} className="font-semibold text-violet-700 underline underline-offset-2">
                    Remove
                  </button>
                </div>
              )}
              <form
                className="mt-3 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const t = chatText.trim();
                  if (busy) return;
                  if (photo) {
                    const msg = t.length >= 2 ? t : "Can you help me with this?";
                    setTurns((prev) => [...prev, { role: "user", text: `📷 ${msg}` }]);
                    setChatText("");
                    const dataUri = photo.dataUri;
                    setPhoto(null);
                    void run("chat", { message: msg }, dataUri);
                    return;
                  }
                  if (t.length < 2) return;
                  setTurns((prev) => [...prev, { role: "user", text: t }]);
                  setChatText("");
                  void run("chat", { message: t });
                }}
              >
                <input
                  ref={photoRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    if (file.size > 4_000_000) return setError("That photo is a bit big — try taking it a little further away.");
                    const reader = new FileReader();
                    reader.onload = () => setPhoto({ dataUri: String(reader.result), name: file.name });
                    reader.onerror = () => setError("That photo didn't open. Try another one.");
                    reader.readAsDataURL(file);
                  }}
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => photoRef.current?.click()}
                  title="Take or choose a photo of what you're asking about"
                  className="shrink-0 rounded-xl bg-white px-3 py-2 text-lg ring-2 ring-violet-200 transition hover:ring-violet-400 disabled:opacity-50"
                >
                  📷
                </button>
                <input
                  value={chatText}
                  maxLength={STAFF_CHAT_CHARS}
                  onChange={(e) => setChatText(e.target.value)}
                  placeholder={mode.chatPlaceholder ?? "Ask a question…"}
                  disabled={busy}
                  className="flex-1 rounded-xl border-2 border-slate-200 px-3 py-2 text-base focus:border-violet-500 focus:outline-none disabled:opacity-60"
                />
                <MicButton size="md" disabled={busy} onText={(t) => setChatText((cur) => (cur.trim() ? `${cur.trim()} ${t}` : t).slice(0, STAFF_CHAT_CHARS))} />
                <BigButton type="submit" disabled={busy || (!photo && chatText.trim().length < 2)}>
                  Send
                </BigButton>
              </form>
            </Card>
          )}
        </div>

        <div className="space-y-4">
          {request && <RequestStatus request={request} showReason steps={false} />}
          {request?.progress && request.progress.length > 0 && (
            <Card>
              <h2 className="mb-1 text-lg font-extrabold">
                {request.status === "done" ? "How it was built" : "Building it"}
              </h2>
              <p className="mb-3 text-xs text-slate-500">
                Designed, written, then actually run and repaired before you see it.
              </p>
              <ForgeSteps steps={request.progress} />
            </Card>
          )}
          {!request && !artifact && (
            <Card tone="tint">
              <p className="text-sm text-slate-700">Results appear here. Everything you make is private to your workspace until you file it under a project or hand it to a class.</p>
            </Card>
          )}
          {artifact && artifact.kind !== "chat" && (
            <Card>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-lg font-extrabold">
                  {kindEmoji(artifact.kind)} {artifact.title}
                </h2>
                <span className="text-xs font-semibold text-slate-500">v{artifact.version}</span>
              </div>
              <RobotViewContext.Provider value={OWN_WORK_VIEW}>
                <ArtifactView artifact={artifact} showFidelity />
              </RobotViewContext.Provider>
              {files.length > 0 && (
                <div className="mt-4 border-t border-slate-100 pt-4">
                  <FilesList files={files} title="Saved files: open or download" />
                </div>
              )}
              {onOpenTool && artifact.approved !== false && (
                <div className="mt-4 border-t border-slate-100 pt-4">
                  <RemixInto item={{ id: artifact.id, title: artifact.title, kind: artifact.kind }} tools={state.tools.map((t) => t.id)} projectId={remix?.projectId ?? null} onOpenTool={onOpenTool} label="Keep going: remix this into" />
                </div>
              )}
              <FileItBar
                artifact={artifact}
                projects={projects}
                onRefresh={refreshProjects}
                onFiled={() => setFiled(true)}
                autoSave={autoSave}
                onAutoSaveChange={setAutoSave}
                autoName={autoSaveName({ typed: saveName, heroTitle, pieceTitle: artifact.title, toolName: mode.name })}
                skipAuto={filed || Boolean(remix?.projectId)}
              />
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Projects
 * ------------------------------------------------------------------ */


/**
 * A project card that can be renamed and deleted.
 *
 * Delete says plainly what happens to the work inside, because "delete
 * project" is ambiguous in a way that matters: the pieces are kept and become
 * unfiled, not destroyed. A facilitator should not have to guess that.
 */

/* ------------------------------------------------------------------ *
 * Review — the queue and the trail
 *
 * Two promises the product was making without a mechanism behind them.
 *
 * Children's media is written with approved = false and waits for a grown-up.
 * The approve endpoint existed; nothing listed what was waiting, so the wait
 * never ended. Work made in the Hub is approved on arrival, because the adult
 * here IS the approver — so everything in this queue came from a child.
 *
 * The audit trail has been recording since the first request. This is the first
 * thing that reads it back.
 * ------------------------------------------------------------------ */

function ReviewTab() {
  const [pending, setPending] = useState<PendingItem[] | null>(null);
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"queue" | "trail">("queue");

  const load = useCallback(async () => {
    try {
      const [p, a] = await Promise.all([hubReview(), hubAudit(200)]);
      setPending(p.pending);
      setEntries(a.entries);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't load the review queue.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(id: number, approve: boolean) {
    setBusyId(id);
    setError(null);
    try {
      await fApproveArtifact(id, approve);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "That didn't go through.");
    } finally {
      setBusyId(null);
    }
  }

  if (error) return <Notice>{error}</Notice>;
  if (!pending || !entries) return <Spinner label="Loading the review queue…" />;

  return (
    <div className="space-y-5">
      <nav className="flex gap-2">
        {(
          [
            ["queue", `⏳ Waiting for you · ${pending.length}`],
            ["trail", `📜 What happened · ${entries.length}`],
          ] as ["queue" | "trail", string][]
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setView(id)}
            className={
              view === id
                ? "rounded-full bg-violet-700 px-4 py-2 text-sm font-bold text-white"
                : "rounded-full bg-white px-4 py-2 text-sm font-bold text-slate-700 ring-1 ring-slate-200 hover:ring-violet-300"
            }
          >
            {label}
          </button>
        ))}
      </nav>

      {view === "queue" &&
        (pending.length === 0 ? (
          <Card tone="tint">
            <p className="text-sm text-slate-700">
              Nothing is waiting. Pictures, songs and videos a child makes appear here for you to look at before the class
              sees them. Anything you make yourself in the Hub is approved as you make it — you're the grown-up.
            </p>
          </Card>
        ) : (
          <div className="space-y-3">
            {pending.map((a) => (
              <Card key={a.id}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-lg font-extrabold">
                      {kindEmoji(a.kind)} {a.title}
                    </p>
                    <p className="mt-1 text-sm text-slate-600">
                      {a.nickname ? `${a.nickname} · ` : ""}
                      {a.class_name ?? "a class"} · {new Date(a.created_at).toLocaleString()}
                    </p>
                    {a.summary && <p className="mt-2 line-clamp-3 text-sm text-slate-700">{a.summary}</p>}
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <BigButton className="!px-3 !py-1.5 !text-sm" disabled={busyId === a.id} onClick={() => void decide(a.id, true)}>
                      {busyId === a.id ? "…" : "Approve"}
                    </BigButton>
                    <BigButton variant="ghost" className="!px-3 !py-1.5 !text-sm" disabled={busyId === a.id} onClick={() => void decide(a.id, false)}>
                      Not this one
                    </BigButton>
                  </div>
                </div>
                <ArtifactView artifact={a as unknown as Artifact} />
              </Card>
            ))}
          </div>
        ))}

      {view === "trail" && (
        <Card>
          <p className="mb-3 text-sm text-slate-600">
            Every request, screen and decision, newest first. This is what "an audit line for every request" means.
          </p>
          <div className="max-h-[32rem] overflow-y-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-white text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="py-2 pr-3 font-bold">When</th>
                  <th className="py-2 pr-3 font-bold">Who</th>
                  <th className="py-2 pr-3 font-bold">What</th>
                  <th className="py-2 font-bold">Where</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id} className="border-t border-slate-100 align-top">
                    <td className="whitespace-nowrap py-2 pr-3 text-slate-600">{new Date(e.created_at).toLocaleString()}</td>
                    <td className="py-2 pr-3 text-slate-600">{e.actor_type}</td>
                    <td className="py-2 pr-3 font-semibold text-slate-800">{e.action.replace(/_/g, " ")}</td>
                    <td className="py-2 text-slate-600">{e.class_name ?? "—"}</td>
                  </tr>
                ))}
                {entries.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-4 text-slate-600">
                      Nothing recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

function ProjectCard({ project, onOpen, onChanged }: { project: Project; onOpen: () => void; onChanged: () => void }) {
  const [mode, setMode] = useState<"view" | "rename" | "confirm">("view");
  const [name, setName] = useState(project.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setMode("view");
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  }

  if (mode === "rename") {
    return (
      <div className="rounded-2xl bg-white p-4 ring-1 ring-violet-300">
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && name.trim()) void run(() => hubPatchProject(project.id, { name: name.trim() }));
            if (e.key === "Escape") setMode("view");
          }}
          className="w-full rounded-xl border-2 border-slate-200 px-3 py-2 text-base focus:border-violet-500 focus:outline-none"
        />
        <div className="mt-2 flex gap-2">
          <BigButton
            className="!px-3 !py-1.5 !text-sm"
            disabled={busy || !name.trim()}
            onClick={() => void run(() => hubPatchProject(project.id, { name: name.trim() }))}
          >
            Save
          </BigButton>
          <BigButton variant="ghost" className="!px-3 !py-1.5 !text-sm" onClick={() => { setName(project.name); setMode("view"); }}>
            Cancel
          </BigButton>
        </div>
        {error && <p className="mt-2 text-sm font-semibold text-rose-700">{error}</p>}
      </div>
    );
  }

  if (mode === "confirm") {
    return (
      <div className="rounded-2xl bg-white p-4 ring-1 ring-rose-300">
        <p className="text-sm font-bold text-slate-900">Delete “{project.name}”?</p>
        <p className="mt-1 text-sm text-slate-600">
          The {project.artifacts ?? 0} {project.artifacts === 1 ? "piece" : "pieces"} inside will be kept and become unfiled —
          nothing made here is destroyed. Only the folder goes.
        </p>
        <div className="mt-3 flex gap-2">
          <BigButton className="!px-3 !py-1.5 !text-sm" disabled={busy} onClick={() => void run(() => hubDeleteProject(project.id))}>
            {busy ? "Deleting…" : "Yes, delete the folder"}
          </BigButton>
          <BigButton variant="ghost" className="!px-3 !py-1.5 !text-sm" onClick={() => setMode("view")}>
            Keep it
          </BigButton>
        </div>
        {error && <p className="mt-2 text-sm font-semibold text-rose-700">{error}</p>}
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200 transition hover:ring-violet-400">
      <button onClick={onOpen} className="w-full text-left">
        <p className="text-lg font-extrabold">{project.name}</p>
        {project.summary && <p className="mt-1 line-clamp-2 text-sm text-slate-600">{project.summary}</p>}
        <p className="mt-2 text-xs font-semibold text-slate-500">
          {project.artifacts ?? 0} {project.artifacts === 1 ? "piece" : "pieces"}
          {project.week ? ` · Week ${project.week}` : ""}
        </p>
      </button>
      <div className="mt-3 flex gap-3 border-t border-slate-100 pt-2 text-xs font-semibold">
        <button onClick={() => setMode("rename")} className="text-slate-600 underline underline-offset-2 hover:text-violet-700">
          Rename
        </button>
        <button onClick={() => setMode("confirm")} className="text-slate-600 underline underline-offset-2 hover:text-rose-700">
          Delete
        </button>
      </div>
    </div>
  );
}

function ProjectsTab({ state, onOpen, onChanged }: { state: HubState; onOpen: (id: number) => void; onChanged: () => void }) {
  const [name, setName] = useState("");
  const [summary, setSummary] = useState("");
  const [error, setError] = useState<string | null>(null);

  const grouped = useMemo(() => {
    const g: Record<string, Project[]> = { program: [], org: [], class: [] };
    for (const p of state.projects) (g[p.kind] ?? g.org).push(p);
    return g;
  }, [state.projects]);

  return (
    <div className="grid gap-5 lg:grid-cols-[2fr_1fr]">
      <div className="space-y-5">
        {state.projects.length === 0 && (
          <Card tone="tint">
            <p className="text-sm text-slate-700">
              No projects yet. A project is just a named folder for work — “Fall cohort at Lakewood”, “Grant application”,
              “ROSIE explainer”. Make one on the right, then file anything you create under it.
            </p>
          </Card>
        )}
        {(["program", "org", "class"] as const).map((kind) =>
          grouped[kind].length ? (
            <div key={kind}>
              <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-slate-500">
                {kind === "program" ? "Program" : kind === "class" ? "Classes" : "Organization"}
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {grouped[kind].map((p) => (
                  <ProjectCard key={p.id} project={p} onOpen={() => onOpen(p.id)} onChanged={onChanged} />
                ))}
              </div>
            </div>
          ) : null,
        )}
      </div>

      <Card>
        <h2 className="text-lg font-extrabold">New project</h2>
        <form
          className="mt-3 space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim()) return;
            try {
              await hubCreateProject({ name: name.trim(), summary: summary.trim() });
              setName("");
              setSummary("");
              setError(null);
              onChanged();
            } catch (err) {
              setError(err instanceof ApiError ? err.message : "Could not create that project.");
            }
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Project name" className={inputCls} maxLength={80} />
          <textarea
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="What is it for? (optional)"
            rows={3}
            maxLength={400}
            className={inputCls}
          />
          {error && <Notice>{error}</Notice>}
          <BigButton type="submit" disabled={!name.trim()} className="w-full">
            Create project
          </BigButton>
        </form>
      </Card>
    </div>
  );
}

function ProjectView({ id, projects, onBack }: { id: number; projects: Project[]; onBack: () => void }) {
  const [data, setData] = useState<{ project: Project; artifacts: ArtifactMeta[] } | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [artifact, setArtifact] = useState<Artifact | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fallback = projects.find((p) => p.id === id);

  useEffect(() => {
    hubProject(id)
      .then((r) => {
        setData(r);
        if (r.artifacts.length) setOpen(r.artifacts[0].id);
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : "Could not open that project."));
  }, [id]);

  useEffect(() => {
    if (open === null) {
      setArtifact(null);
      return;
    }
    getArtifact(open)
      .then((r) => setArtifact(r.artifact))
      .catch(() => setArtifact(null));
  }, [open]);

  return (
    <div className="space-y-5">
      <BigButton variant="ghost" onClick={onBack} className="!px-3 !py-1.5 !text-sm">
        ← All projects
      </BigButton>
      {error && <Notice>{error}</Notice>}
      <div>
        <h1 className="text-2xl font-extrabold">{data?.project.name ?? fallback?.name ?? "Project"}</h1>
        {(data?.project.summary || fallback?.summary) && <p className="mt-1 text-slate-600">{data?.project.summary ?? fallback?.summary}</p>}
      </div>
      {!data && !error && <Spinner />}
      {data && data.artifacts.length === 0 && (
        <Card tone="tint">
          <p className="text-sm text-slate-700">Nothing filed here yet. Make something in Tools and choose this project when you file it.</p>
        </Card>
      )}
      <div className="grid gap-5 lg:grid-cols-[1fr_2fr]">
        <div className="space-y-2">
          {data?.artifacts.map((a) => (
            <button
              key={a.id}
              onClick={() => setOpen(a.id)}
              className={
                open === a.id
                  ? "w-full rounded-xl bg-violet-700 px-3 py-2 text-left text-sm font-bold text-white"
                  : "w-full rounded-xl bg-white px-3 py-2 text-left text-sm font-semibold text-slate-700 ring-1 ring-slate-200 hover:ring-violet-300"
              }
            >
              {kindEmoji(a.kind)} {a.title}
            </button>
          ))}
        </div>
        <div>
          {artifact ? (
            <Card>
              <h2 className="mb-3 text-lg font-extrabold">
                {kindEmoji(artifact.kind)} {artifact.title}
              </h2>
              <ArtifactView artifact={artifact} />
            </Card>
          ) : (
            data && data.artifacts.length > 0 && <Card tone="tint"><p className="text-sm text-slate-600">Pick a piece on the left to open it.</p></Card>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * The eight-week program
 * ------------------------------------------------------------------ */

function ProgramTab() {
  return (
    <div className="space-y-4">
      <Card tone="tint">
        <h2 className="text-lg font-extrabold">Make It With AI · eight weeks, grades 3–5</h2>
        <p className="mt-1 text-sm text-slate-700">
          Each module is the full run-sheet for one 60-minute session: what to prepare, the minute-by-minute agenda, what to
          watch for, and the exact Studio modes to unlock. These pages are for facilitators only.
        </p>
      </Card>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {WEEK_MODULES.map((w) => (
          <Link
            key={w.n}
            href={`${BASE}/hub/week/${w.n}`}
            className="flex h-full flex-col rounded-2xl bg-white p-4 ring-1 ring-slate-200 transition hover:-translate-y-0.5 hover:ring-violet-400"
          >
            <span className="text-xs font-bold uppercase tracking-wide text-violet-600">Week {w.n}</span>
            <span className="mt-1 text-lg font-extrabold">{w.title}</span>
            <span className="mt-1 flex-1 text-sm text-slate-600">{w.hook}</span>
            <span className="mt-3 flex flex-wrap gap-1">
              {w.studioModes.length === 0 ? (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">No AI this week</span>
              ) : (
                w.studioModes.map((m) => (
                  <span key={m} className="rounded-full bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-800">
                    {TOOL_ICON[m]}
                  </span>
                ))
              )}
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}

function WeekView({ week }: { week: WeekModule }) {
  const prev = WEEK_MODULES.find((w) => w.n === week.n - 1);
  const next = WEEK_MODULES.find((w) => w.n === week.n + 1);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <BigButton variant="ghost" href={`${BASE}/hub`} className="!px-3 !py-1.5 !text-sm">
          ← Hub
        </BigButton>
        <div className="flex gap-2">
          {prev && (
            <BigButton variant="ghost" href={`${BASE}/hub/week/${prev.n}`} className="!px-3 !py-1.5 !text-sm">
              ← Week {prev.n}
            </BigButton>
          )}
          {next && (
            <BigButton variant="ghost" href={`${BASE}/hub/week/${next.n}`} className="!px-3 !py-1.5 !text-sm">
              Week {next.n} →
            </BigButton>
          )}
        </div>
      </div>

      <Card>
        <p className="text-xs font-bold uppercase tracking-wide text-violet-600">Week {week.n} · {week.hook}</p>
        <h1 className="mt-1 text-3xl font-extrabold">{week.title}</h1>
        <p className="mt-2 max-w-3xl text-slate-700">{week.summary}</p>
        <p className="mt-4 rounded-xl bg-violet-50 px-4 py-3 text-sm font-semibold text-violet-900">
          Big question: {week.bigQuestion}
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
          <span className="font-bold text-slate-700">Unlock in the Studio:</span>
          {week.studioModes.length === 0 ? (
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">Nothing — lock all modes for the Expo</span>
          ) : (
            week.studioModes.map((m) => (
              <span key={m} className="rounded-full bg-violet-100 px-3 py-1 text-xs font-bold text-violet-900">
                {TOOL_ICON[m]} {m}
              </span>
            ))
          )}
          {week.ticketLimit !== null && (
            <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-900">
              Ticket limit {week.ticketLimit}
            </span>
          )}
          <BigButton href={`${BASE}/facilitator`} className="!px-3 !py-1.5 !text-sm">
            Set it on the dashboard →
          </BigButton>
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-5">
          <Card>
            <h2 className="text-lg font-extrabold">The hour</h2>
            <ol className="mt-3 space-y-3">
              {week.agenda.map((b, i) => (
                <li key={i} className="grid gap-1 border-l-4 border-violet-200 pl-4 sm:grid-cols-[7rem_1fr] sm:gap-3">
                  <span className="text-sm font-bold text-violet-800">
                    {b.time}
                    <span className="block text-xs font-semibold text-slate-500">{b.block}</span>
                  </span>
                  <span className="text-sm text-slate-700">{b.detail}</span>
                </li>
              ))}
            </ol>
          </Card>

          <Card>
            <h2 className="text-lg font-extrabold">Prompt starter</h2>
            <p className="mt-1 text-sm text-slate-600">For the Spark demo. Type it on the projector, filling the brackets with the room's answers.</p>
            <pre className="mt-3 overflow-x-auto whitespace-pre-wrap rounded-xl bg-slate-900 p-4 text-sm text-slate-100">{week.promptStarter}</pre>
          </Card>

          <Card>
            <h2 className="text-lg font-extrabold">Coaching notes</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-slate-700">
              {week.facilitatorNotes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
            <h3 className="mt-5 text-sm font-bold uppercase tracking-wide text-slate-500">Differentiation</h3>
            <ul className="mt-2 list-disc space-y-2 pl-5 text-sm text-slate-700">
              {week.differentiation.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </Card>
        </div>

        <div className="space-y-5">
          <Card tone="good">
            <h2 className="text-lg font-extrabold">AI Truth</h2>
            <p className="mt-2 text-slate-800">{week.aiTruth}</p>
          </Card>
          <Card>
            <h2 className="text-lg font-extrabold">Before the session</h2>
            <ul className="mt-3 space-y-2 text-sm text-slate-700">
              {week.prep.map((p, i) => (
                <li key={i} className="flex gap-2">
                  <span className="text-slate-400">☐</span>
                  <span>{p}</span>
                </li>
              ))}
            </ul>
            <h3 className="mt-5 text-sm font-bold uppercase tracking-wide text-slate-500">Materials</h3>
            <p className="mt-2 text-sm text-slate-700">{week.tools}</p>
          </Card>
          <Card tone="warn">
            <h2 className="text-lg font-extrabold">Watch out for</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-slate-800">
              {week.watchOuts.map((w2, i) => (
                <li key={i}>{w2}</li>
              ))}
            </ul>
          </Card>
          <Card>
            <h2 className="text-lg font-extrabold">Kids will</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-slate-700">
              {week.kidsWill.map((k, i) => (
                <li key={i}>{k}</li>
              ))}
            </ul>
            <h3 className="mt-5 text-sm font-bold uppercase tracking-wide text-slate-500">After the session</h3>
            <p className="mt-2 text-sm text-slate-700">{week.takeHome}</p>
          </Card>
        </div>
      </div>

      <Card tone="tint">
        <h2 className="text-lg font-extrabold">The rhythm, every week</h2>
        <ul className="mt-3 grid gap-2 sm:grid-cols-5">
          {SESSION_RHYTHM.map((r) => (
            <li key={r.block} className="rounded-xl bg-white p-3 ring-1 ring-slate-200">
              <p className="text-xs font-bold text-violet-700">{r.time}</p>
              <p className="text-sm font-extrabold">{r.block}</p>
              <p className="mt-1 text-xs text-slate-600">{r.detail}</p>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * People (admins only)
 * ------------------------------------------------------------------ */

const ROLE_BLURB: Record<Role, string> = {
  member: "Own workspace and tools. No access to any class or child.",
  facilitator: "Can create classes, add children and record consent.",
  admin: "Everything, plus managing people.",
};

function PeopleTab({ me }: { me: Facilitator }) {
  const [accounts, setAccounts] = useState<Facilitator[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(
    () => adminAccounts().then((r) => setAccounts(r.accounts)).catch((e) => setError(e instanceof ApiError ? e.message : "Could not load accounts.")),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function change(id: number, role: Role) {
    setBusyId(id);
    setError(null);
    try {
      await adminSetRole(id, role);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not change that role.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <Card tone="tint">
        <h2 className="text-lg font-extrabold">Who can do what</h2>
        <p className="mt-2 text-sm text-slate-700">
          Anyone may sign up, and a new account is a <strong>member</strong>: its own workspace and the AI tools, and nothing
          else. Granting <strong>facilitator</strong> gives access to children's records — nicknames, work and consent. Grant it
          only to people you have trained and cleared.
        </p>
      </Card>
      {error && <Notice>{error}</Notice>}
      {!accounts && <Spinner />}
      <div className="space-y-2">
        {accounts?.map((a) => (
          <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200">
            <div className="min-w-0">
              <p className="truncate text-base font-extrabold">
                {a.displayName}
                {a.id === me.id && <span className="ml-2 rounded-full bg-violet-100 px-2 py-0.5 text-xs font-bold text-violet-800">you</span>}
              </p>
              <p className="truncate text-sm text-slate-600">{a.email}</p>
              <p className="mt-1 text-xs text-slate-500">
                {a.emailVerified ? "✓ email confirmed" : "○ email not confirmed"}
                {a.usesGoogle ? " · Google" : ""}
                {!a.hasPassword ? " · no password set" : ""}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="hidden max-w-xs text-xs text-slate-500 sm:block">{ROLE_BLURB[a.role]}</span>
              <select
                value={a.role}
                disabled={busyId === a.id || a.id === me.id}
                onChange={(e) => void change(a.id, e.target.value as Role)}
                className="rounded-xl border-2 border-slate-200 px-3 py-2 text-sm font-semibold focus:border-violet-500 focus:outline-none disabled:opacity-50"
              >
                <option value="member">Member</option>
                <option value="facilitator">Facilitator</option>
                <option value="admin">Admin</option>
              </select>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Classes
 * ------------------------------------------------------------------ */

function ClassesTab({ state }: { state: HubState }) {
  if (!state.facilitator.canRunClasses) {
    return (
      <div className="space-y-4">
        <Card tone="tint">
          <h2 className="text-lg font-extrabold">Classes need facilitator access</h2>
          <p className="mt-2 text-sm text-slate-700">
            Your account has the full Hub — every tool, your own workspace, your own projects. What it doesn't have is any child's
            record, and that's deliberate: nobody reaches a child's nickname, work or consent form just by signing up.
          </p>
          <p className="mt-2 text-sm text-slate-700">
            When you're trained and cleared to run a club, a Humanity + AI admin grants facilitator access and this tab fills in.
          </p>
        </Card>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {state.classes.length === 0 && (
        <Card tone="tint">
          <p className="text-sm text-slate-700">
            No classes yet. Create one on the{" "}
            <Link href={`${BASE}/facilitator`} className="font-semibold text-violet-700 underline">
              class dashboard
            </Link>
            , add each child's nickname and PIN, record consent, and give the class its code.
          </p>
        </Card>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {state.classes.map((c) => (
          <div key={c.id} className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
            <p className="text-lg font-extrabold">{c.name}</p>
            <p className="font-mono text-2xl font-bold tracking-widest text-violet-700">{c.code}</p>
            <p className="mt-1 text-xs text-slate-500">
              {c.modes.length ? c.modes.join(", ") : "no modules unlocked"} · {c.paused ? "paused" : "live"} · {c.locked ? "locked" : "open"}
            </p>
            <BigButton href={`${BASE}/facilitator`} className="mt-3 !px-3 !py-1.5 !text-sm">
              Open dashboard →
            </BigButton>
          </div>
        ))}
      </div>
      <Card>
        <h2 className="text-lg font-extrabold">The two doors</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl bg-violet-50 p-4">
            <p className="font-extrabold">Children</p>
            <p className="mt-1 text-sm text-slate-700">Class code, nickname, PIN. Only the modules you unlocked. Ticket limits, image approval, no chat unless you allow it.</p>
            <p className="mt-2 font-mono text-sm text-violet-800">/aiforkids/studio</p>
          </div>
          <div className="rounded-xl bg-slate-100 p-4">
            <p className="font-extrabold">Staff</p>
            <p className="mt-1 text-sm text-slate-700">This Hub and the class dashboard. Same screening, adult-sized limits, every tool unlocked.</p>
            <p className="mt-2 font-mono text-sm text-slate-700">/aiforkids/hub</p>
          </div>
        </div>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Screen Time Lounge: the facilitator's picks
 * ------------------------------------------------------------------ */

function LoungeTab({ classes }: { classes: { id: number; name: string }[] }) {
  const [data, setData] = useState<{ items: LoungeItem[]; starters: LoungeItem[] } | null>(null);
  const [form, setForm] = useState({ title: "", url: "", source: "", note: "", classId: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => fLounge().then(setData).catch(() => setData({ items: [], starters: [] })), []);
  useEffect(() => {
    void load();
  }, [load]);
  if (!data) return <Spinner label="Loading the Lounge…" />;
  return (
    <div className="space-y-5">
      <Card>
        <h2 className="text-xl font-extrabold">📺 Screen Time Lounge</h2>
        <p className="mt-1 text-sm text-slate-600">
          What children can watch when they finish early. Add a YouTube link (it plays inside the Studio with related videos off) or a page from PBS KIDS, Storyline Online, National Geographic Kids, NASA,
          Smithsonian, TED-Ed or Khan Academy (opens in a new tab). Watch it yourself first: the Studio never screens outside video.
        </p>
        <form
          className="mt-4 grid gap-3 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              await fLoungeAdd({ title: form.title, url: form.url, source: form.source, note: form.note, classId: form.classId ? Number(form.classId) : null });
              setForm({ title: "", url: "", source: "", note: "", classId: "" });
              await load();
            } catch (err) {
              setError((err as Error).message || "That didn't save.");
            } finally {
              setBusy(false);
            }
          }}
        >
          <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Title children will see" className="rounded-xl border-2 border-slate-200 px-3 py-2" />
          <input required value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://www.youtube.com/watch?v=…" className="rounded-xl border-2 border-slate-200 px-3 py-2" />
          <input value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} placeholder="Source (e.g. SciShow Kids)" className="rounded-xl border-2 border-slate-200 px-3 py-2" />
          <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="One line about it" className="rounded-xl border-2 border-slate-200 px-3 py-2" />
          <select value={form.classId} onChange={(e) => setForm({ ...form, classId: e.target.value })} className="rounded-xl border-2 border-slate-200 px-3 py-2">
            <option value="">All my classes</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} only
              </option>
            ))}
          </select>
          <BigButton type="submit" disabled={busy}>
            {busy ? "Saving…" : "Add to the Lounge"}
          </BigButton>
        </form>
        {error && <Notice>{error}</Notice>}
      </Card>

      <Card>
        <h3 className="text-lg font-extrabold">Your picks · {data.items.length}</h3>
        {data.items.length === 0 ? (
          <p className="mt-1 text-sm text-slate-600">Nothing yet. Children see the starter shelf below until you add your own.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {data.items.map((v) => (
              <li key={v.id} className="flex items-center gap-3 py-2">
                {v.youtubeId ? <img src={`https://i.ytimg.com/vi/${v.youtubeId}/default.jpg`} alt="" className="h-12 w-16 rounded-lg object-cover" referrerPolicy="no-referrer" /> : <span className="flex h-12 w-16 items-center justify-center rounded-lg bg-teal-50 text-xl">📺</span>}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold">{v.title}</p>
                  <p className="truncate text-xs text-slate-500">
                    {v.source} · {v.class_id ? classes.find((c) => c.id === v.class_id)?.name ?? "one class" : "all classes"} · <a href={v.url} target="_blank" rel="noopener noreferrer" className="underline">open</a>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await fLoungeRemove(v.id).catch(() => {});
                    await load();
                  }}
                  className="text-sm font-semibold text-rose-700 underline"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card tone="tint">
        <h3 className="text-lg font-extrabold">Starter shelf (always shown)</h3>
        <ul className="mt-2 grid gap-1 text-sm text-slate-700 sm:grid-cols-2">
          {data.starters.map((s) => (
            <li key={s.title}>
              <a href={s.url} target="_blank" rel="noopener noreferrer" className="font-semibold underline">
                {s.title}
              </a>{" "}
              · {s.source}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
