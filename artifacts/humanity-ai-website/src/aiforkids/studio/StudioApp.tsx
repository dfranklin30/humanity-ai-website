/**
 * Kids AI Studio — the child's side. /aiforkids/studio
 *
 * Flow: class code → tap your name (or join with a nickname) → workspace.
 * The class key is the only key: no PIN, and every studio is open. The
 * facilitator can close the Studio for the class from the dashboard.
 * The workspace shows all studios, a
 * Director's Order form (never a chat box), the result in a locked sandbox,
 * the child's portfolio, and the Hub (Arcade, Lounge, Gallery).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cx } from "../components/ui";
import {
  ApiError,
  childJoin,
  childLogout,
  childLookupClass,
  childMakeAvatar,
  childSetAvatar,
  childMe,
  childPublish,
  childRequest,
  childSpeak,
  childVoices,
  childSubmit,
  getArtifact,
  getConfig,
  waitForRequest,
  type ArtifactMeta,
  type ChildMe,
  type ModeDef,
  type ModeId,
  type StudioConfig,
  type StudioRequest,
  type VoiceChoice,
  type VoiceOption, childExportZipUrl } from "./api";
import { ArtifactLoader, BigButton, Card, ChangeBox, ChatPanel, ModeForm, Notice, RequestStatus, SpikeLaunchCard, Spinner, kindEmoji, type ChatMsg } from "./components";
import { readProgram, setHelperAsker } from "./blocks/programContext";
import { KidsRemixTab, type KidStart } from "./KidsRemix";
import { Avatar } from "./Avatar";
import { AvatarPlayground } from "./AvatarPlayground";
import { RoomIcon, ROOM_THEME, roomIdFor } from "./icons";
import { Hub, type HubShelf } from "./Hub";
import { GuardrailDoors } from "./Doors";
import { HeroGuide } from "./HeroGuide";
import { DESK_TOOLS, DESK_SUBJECTS, ROBOT_SENSES, type DeskTool, type DeskSubject, type RobotKit } from "./api";
import { RobotViewContext } from "./RobotMission";

type RobotCoach = { robotId: number; stepId: string; label: string };

/** Robotics Lab: "It senses" offers only what the class's LEGO SPIKE set can sense. */
function robotSenses(kit: RobotKit) {
  return (key: string) => (key === "senses" ? ROBOT_SENSES[kit] : undefined);
}

type Stage = { step: "code" } | { step: "pick"; code: string; className: string; children: { id: number; nickname: string; avatar: string }[] } | { step: "in" };

/** One-tap remixes: the words stay exactly the same, only the sound changes. */
const REMIXES = [
  { label: "🎺 Marching band remix", change: "Remix: keep every word of the lyrics exactly the same, and make it a big marching band version with drums and brass." },
  { label: "🎸 Rock remix", change: "Remix: keep every word of the lyrics exactly the same, and make it a loud, fun rock version with electric guitars." },
  { label: "🌙 Lullaby remix", change: "Remix: keep every word of the lyrics exactly the same, and make it a soft, slow lullaby version with gentle piano." },
  { label: "🤖 Robot dance remix", change: "Remix: keep every word of the lyrics exactly the same, and make it a bouncy electronic dance version with robot voice effects." },
];

export default function StudioApp() {
  const [config, setConfig] = useState<StudioConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>({ step: "code" });

  useEffect(() => {
    getConfig()
      .then(setConfig)
      .catch(() => setConfigError("The Studio isn't open right now."));
    // Already signed in? Jump straight in.
    childMe()
      .then(() => setStage({ step: "in" }))
      .catch(() => {});
  }, []);

  return (
    <div className="studio min-h-screen bg-gradient-to-b from-violet-100 via-sky-50 to-white text-slate-900" style={{ fontFamily: "'Nunito', 'Public Sans', system-ui, sans-serif" }}>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Nunito:wght@600;700;800;900&display=swap" />
      <header className="mx-auto flex max-w-5xl items-center justify-between px-5 py-4">
        <div className="flex items-center gap-3">
          <RoomIcon id="video" size={28} />
          <div>
            <p className="text-xl font-black tracking-tight text-violet-800">Kids AI Studio</p>
            <p className="text-xs font-bold text-slate-500">Humanity + AI · You are the director</p>
          </div>
        </div>
        {stage.step === "in" && (
          <BigButton
            variant="ghost"
            onClick={async () => {
              await childLogout().catch(() => {});
              setStage({ step: "code" });
            }}
          >
            Sign out
          </BigButton>
        )}
      </header>
      <main className="mx-auto max-w-5xl px-5 pb-16">
        {configError && <Notice>{configError}</Notice>}
        {!config && !configError && <Spinner label="Opening the Studio…" />}
        {config && stage.step !== "in" && <SignIn config={config} stage={stage} setStage={setStage} />}
        {config && stage.step === "in" && <Workspace config={config} onSignedOut={() => setStage({ step: "code" })} />}
      </main>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Sign-in
 * ------------------------------------------------------------------ */

function SignIn({ config, stage, setStage }: { config: StudioConfig; stage: Stage; setStage: (s: Stage) => void }) {
  const [code, setCode] = useState("");
  const [nickname, setNickname] = useState("");
  const [avatar, setAvatar] = useState(config.avatars[0] ?? "🦊");
  const [playground, setPlayground] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (stage.step === "code") {
    return (
      <Card className="mx-auto max-w-xl text-center">
        <p className="text-5xl">🔑</p>
        <h1 className="mt-2 text-3xl font-extrabold">Type your class code</h1>
        <p className="mt-1 text-slate-600">It's on the board. Six letters and numbers.</p>
        <form
          className="mt-6 space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              const r = await childLookupClass(code);
              setStage({ step: "pick", code, className: r.className, children: r.children });
            } catch (err) {
              setError(err instanceof ApiError ? err.message : "Try again!");
            } finally {
              setBusy(false);
            }
          }}
        >
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6))}
            autoFocus
            inputMode="text"
            autoComplete="off"
            className="w-full rounded-2xl border-4 border-violet-200 px-4 py-4 text-center font-mono text-4xl font-extrabold tracking-[0.4em] text-violet-900 focus:border-violet-500 focus:outline-none"
            placeholder="ABC123"
          />
          {error && <Notice>{error}</Notice>}
          <BigButton type="submit" disabled={code.length !== 6 || busy} className="w-full">
            {busy ? "Looking…" : "Next →"}
          </BigButton>
        </form>
        <p className="mt-6 text-xs text-slate-500">The Studio is for club members. A grown-up facilitator can see everything you make. Never type your real name or private stuff.</p>
      </Card>
    );
  }

  if (stage.step !== "pick") return null;

  const join = async (who: { childId: number } | { nickname: string; avatar: string }) => {
    setBusy(true);
    setError(null);
    try {
      await childJoin(stage.code, who);
      setStage({ step: "in" });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Try again!");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="mx-auto max-w-3xl">
      <div className="text-center">
        <p className="text-sm font-bold uppercase tracking-wide text-violet-600">{stage.className}</p>
        <h1 className="text-3xl font-extrabold">Who are you?</h1>
        <p className="mt-1 text-slate-600">{stage.children.length ? "Tap your name, or join as someone new." : "You're the first one here! Pick a nickname and an avatar."}</p>
      </div>
      {stage.children.length > 0 && (
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {stage.children.map((c) => (
            <button
              key={c.id}
              disabled={busy}
              onClick={() => join({ childId: c.id })}
              className="flex flex-col items-center gap-1 rounded-3xl bg-white p-4 ring-2 ring-violet-100 transition hover:-translate-y-0.5 hover:ring-violet-400 focus:outline-none focus-visible:ring-4 focus-visible:ring-amber-300 disabled:opacity-60"
            >
              <Avatar value={c.avatar} size="xl" />
              <span className="text-lg font-bold text-slate-800">{c.nickname}</span>
            </button>
          ))}
        </div>
      )}
      <form
        className="mt-8 rounded-3xl bg-violet-50 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          void join({ nickname: nickname.trim(), avatar });
        }}
      >
        <p className="text-center text-lg font-extrabold text-violet-900">{stage.children.length ? "New here? Join the class" : "Join the class"}</p>
        <input
          value={nickname}
          onChange={(e) => setNickname(e.target.value.replace(/[^A-Za-z0-9 _-]/g, "").slice(0, 20))}
          autoFocus={stage.children.length === 0}
          autoComplete="off"
          className="mt-3 w-full rounded-2xl border-4 border-violet-200 bg-white px-4 py-3 text-center text-2xl font-extrabold text-violet-900 focus:border-violet-500 focus:outline-none"
          placeholder="Pick a nickname (not your real name)"
        />
        <div className="mt-3 flex items-center justify-center gap-3">
          <Avatar value={avatar} size="xl" title="Your emoji" />
          {config.customAvatars && !playground && (
            <BigButton type="button" variant="secondary" className="!px-4 !py-2 !text-base" onClick={() => setPlayground(true)}>
              ✨ Make your own emoji
            </BigButton>
          )}
        </div>
        {playground && config.customAvatars && (
          <div className="mt-3">
            <AvatarPlayground
              playground={config.playground}
              make={(pick) => childMakeAvatar(stage.code, pick)}
              onKeep={(a) => {
                setAvatar(a);
                setPlayground(false);
              }}
              onClose={() => setPlayground(false)}
            />
          </div>
        )}
        <div className="mt-3 flex flex-wrap justify-center gap-1.5">
          {config.avatars.map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => setAvatar(a)}
              aria-label={`Avatar ${a}`}
              aria-pressed={avatar === a}
              className={cx("rounded-2xl p-1.5 ring-2 transition", avatar === a ? "bg-white ring-violet-500" : "ring-transparent hover:bg-white/60")}
            >
              <Avatar value={a} size="md" />
            </button>
          ))}
        </div>
        {error && <div className="mt-3"><Notice>{error}</Notice></div>}
        <BigButton type="submit" disabled={nickname.trim().length < 2 || busy} className="mt-4 w-full">
          {busy ? "Opening…" : "Let's go! 🚀"}
        </BigButton>
      </form>
      <div className="mt-6 text-center">
        <BigButton variant="ghost" onClick={() => setStage({ step: "code" })}>
          ← Different class
        </BigButton>
      </div>
      <p className="mt-6 text-center text-xs text-slate-500">A grown-up facilitator can see everything you make. Never type your real name or private stuff.</p>
    </Card>
  );
}

/* ------------------------------------------------------------------ *
 * Workspace
 * ------------------------------------------------------------------ */

type Tab = "make" | "remix" | "portfolio" | "hub";

function Workspace({ config, onSignedOut }: { config: StudioConfig; onSignedOut: () => void }) {
  const [me, setMe] = useState<ChildMe | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("remix");
  const [hubShelf, setHubShelf] = useState<HubShelf>("arcade");
  const [guideOpen, setGuideOpen] = useState(false);
  /* A door's rewording fills the form; the child still reads it and presses Make. */
  const [prefill, setPrefill] = useState<{ values: Record<string, string>; changes: string[]; n: number } | null>(null);
  const goHub = (shelf: HubShelf) => {
    setHubShelf(shelf);
    setTab("hub");
  };
  const [modeId, setModeId] = useState<ModeId | null>(null); // null = Studio hall
  const [active, setActive] = useState<StudioRequest | null>(null); // the order being watched
  const [project, setProject] = useState<ArtifactMeta | null>(null); // the artifact being worked on
  const [start, setStart] = useState<KidStart | null>(null); // Remix: what this room starts from
  const [busy, setBusy] = useState(false);
  const [chat, setChat] = useState<{ convoId: number | null; messages: ChatMsg[]; busy: boolean }>({ convoId: null, messages: [], busy: false });
  const [showChat, setShowChat] = useState(false);
  // Robotics Lab: the mission step the helper chat is about, after "I'm stuck".
  const [coach, setCoach] = useState<RobotCoach | null>(null);

  /*
   * "← Back" on every screen. Every place a child can be (a tab, a room, a
   * piece inside a room, a Hub shelf) gets a browser history entry, so the
   * header's Back button and the browser's or tablet's own Back do the same
   * thing: return to where the child just was, never to the sign-in screen.
   */
  type Place = { tab: Tab; modeId: ModeId | null; hubShelf: HubShelf; projectId: number | null };
  const place: Place = { tab, modeId, hubShelf, projectId: project?.id ?? null };
  const placeKey = JSON.stringify(place);
  const popping = useRef(false);
  const started = useRef(false);
  const [depth, setDepth] = useState(0);
  useEffect(() => {
    if (popping.current) {
      popping.current = false;
      return;
    }
    try {
      if (!started.current) {
        started.current = true;
        window.history.replaceState({ ...(window.history.state ?? {}), aikPlace: place, aikDepth: 0 }, "");
        return;
      }
      const d = (Number(window.history.state?.aikDepth) || 0) + 1;
      window.history.pushState({ aikPlace: place, aikDepth: d }, "");
      setDepth(d);
    } catch {
      /* history unavailable: the tabs still work */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeKey]);
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const p = e.state?.aikPlace as Place | undefined;
      if (!p) return;
      popping.current = true;
      setDepth(Number(e.state?.aikDepth) || 0);
      setTab(p.tab);
      setHubShelf(p.hubShelf);
      if (p.modeId !== modeId || p.projectId !== (project?.id ?? null)) {
        if (!p.modeId) openModule(null);
        else if (p.modeId !== modeId) openModule(p.modeId);
        else if (!p.projectId) {
          setProject(null);
          setActive(null);
        }
      }
      setGuideOpen(false);
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modeId, project?.id]);
  const goBack = () => {
    try {
      if (depth > 0) {
        window.history.back();
        return;
      }
    } catch {
      /* fall through */
    }
    // Nothing to go back to: the hall of rooms is home.
    openModule(null);
    setTab("make");
  };

  const refresh = useCallback(async () => {
    try {
      const m = await childMe();
      setMe(m);
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onSignedOut();
      else setError("Having trouble reaching the Studio. Try again in a moment.");
    }
  }, [onSignedOut]);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 15_000); // picks up pause / unlock / limit changes
    return () => clearInterval(t);
  }, [refresh]);

  const modes = useMemo(() => config.modes.filter((m) => me?.class.modes.includes(m.id)), [config, me]);
  const mode: ModeDef | undefined = modes.find((m) => m.id === modeId);
  const ticketsLeft = me ? Math.max(0, me.class.ticketLimit - me.ticketsUsed) : 0;
  const robotKit: RobotKit = me?.class.robotKit ?? "spike_prime";
  const chatsLeft = me ? Math.max(0, me.class.chatTurnLimit - me.chatTurnsUsed) : 0;

  // If the facilitator locks the current module mid-session, go back to the hall.
  useEffect(() => {
    if (modeId && me && !me.class.modes.includes(modeId)) openModule(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.class.modes.join(",")]);

  function openModule(id: ModeId | null, from?: KidStart) {
    setModeId(id);
    setProject(null);
    setCoach(null);
    setActive(null);
    setStart(from ?? null);
    setPrefill(null);
    setChat({ convoId: null, messages: [], busy: false });
    const m = config.modes.find((x) => x.id === id);
    setShowChat(m?.interaction === "chat");
    // Reload an existing transcript for chat modules so the conversation continues.
    if (m && m.interaction !== "form" && me) {
      const convo = me.portfolio.find((a) => a.kind === "chat" && a.title === `${m.name} chat`);
      if (convo) {
        getArtifact(convo.id)
          .then((r) => {
            const t = JSON.parse(r.artifact.content) as { turns?: { role: "user" | "assistant"; text: string }[] };
            setChat({ convoId: convo.id, messages: (t.turns ?? []).map((x) => ({ role: x.role, text: x.text })), busy: false });
          })
          .catch(() => {});
      }
    }
  }

  /** A finished order becomes the project on screen (or a "waiting for your facilitator" card when the media still needs approval). */
  async function showResult(settled: StudioRequest, artifactKind: ArtifactMeta["kind"]) {
    setActive(settled);
    await refresh();
    if (settled.status === "done" && settled.resultArtifactId) {
      const m = await childMe();
      setMe(m);
      const found = m.portfolio.find((a) => a.id === settled.resultArtifactId);
      if (found) setProject(found);
      else setProject({ id: settled.resultArtifactId, kind: artifactKind, title: "Waiting for your facilitator", approved: false } as ArtifactMeta);
    }
  }

  /* A held order isn't over: the facilitator may unblock it from their
     dashboard a minute later. Keep a patient eye on it (every 5 s, for up to
     half an hour) so the result appears on the child's screen without them
     ordering again. The form stays usable meanwhile; a new order cancels the
     watch. */
  const heldWatch = useRef(0);
  async function watchHeld(id: number, artifactKind: ArtifactMeta["kind"]) {
    const token = ++heldWatch.current;
    const until = Date.now() + 30 * 60_000;
    while (Date.now() < until && heldWatch.current === token) {
      await new Promise((r) => setTimeout(r, 5000));
      let r: StudioRequest;
      try {
        ({ request: r } = await childRequest(id));
      } catch {
        continue;
      }
      if (heldWatch.current !== token) return;
      if (r.status === "held") continue;
      if (r.status === "queued" || r.status === "working") r = await waitForRequest(id, childRequest, setActive, 600_000);
      if (heldWatch.current !== token) return;
      await showResult(r, artifactKind).catch(() => {});
      return;
    }
  }

  async function submit(kind: "create" | "change", input: Record<string, string>, projectArtifactId?: number) {
    if (!mode) return;
    heldWatch.current++; // a new order ends any watch on an older held one
    setBusy(true);
    setError(null);
    try {
      const { request } = await childSubmit({ mode: mode.id, kind, projectArtifactId, input, ...(kind === "create" && start ? { remixFrom: start.remixFrom } : {}) });
      setActive(request);
      // A three-shot movie is two to five minutes of filming; give it the room the server does.
      const settled = await waitForRequest(request.id, childRequest, setActive, mode.id === "video" ? 600_000 : 300_000);
      await showResult(settled, mode.artifactKind);
      if (settled.status === "held") void watchHeld(request.id, mode.artifactKind);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't work. Try again!");
    } finally {
      setBusy(false);
    }
  }

  /* An order error used to land at the top of the page while the child was
     looking at the form further down. Bring it into view. */
  const errorRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [error]);

  const [deskTool, setDeskTool] = useState<DeskTool>("hint");
  const [deskSubject, setDeskSubject] = useState<DeskSubject | null>(null);

  async function sendChat(text: string, coachFor: RobotCoach | null = mode?.id === "robot" ? coach : null) {
    if (!mode) return;
    const desk = mode.id === "homework" ? { tool: deskTool, ...(deskSubject ? { subject: deskSubject } : {}) } : {};
    // Robotics Lab "I'm stuck": the helper is told which robot and which mission step this is about.
    const coaching: Record<string, string> = coachFor ? { coachRobot: String(coachFor.robotId), coachStep: coachFor.stepId } : {};
    // Code Blocks and the Code Lab: the blocks on the child's screen go with the question.
    const program = mode.id === "blocks" || mode.id === "robot" ? readProgram() : undefined;
    const programCtx: Record<string, string> = program ? { program } : {};
    setChat((c) => ({ ...c, messages: [...c.messages, { role: "user", text }], busy: true }));
    try {
      const { request } = await childSubmit({ mode: mode.id, kind: "chat", projectArtifactId: chat.convoId ?? undefined, input: { message: text, ...desk, ...coaching, ...programCtx } });
      const settled = await waitForRequest(request.id, childRequest, undefined, 120_000);
      const reply = settled.status === "done" ? settled.message ?? "…" : settled.message ?? "Let's try that a different way.";
      setChat((c) => ({ convoId: settled.resultArtifactId ?? c.convoId, messages: [...c.messages, { role: settled.status === "done" ? "assistant" : "system", text: reply }], busy: false }));
      void refresh();
    } catch (err) {
      setChat((c) => ({ ...c, messages: [...c.messages, { role: "system", text: err instanceof ApiError ? err.message : "The helper is taking a break. Try again in a moment." }], busy: false }));
    }
  }

  // The block editors can ask the helper on the child's behalf ("what does this block do?").
  const sendChatRef = useRef(sendChat);
  sendChatRef.current = sendChat;
  useEffect(() => {
    if (!mode || mode.interaction !== "both") return;
    setHelperAsker((text) => {
      setShowChat(true);
      void sendChatRef.current(text);
    });
    return () => setHelperAsker(null);
  }, [mode?.id]);

  if (!me) return error ? <Notice>{error}</Notice> : <Spinner label="Getting your Studio ready…" />;

  return (
    <div className="space-y-5">
      {/* Top bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-white/80 px-5 py-3 ring-1 ring-violet-100">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => config.customAvatars && setEmojiOpen((v) => !v)}
            title={config.customAvatars ? "Change my emoji" : undefined}
            className={cx("rounded-full ring-2 ring-transparent transition", config.customAvatars && "hover:ring-fuchsia-300")}
            aria-label="Change my emoji"
          >
            <Avatar value={me.child.avatar} size="lg" />
          </button>
          <div>
            <p className="text-lg font-extrabold">{me.child.nickname}</p>
            <p className="text-xs font-semibold text-slate-500">{me.class.name}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <TicketMeter used={me.ticketsUsed} limit={me.class.ticketLimit} />
          <span className="rounded-full bg-sky-50 px-3 py-1 text-sm font-bold text-sky-800 ring-1 ring-sky-200" title="Helper chats left today">
            💬 {chatsLeft} chats
          </span>
        </div>
        <nav className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={goBack}
            disabled={depth === 0 && tab === "make" && !modeId}
            className="flex items-center gap-1.5 rounded-full bg-amber-100 py-1.5 px-4 text-base font-extrabold text-amber-900 ring-1 ring-amber-300 transition hover:bg-amber-200 disabled:opacity-40"
            aria-label="Go back to where you were"
            data-testid="tab-back"
          >
            <span aria-hidden>←</span> Back
          </button>
          {/* Remix first: the class starts from something that already exists and makes it their own. The rooms are one tap away.
              The Hub is the shared place: Arcade, Lounge and Gallery live under it. */}
          {(["remix", "make", "portfolio", "hub"] as Tab[]).map((t) => {
            const room = t === "make" ? "video" : t === "remix" ? "story" : t === "portfolio" ? "portfolio" : "hub";
            const label = t === "make" ? "Rooms" : t === "remix" ? "Remix" : t === "portfolio" ? "My stuff" : "Hub";
            return (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={cx("flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-4 text-base font-extrabold transition", tab === t ? "bg-slate-900 text-white" : "bg-white/80 text-slate-800 ring-1 ring-slate-200 hover:bg-white")}
                data-testid={`tab-${t}`}
              >
                <RoomIcon id={room} size={18} tile={tab !== t} />
                {label}
              </button>
            );
          })}
          {/* Roadmap 4.3: the Lounge is one tap away at all times. */}
          <button
            type="button"
            onClick={() => goHub("lounge")}
            className={cx("flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-4 text-base font-extrabold transition", tab === "hub" && hubShelf === "lounge" ? "bg-teal-700 text-white" : "bg-white/80 text-teal-800 ring-1 ring-teal-200 hover:bg-white")}
            data-testid="tab-lounge"
          >
            <RoomIcon id="lounge" size={18} tile={!(tab === "hub" && hubShelf === "lounge")} />
            Lounge
          </button>
          {/* The Hero Guide: the child's own hero gives the tour. */}
          <button
            type="button"
            onClick={() => setGuideOpen((o) => !o)}
            aria-pressed={guideOpen}
            className={cx("flex items-center gap-1.5 rounded-full py-1.5 px-4 text-base font-extrabold transition", guideOpen ? "bg-fuchsia-600 text-white" : "bg-white/80 text-fuchsia-700 ring-1 ring-fuchsia-200 hover:bg-white")}
            data-testid="tab-guide"
          >
            <span aria-hidden>🧭</span> Guide
          </button>
        </nav>
      </div>
      {guideOpen && (
        <HeroGuide
          me={me}
          config={config}
          onClose={() => setGuideOpen(false)}
          go={(where) => {
            if (where === "remix" || where === "make") {
              setModeId(null);
              setTab(where);
            } else if (where === "hub") goHub("arcade");
            else goHub(where);
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
          onMadeHero={() => {
            setModeId(null);
            setTab("remix");
          }}
        />
      )}
      {emojiOpen && config.customAvatars && (
        <AvatarPlayground
          playground={config.playground}
          make={(pick) => childSetAvatar(pick)}
          onKeep={(a) => {
            setMe((m) => (m ? { ...m, child: { ...m.child, avatar: a } } : m));
            setEmojiOpen(false);
          }}
          onClose={() => setEmojiOpen(false)}
        />
      )}

      {me.class.paused && <Notice>⏸️ Your facilitator paused the Studio. Look up front!</Notice>}
      {me.class.locked && <Notice tone="info">🔒 Your portfolio is locked for the Expo: no new orders or chats today, but everything you made is ready to show in My stuff and the Hub!</Notice>}
      {me.child.muted && <Notice>Your facilitator paused your orders for now.</Notice>}
      {error && (
        <div ref={errorRef}>
          <Notice>{error}</Notice>
        </div>
      )}

      {tab === "make" && !mode && (
        <StudioHall modes={modes} onOpen={openModule} />
      )}

      {tab === "make" && mode && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <BigButton variant="ghost" onClick={() => openModule(null)}>
              ← All studios
            </BigButton>
            {mode.interaction === "both" && (
              <BigButton variant={showChat ? "primary" : "secondary"} onClick={() => setShowChat((v) => !v)}>
                💬 {showChat ? "Hide helper chat" : "Ask the helper"}
              </BigButton>
            )}
          </div>

          {mode.interaction === "chat" ? (
            <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
              <div className="space-y-3">
                {mode.id === "homework" && (
                  <StudyDeskBar tool={deskTool} subject={deskSubject} onTool={setDeskTool} onSubject={setDeskSubject} />
                )}
                <ChatPanel
                  mode={mode}
                  messages={chat.messages}
                  onSend={sendChat}
                  busy={chat.busy}
                  turnsLeft={chatsLeft}
                  maxChars={config.maxChatChars}
                  avatar={me.child.avatar}
                  mic={me.class.micEnabled !== false}
                  placeholder={mode.id === "homework" ? DESK_TOOLS.find((t) => t.id === deskTool)?.placeholder : undefined}
                  quickReplies={mode.id === "homework" ? STUDY_DESK_QUICK_REPLIES[deskTool] ?? STUDY_DESK_QUICK_REPLIES.hint : undefined}
                />
              </div>
              <div className="space-y-3">
                <Card tone="tint">
                  <p className="flex items-center gap-2 text-sm font-black uppercase tracking-wide" style={{ color: ROOM_THEME[roomIdFor(mode.id)].accent }}><RoomIcon id={roomIdFor(mode.id)} size={20} tile={false} /> {mode.name}</p>
                  <h2 className="text-2xl font-extrabold">{mode.tagline}</h2>
                  <p className="mt-2 text-slate-700">{mode.blurb}</p>
                </Card>
                <Card tone="warn" className="text-sm text-slate-700">
                  <p className="font-bold text-amber-800">{mode.id === "homework" ? "How the tutor works" : "How to get the most help"}</p>
                  {mode.id === "homework" ? (
                    <ul className="mt-1 list-disc space-y-1 pl-5">
                      <li>Type the problem exactly as it's written, or snap a photo of it.</li>
                      <li>It explains the idea, shows an example with other numbers, then you do one step.</li>
                      <li>Stuck? Tap “I still don't get it” and it does the next step with you.</li>
                      <li>The last step is always yours. Still stuck? Ask your facilitator.</li>
                    </ul>
                  ) : (
                    <ul className="mt-1 list-disc space-y-1 pl-5">
                      <li>Type the problem exactly as it's written.</li>
                      <li>Say what you tried, even if it went wrong.</li>
                      <li>The helper explains steps; you do the answer.</li>
                      <li>Still stuck? Ask your facilitator or a grown-up.</li>
                    </ul>
                  )}
                </Card>
              </div>
            </div>
          ) : (
            <div className="grid gap-5 lg:grid-cols-[1fr_1.4fr]">
              <div className="space-y-4">
                <Card>
                  <p className="flex items-center gap-2 text-sm font-black uppercase tracking-wide" style={{ color: ROOM_THEME[roomIdFor(mode.id)].accent }}><RoomIcon id={roomIdFor(mode.id)} size={20} tile={false} /> {mode.name}</p>
                  <h2 className="text-2xl font-extrabold">{project ? `Working on: ${project.title}` : mode.tagline}</h2>
                  <div className="mt-4">
                    {project ? (
                      <div className="space-y-3">
                        <ChangeBox
                          hint={mode.changeHint}
                          maxChars={config.maxFieldChars}
                          busy={busy}
                          mic={me.class.micEnabled !== false}
                          quick={mode.id === "music" ? REMIXES : undefined}
                          onSubmit={(change) => submit("change", { change }, project.id)}
                        />
                        <BigButton
                          variant="ghost"
                          onClick={() => {
                            setProject(null);
                            setActive(null);
                          }}
                        >
                          ✨ Start something new instead
                        </BigButton>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {start && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-900 ring-1 ring-emerald-200">
                            <span>🔁 Remixing {kindEmoji(start.sourceKind as ArtifactMeta["kind"])} “{start.sourceTitle}” — the form is filled in for you. Change anything you like!</span>
                            <button type="button" onClick={() => setStart(null)} className="text-xs font-bold text-emerald-700 underline">Start blank instead</button>
                          </div>
                        )}
                        {prefill && !start && (
                          <div className="rounded-2xl bg-violet-50 px-3 py-2 text-sm font-bold text-violet-900 ring-1 ring-violet-200" data-testid="reword-note">
                            💡 Here's your idea said a different way. Read it, change anything, then press Make it!
                            {prefill.changes.length > 0 && <span className="block text-xs font-semibold text-violet-700">{prefill.changes.join(" ")}</span>}
                          </div>
                        )}
                        <ModeForm key={start ? `remix-${start.remixFrom}` : prefill ? `reword-${prefill.n}` : "blank"} mode={mode} narrowChoices={mode.id === "robot" ? robotSenses(robotKit) : undefined} maxChars={config.maxFieldChars} busy={busy} initialValues={start?.values ?? prefill?.values} mic={me.class.micEnabled !== false} onSubmit={(values) => submit("create", values)} submitLabel={start ? "Remix it! 🔁" : undefined} />
                      </div>
                    )}
                  </div>
                  {ticketsLeft === 0 && <div className="mt-3"><Notice>You've used all your Director's Orders for today. Time to play and test!</Notice></div>}
                </Card>
                {showChat && mode.interaction === "both" && (
                  <>
                    {mode.id === "robot" && coach && (
                      <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-amber-50 px-3 py-2 text-sm ring-1 ring-amber-200" data-testid="coach-banner">
                        <span className="font-bold text-amber-900">🤖 Helping with: {coach.label}</span>
                        <button type="button" disabled={chat.busy} onClick={() => void sendChat("I'm stuck on this step.")} className="rounded-full bg-white px-3 py-1 text-xs font-extrabold text-violet-800 ring-1 ring-violet-200 hover:ring-violet-400 disabled:opacity-50">
                          🤔 I'm stuck on this step
                        </button>
                        <button type="button" onClick={() => setCoach(null)} className="ml-auto text-xs font-semibold text-slate-500 underline underline-offset-2">
                          not this step
                        </button>
                      </div>
                    )}
                    <ChatPanel mode={mode} messages={chat.messages} onSend={(t) => void sendChat(t)} busy={chat.busy} turnsLeft={chatsLeft} maxChars={config.maxChatChars} avatar={me.child.avatar} mic={me.class.micEnabled !== false} />
                  </>
                )}
                {mode.id === "robot" && <SpikeLaunchCard kit={robotKit} />}
                {!showChat && (
                  <Card tone="tint" className="text-sm text-slate-700">
                    <p className="font-bold text-violet-800">Director's tips</p>
                    <ul className="mt-1 list-disc space-y-1 pl-5">
                      <li>Three details beat one: who or what, where, and the mood.</li>
                      <li>Ask for one change at a time so you can see what happened.</li>
                      <li>The helper is an AI. It can be wrong or silly. You're the boss.</li>
                    </ul>
                  </Card>
                )}
              </div>

              <div className="space-y-3">
                {active && (
                  <RequestStatus
                    request={active}
                    onWait={goHub}
                    doors={
                      (active.status === "held" || active.status === "blocked") && (
                        <GuardrailDoors
                          request={active}
                          advancedEnabled={me.class.advancedEnabled === true}
                          onLounge={() => goHub("lounge")}
                          onAdvanced={() => {
                            openModule("advanced");
                            setTab("make");
                          }}
                          onReword={(values, changes) => {
                            if (active.kind === "change" && project) {
                              // A rewording of a change: show it as the next thing to type.
                              setPrefill({ values, changes, n: Date.now() });
                              return;
                            }
                            setProject(null);
                            setActive(null);
                            setStart(null);
                            setPrefill({ values, changes, n: Date.now() });
                          }}
                        />
                      )
                    }
                  />
                )}
                {project && project.approved !== false ? (
                  <Card>
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xl font-extrabold">
                        {kindEmoji(project.kind)} {project.title} <span className="text-sm font-semibold text-slate-500">v{project.version ?? 1}</span>
                      </h3>
                      <div className="flex gap-2">
                        {config.ttsReady && ["story", "quest", "robot", "lingo"].includes(project.kind) && <SpeakButton artifactId={project.id} />}
                        {!me.class.locked && (
                          <BigButton variant="secondary" onClick={() => setTab("remix")}>
                            🔁 Remix it
                          </BigButton>
                        )}
                        {!me.class.locked && (
                          <BigButton
                            variant="secondary"
                            onClick={async () => {
                              await childPublish(project.id, !project.published).catch(() => {});
                              await refresh();
                              setProject((p) => (p ? { ...p, published: !p.published } : p));
                            }}
                          >
                            {project.published ? "Remove from the Hub" : "🏠 Put in the Hub"}
                          </BigButton>
                        )}
                      </div>
                    </div>
                    <RobotViewContext.Provider
                      value={{
                        audience: "kid",
                        interactive: true,
                        onStuck: (step) => {
                          const next = { robotId: project.id, stepId: step.id, label: step.label };
                          setCoach(next);
                          setShowChat(true);
                          // A test that went wrong goes straight to the helper with what happened.
                          if (step.detail) void sendChat(`I tested it: ${step.detail}.`, next);
                        },
                      }}
                    >
                      <ArtifactLoader id={project.id} />
                    </RobotViewContext.Provider>
                    {project.published && (
                      <p className="mt-2 text-xs font-semibold text-slate-500">
                        {project.kind === "game" ? "🕹️ It's on the Arcade shelf in the Hub." : "🖼️ It's on the Gallery shelf in the Hub."}
                      </p>
                    )}
                  </Card>
                ) : project ? (
                  <Card tone="warn">{mode.artifactKind === "video" ? "🎬 Your clip" : "🖼️ Your picture"} is waiting for your facilitator to take a look. Check “My stuff” in a minute.</Card>
                ) : (
                  !active && (
                    <Card tone="tint" className="flex h-full min-h-[300px] flex-col items-center justify-center text-center">
                      <RoomIcon id={roomIdFor(mode.id)} size={72} />
                      <p className="mt-2 text-xl font-extrabold text-violet-800">Your creation shows up here</p>
                      <p className="text-slate-600">Fill in the form and hit Make it!</p>
                    </Card>
                  )
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "remix" && (
        <KidsRemixTab
          me={me}
          config={config}
          ticketsLeft={ticketsLeft}
          onRefresh={refresh}
          onOpenRoom={(id, from) => {
            openModule(id, from);
            setTab("make");
          }}
        />
      )}

      {tab === "portfolio" && (
        <Portfolio
          items={me.portfolio.filter((a) => a.kind !== "chat")}
          onOpen={(a) => {
            if (a.kind === "hero") {
              setTab("remix");
              return;
            }
            const m = a.kind === "site" || a.kind === "adventure" ? config.modes.find((x) => x.id === "advanced") : config.modes.find((x) => x.artifactKind === a.kind);
            if (m && me.class.modes.includes(m.id)) {
              openModule(m.id);
              setProject(a);
            }
            setTab("make");
          }}
        />
      )}

      {tab === "hub" && (
        <Hub
          shelf={hubShelf}
          onShelf={setHubShelf}
          remix={{
            me,
            config,
            ticketsLeft,
            onOpenRoom: (id, from) => {
              openModule(id, from);
              setTab("make");
            },
          }}
        />
      )}
    </div>
  );
}

/** One-tap follow-ups for the Study Desk, so a stuck child never has to compose "I don't understand" from scratch. */
const STUDY_DESK_QUICK_REPLIES: Partial<Record<DeskTool, { label: string; message?: string; fill?: string }[]>> = {
  hint: [
    { label: "🤔 I still don't get it", message: "I still don't get it. Can you do the next step with me and show me how?" },
    { label: "💡 Show me an example", message: "Show me an example like mine with different numbers, all the way to the end." },
    { label: "✏️ I think the next step is…", fill: "I think the next step is " },
    { label: "🎯 Let me practise this", message: "Give me 3 practice problems like this one." },
  ],
  lesson: [
    { label: "🤔 Say it a simpler way", message: "Can you explain that a simpler way, with a picture in words?" },
    { label: "💡 One more example", message: "Show me one more worked example, a bit harder." },
    { label: "✏️ Let me try my problem", fill: "OK, for my problem the first step is " },
  ],
  practice: [
    { label: "✏️ My answers are…", fill: "My answers: 1) " },
    { label: "🔁 Easier ones please", message: "Those are too hard. Give me 3 easier ones." },
    { label: "🔥 Harder ones please", message: "Those were easy. Give me 3 harder ones." },
  ],
  check: [
    { label: "🤔 Why is that one wrong?", message: "Why is that one wrong? Show me the step with an example." },
    { label: "🔁 Let me try that one again", fill: "Trying again: " },
  ],
  read: [
    { label: "✏️ My answers are…", fill: "My answers: 1) " },
    { label: "📖 Another passage", message: "Give me another passage on the same topic, a bit harder." },
  ],
  research: [
    { label: "🔍 More about fact 1", message: "Tell me more about fact 1, in kid words." },
    { label: "❓ Which facts should I check first?", message: "Which of these facts should I check first, and why?" },
  ],
};

/** The Study Desk's drawers: a subject and a tool. The tool changes what the helper is allowed to do. */
function StudyDeskBar({ tool, subject, onTool, onSubject }: { tool: DeskTool; subject: DeskSubject | null; onTool: (t: DeskTool) => void; onSubject: (s: DeskSubject | null) => void }) {
  const current = DESK_TOOLS.find((t) => t.id === tool)!;
  return (
    <div className="rounded-3xl bg-white p-4 ring-2 ring-blue-100">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-black uppercase tracking-wide text-blue-700">Subject</span>
        {DESK_SUBJECTS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => onSubject(subject === s.id ? null : s.id)}
            className={cx("rounded-full px-3 py-1.5 text-sm font-extrabold transition", subject === s.id ? "bg-blue-600 text-white" : "bg-blue-50 text-blue-900 hover:bg-blue-100")}
          >
            {s.emoji} {s.label}
          </button>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-xs font-black uppercase tracking-wide text-blue-700">Tool</span>
        {DESK_TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => onTool(t.id)}
            className={cx("rounded-full px-3 py-1.5 text-sm font-extrabold transition", tool === t.id ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-800 hover:bg-slate-200")}
          >
            {t.label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-sm font-semibold text-slate-600">{current.blurb}</p>
    </div>
  );
}

/** What a child walks out of each room with: one line instead of a paragraph on the hall card. */
const MAKES: Partial<Record<ModeId, string>> = {
  game: "🎮 You make: a game you can play",
  blocks: "🧩 You make: a program you code yourself",
  story: "📚 You make: a picture book that reads itself",
  language: "🛂 You make: a book that teaches you new words",
  prompt: "🎨 You make: a picture from your words",
  music: "🎵 You make: a real song",
  quest: "🧭 You make: a fact sheet or quiz you check",
  video: "🎬 You make: a short movie",
  robot: "🤖 You make: a LEGO robot you build and code",
  homework: "📝 You get: help that teaches, not answers",
  lingo: "🗣️ You learn: one AI word, told by your hero",
  agent: "🕵️ You make: an AI agent you train, test and launch",
  advanced: "🧪 You make: a website or an adventure",
};

function StudioHall({ modes, onOpen }: { modes: ModeDef[]; onOpen: (id: ModeId) => void }) {
  if (!modes.length) return <Card tone="tint">The rooms are getting ready. Try again in a moment!</Card>;
  return (
    <div>
      <h2 className="mb-1 text-3xl font-black text-slate-900">Pick a room</h2>
      <p className="mb-4 text-base font-semibold text-slate-600">Every room makes something real: a game, a book, a movie, a song. Which one today?</p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {modes.map((m) => {
          const room = roomIdFor(m.id);
          const theme = ROOM_THEME[room];
          return (
            <button
              key={m.id}
              onClick={() => onOpen(m.id)}
              className={cx("group flex flex-col items-start rounded-[28px] bg-white p-5 text-left shadow-[0_8px_30px_-12px_rgba(76,29,149,.25)] ring-2 transition hover:-translate-y-1 hover:shadow-[0_18px_40px_-14px_rgba(76,29,149,.35)] focus:outline-none focus-visible:ring-4 focus-visible:ring-amber-300", theme.ring)}
            >
              <RoomIcon id={room} size={56} />
              <span className="mt-4 text-2xl font-black leading-tight text-slate-900">{m.name}</span>
              <span className="mt-1 text-sm font-bold" style={{ color: theme.accent }}>
                {m.tagline}
              </span>
              <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-700">{MAKES[m.id] ?? "something real"}</span>
              <span className="mt-4 inline-flex items-center gap-1 rounded-full px-4 py-2 text-sm font-black text-white transition group-hover:gap-2" style={{ background: theme.accent }}>
                Go in <span aria-hidden="true">→</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const VOICE_KEY = "aik.readVoice";

/** The reader voice a child picked last time on this device, if any. */
function savedVoice(): VoiceChoice | null {
  try {
    const v = JSON.parse(localStorage.getItem(VOICE_KEY) || "null");
    return v && typeof v.provider === "string" && typeof v.id === "string" ? v : null;
  } catch {
    return null;
  }
}

function SpeakButton({ artifactId }: { artifactId: number }) {
  const [busy, setBusy] = useState(false);
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [voice, setVoice] = useState<VoiceChoice | null>(savedVoice);

  useEffect(() => {
    childVoices()
      .then((r) => setVoices(r.voices))
      .catch(() => setVoices([]));
  }, []);

  const pick = (key: string) => {
    const v = voices.find((o) => `${o.provider}:${o.id}` === key);
    const next = v ? { provider: v.provider, id: v.id, name: v.name } : null;
    setVoice(next);
    try {
      if (next) localStorage.setItem(VOICE_KEY, JSON.stringify(next));
      else localStorage.removeItem(VOICE_KEY);
    } catch {
      /* private window: the choice just isn't remembered */
    }
  };
  const current = voice && voices.some((o) => o.provider === voice.provider && o.id === voice.id) ? `${voice.provider}:${voice.id}` : "";

  return (
    <div className="flex items-center gap-2">
      {voices.length > 1 && (
        <label className="flex items-center gap-1 text-sm font-semibold text-slate-600">
          <span aria-hidden>🎙️</span>
          <span className="sr-only">Reader voice</span>
          <select
            value={current}
            onChange={(e) => pick(e.target.value)}
            disabled={busy}
            className="max-w-[11rem] rounded-xl border border-slate-300 bg-white px-2 py-2 text-sm"
          >
            <option value="">Usual voice</option>
            {voices.map((o) => (
              <option key={`${o.provider}:${o.id}`} value={`${o.provider}:${o.id}`} title={o.description}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <BigButton
        variant="secondary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const { audio, mime } = await childSpeak(artifactId, current ? voice : null);
            const a = new Audio(`data:${mime};base64,${audio}`);
            await a.play();
          } catch {
            /* ignore */
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "…" : "🔊 Read it to me"}
      </BigButton>
    </div>
  );
}

function TicketMeter({ used, limit }: { used: number; limit: number }) {
  // A class can have up to 40 orders: past a dozen tickets, a count and a bar fit a phone better than a row of 🎟️.
  if (Math.max(limit, used) > 12) {
    const left = Math.max(0, limit - used);
    return (
      <div className="flex items-center gap-2 rounded-full bg-amber-50 px-3 py-1 ring-1 ring-amber-200" title="Director's Orders left today">
        <span className="text-sm font-bold text-amber-800">🎟️ Orders</span>
        <span className="h-2 w-24 overflow-hidden rounded-full bg-amber-100 sm:w-40" aria-hidden>
          <span className="block h-full rounded-full bg-amber-400" style={{ width: `${limit ? (left / limit) * 100 : 0}%` }} />
        </span>
        <span className="text-sm font-extrabold text-amber-900">
          {left} of {limit} left
        </span>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1 rounded-full bg-amber-50 px-3 py-1 ring-1 ring-amber-200" title="Director's Orders left today">
      <span className="text-sm font-bold text-amber-800">Orders</span>
      {Array.from({ length: Math.max(limit, used) }).map((_, i) => (
        <span key={i} className={cx("text-lg", i < used ? "opacity-30" : "")}>
          🎟️
        </span>
      ))}
      {limit === 0 && <span className="text-sm text-amber-800">none today</span>}
    </div>
  );
}

function Portfolio({ items, onOpen }: { items: ArtifactMeta[]; onOpen: (a: ArtifactMeta) => void }) {
  if (!items.length) return <Card tone="tint">Nothing here yet. Make something!</Card>;
  return (
    <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm font-semibold text-slate-600">{items.length} thing{items.length === 1 ? "" : "s"} you made</p>
      <a href={childExportZipUrl} className="rounded-full bg-violet-600 px-4 py-1.5 text-sm font-bold text-white hover:bg-violet-700" data-testid="export-all">
        ⬇️ Export everything I made (.zip)
      </a>
    </div>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((a) => (
        <button key={a.id} onClick={() => onOpen(a)} className="rounded-3xl bg-white p-4 text-left ring-2 ring-violet-100 transition hover:-translate-y-0.5 hover:ring-violet-400">
          <p className="text-3xl">{kindEmoji(a.kind)}</p>
          <p className="mt-1 text-lg font-extrabold">{a.title}</p>
          <p className="text-sm text-slate-600">{a.summary ?? ""}</p>
          <p className="mt-2 text-xs font-semibold text-slate-500">
            v{a.version} · {a.published ? (a.kind === "game" ? "In the Hub Arcade" : "In the Hub Gallery") : "Just mine"}
          </p>
        </button>
      ))}
    </div>
    </div>
  );
}

