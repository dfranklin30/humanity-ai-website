/**
 * Kids AI Studio — browser API client and shared types.
 * Thin fetch wrappers; all requests carry the site session cookie.
 */

/** `choices`: pick one (enforced). `ideas`: tappable suggestions for a free-text box; typing anything is still fine. */
export type FieldDef = { key: string; label: string; hint: string; required?: boolean; choices?: string[]; ideas?: string[]; maxChars?: number };
export type ModeId = "game" | "blocks" | "story" | "prompt" | "music" | "quest" | "video" | "robot" | "homework" | "language" | "lingo" | "agent" | "advanced";
export type ModeDef = {
  id: ModeId;
  name: string;
  emoji: string;
  tagline: string;
  blurb: string;
  artifactKind: ArtifactMeta["kind"];
  interaction: "form" | "chat" | "both";
  createFields: FieldDef[];
  changeHint: string;
  starters?: { label: string; values?: Record<string, string>; message?: string }[];
  chatGreeting?: string;
  chatPlaceholder?: string;
  needsApproval: boolean;
};

export type Capability = { provider: string; ready: boolean; outage?: { since: string; why: string } };
export type StudioConfig = {
  googleReady?: boolean;
  signupsOpen?: boolean;
  enabled: boolean;
  aiReady: boolean;
  imagesReady: boolean;
  ttsReady: boolean;
  screeningReady: boolean;
  capabilities: { text: Capability; ossText: Capability; image: Capability; video: Capability; music: Capability; tts: Capability; screening: { configured: boolean; required: boolean }; mock: boolean };
  modes: ModeDef[];
  avatars: string[];
  /** Emoji Playground on? (off when the image model is not configured). */
  customAvatars: boolean;
  playground: Playground;
  maxFieldChars: number;
  maxChatChars: number;
};

export type PlaygroundField = "who" | "look" | "extra" | "mood";
export type PlaygroundOption = { id: string; label: string; emoji: string; prompt: string };
export type Playground = Record<PlaygroundField, { label: string; options: PlaygroundOption[] }>;
export type PlaygroundPick = Partial<Record<PlaygroundField, string>> & { text?: string };

export type Flag = { layer: string; category: string; detail?: string; severity?: number };

export type ForgeStep = {
  key: string;
  label: string;
  state: "running" | "done" | "skipped" | "failed";
  detail?: string;
  ms?: number;
};

export type StudioRequest = {
  quality?: "fast" | "studio";
  /** Live pipeline steps while a studio build runs. */
  progress?: ForgeStep[];
  id: number;
  classId: number;
  childId: number | null;
  mode: ModeId;
  kind: "create" | "change" | "chat";
  input: Record<string, string>;
  /** `held`: screening said no, but it is the facilitator's call; the order waits for them. */
  status: "queued" | "working" | "done" | "blocked" | "failed" | "held";
  message: string | null;
  flags?: Flag[];
  flagged?: boolean;
  resultArtifactId: number | null;
  createdAt: string;
  completedAt: string | null;
};

export type ArtifactMeta = {
  id: number;
  classId: number;
  childId: number | null;
  kind: "game" | "blocks" | "story" | "image" | "quest" | "video" | "robot" | "chat" | "audio" | "hero" | "site" | "adventure" | "lingo" | "agent";
  title: string;
  mime: string;
  summary: string | null;
  approved: boolean;
  published: boolean;
  version: number;
  parentArtifactId: number | null;
  createdAt: string;
  nickname?: string | null;
  avatar?: string | null;
  /** Hub only: which class a shared piece came from (set when the Hub spans the club's classes). */
  class_name?: string;
};
export type Artifact = ArtifactMeta & { content: string };

/** Where a shared piece shows in the Hub: a game is always a game, everything else is Gallery. */
export function hubShelf(kind: ArtifactMeta["kind"] | string): "arcade" | "gallery" {
  return kind === "game" || kind === "blocks" ? "arcade" : "gallery";
}

/**
 * Media references inside an artifact come in three shapes: a stored file
 * (`aik://r12/cover.png`, served through the API with the artifact's own
 * access check), an inline data URI (no media store configured), or, from
 * before the media store existed, bare base64 in `content`. This turns any of
 * them into something an <img>, <audio> or <video> can load.
 */
export function mediaSrc(artifactId: number, ref: string | undefined | null, mime?: string): string | undefined {
  if (!ref) return undefined;
  if (ref.startsWith("aik://")) return `/api/aik/artifacts/${artifactId}/media/${ref.slice(6)}`;
  if (ref.startsWith("data:")) return ref;
  if (mime && /^[A-Za-z0-9+/=\s]+$/.test(ref.slice(0, 64))) return `data:${mime};base64,${ref}`;
  return undefined;
}
export const downloadUrl = (artifactId: number) => `/api/aik/artifacts/${artifactId}/download`;
export const bookPdfUrl = (artifactId: number) => `/api/aik/artifacts/${artifactId}/book.pdf`;
/** One file to keep, for any kind of piece. */
export const exportUrl = (artifactId: number) => `/api/aik/artifacts/${artifactId}/export`;
export const wordsUrl = (artifactId: number) => `/api/aik/artifacts/${artifactId}/words.txt`;
/** A Code Blocks program as a Scratch 3 project file (.sb3), for the Scratch editor's "Load from your computer". */
export const scratchUrl = (artifactId: number) => `/api/aik/artifacts/${artifactId}/scratch.sb3`;
export const childExportZipUrl = "/api/aik/child/export.zip";
export const hubExportZipUrl = "/api/aik/hub/export.zip";

/** A finished picture book, as Story Maker stores it. */
export type BookPage = { n: number; text: string; scene: string; image?: string; audio?: string };
export type Book = {
  format: "book";
  title: string;
  hero: { name: string; look: string };
  style: string;
  cover: { scene: string; image?: string };
  pages: BookPage[];
  theEnd: string;
  madeWith: { text: boolean; pictures: boolean; narration: boolean };
  /** Language Passport: the woven words, each with its recording. */
  lang?: LangBlock;
};
/** Language Passport: what a woven-word book adds. Page text marks a woven word as [[word|english]]. */
export type LangWord = { word: string; english: string; say: string; roman?: string; emoji: string; audio?: string };
export type LangBlock = {
  code: string;
  label: string;
  flag: string;
  hello: string;
  rtl: boolean;
  topic: string;
  words: LangWord[];
  phrase: { text: string; english: string; say: string; roman?: string; audio?: string };
  checked: boolean;
};
/** A finished movie, as Video Maker stores it. */
export type MovieShot = { shot: number; description: string; seconds: number; videoPrompt: string; clip?: string };
export type ShotFidelity = { shot: number; score: number | null; same: boolean | null; differences: string; take: number };
/** How faithfully each shot kept the main character (server: aik/fidelity.ts). */
export type FidelityReport = { checked: boolean; reference: "hero portrait" | "first shot" | "none"; threshold: number; shots: ShotFidelity[]; average: number | null; retakes: number };
export type Movie = { format: "movie"; title: string; style: string; shots: MovieShot[]; movie?: string; narration?: string; madeWith: { shots: boolean; narration: boolean; cut: boolean }; fidelity?: FidelityReport };

/* ------------------------------------------------------------------ *
 * Robotics Lab build missions
 * ------------------------------------------------------------------ */

export type RobotKit = "spike_prime" | "spike_essential";
export const ROBOT_KIT_LABEL: Record<RobotKit, string> = { spike_prime: "SPIKE Prime", spike_essential: "SPIKE Essential" };
/** What each kit can sense: the Robotics Lab narrows "It senses" to these. */
export const ROBOT_SENSES: Record<RobotKit, string[]> = {
  spike_prime: ["distance", "color", "light", "buttons", "tilt/shake"],
  spike_essential: ["color", "light", "tilt/shake"],
};
export type MissionBuildStep = { id: string; do: string; why: string; check: string };
export type MissionCodeStep = { id: string; goal: string; hints: [string, string, string]; blocks: string[] };
export type MissionTestStep = { id: string; do: string; expect: string };
export type Mission = { build: MissionBuildStep[]; code: MissionCodeStep[]; test: MissionTestStep[] };
export type RobotPlan = {
  name?: string;
  job?: string;
  platform?: "spike";
  kit?: RobotKit;
  parts?: string[];
  steps?: string[];
  code?: string;
  safetyNote?: string;
  note?: string;
  spike?: { kit?: string; parts?: string[]; blocks?: string[]; note?: string };
  mission?: Mission;
  /** The child's Code Lab workspace (Blockly state), saved with the robot. */
  lab?: { state: unknown; at: number };
};
export type StepProgress = { done: boolean; hints: number; revealed: boolean; stuck: boolean; photoChecks: number; lastCheck: string };
export type RobotProgress = { steps: Record<string, StepProgress>; total: number };
export type RobotSummary = { childId: number; artifactId: number; title: string; done: number; total: number; hints: number; stuck: boolean; updatedAt: string };
export type StepAction = "done" | "undo" | "hint" | "reveal" | "stuck";
export const childRobotProgress = (artifactId: number) => call<RobotProgress>("GET", `/child/robots/${artifactId}/progress`);
export const childRobotStep = (artifactId: number, stepId: string, action: StepAction) =>
  call<RobotProgress>("POST", `/child/robots/${artifactId}/progress`, { stepId, action });
export const fRobotProgress = (artifactId: number) => call<RobotProgress>("GET", `/facilitator/robots/${artifactId}/progress`);
export type BuildCheck = { looksRight: boolean | null; message: string };
/** 📸 One picture of one build step: screened, looked at once, never saved. */
export const childRobotCheck = (artifactId: number, stepId: string, photo: string) =>
  call<{ verdict: BuildCheck }>("POST", `/child/robots/${artifactId}/check`, { stepId, photo });

export type PublicClass = {
  id: number;
  name: string;
  code: string;
  modes: ModeId[];
  ticketLimit: number;
  chatTurnLimit: number;
  paused: boolean;
  locked: boolean;
  soundEnabled: boolean;
  advancedEnabled?: boolean;
  hubAllClasses?: boolean;
  micEnabled: boolean;
  /** The LEGO SPIKE set this class builds with in Robotics Lab. */
  robotKit?: RobotKit;
  sessionStartedAt: string;
  createdAt: string;
};

export type ChildSummary = {
  id: number;
  nickname: string;
  avatar: string;
  consentRecorded: boolean;
  consentRecordedAt: string | null;
  muted: boolean;
  pinLocked: boolean;
  ticketsUsed: number;
  chatTurnsUsed: number;
  createdAt: string;
};

export type Role = "member" | "facilitator" | "admin";

export type Facilitator = {
  id: number;
  email: string;
  displayName: string;
  isAdmin: boolean;
  role: Role;
  emailVerified: boolean;
  /** False for a plain member: classes and children are out of reach. */
  canRunClasses: boolean;
  hasPassword: boolean;
  usesGoogle: boolean;
  createdAt?: string;
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/aik${path}`, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* no body */
  }
  if (!res.ok) {
    // A lost session anywhere in the Hub shows the sign-in screen in place, and
    // the Hub returns to the same tab or tool afterwards.
    if (res.status === 401 && typeof window !== "undefined") window.dispatchEvent(new CustomEvent("aik:unauthorized", { detail: { path } }));
    throw new ApiError(res.status, data?.error || "Something went wrong.");
  }
  return data as T;
}

/* Public */
export const getConfig = () => call<StudioConfig>("GET", "/config");

/* Child */
export const childLookupClass = (code: string) => call<{ className: string; children: { id: number; nickname: string; avatar: string }[] }>("POST", "/child/class", { code });
export const childLogin = (code: string, childId: number, pin: string) => call<{ ok: true }>("POST", "/child/login", { code, childId, pin });
/** Sign in with just the class key: tap an existing name, or join with a new nickname + avatar. */
export const childJoin = (code: string, who: { childId: number } | { nickname: string; avatar: string }) => call<{ ok: true }>("POST", "/child/join", { code, ...who });
export const childLogout = () => call<{ ok: true }>("POST", "/child/logout");
/** Emoji Playground before joining: the class code is the key. Resolves to an `img:…` avatar value. */
export const childMakeAvatar = (code: string, pick: PlaygroundPick) => call<{ avatar: string; description: string }>("POST", "/child/avatar/make", { code, ...pick });
/** Signed in: draw a new one (pick) or put on an existing value (avatar); either way it is worn at once. */
export const childSetAvatar = (body: PlaygroundPick | { avatar: string }) => call<{ avatar: string; description?: string }>("POST", "/child/avatar", body);
export type ChildMe = {
  child: { id: number; nickname: string; avatar: string; muted: boolean };
  class: { id: number; name: string; modes: ModeId[]; paused: boolean; locked: boolean; ticketLimit: number; chatTurnLimit: number; advancedEnabled?: boolean; hubAllClasses?: boolean; micEnabled?: boolean; robotKit?: RobotKit };
  ticketsUsed: number;
  chatTurnsUsed: number;
  requests: StudioRequest[];
  portfolio: ArtifactMeta[];
  sessionExpiresAt: number;
};
export const childMe = () => call<ChildMe>("GET", "/child/me");
export const childSubmit = (body: { mode: ModeId; kind: "create" | "change" | "chat"; projectArtifactId?: number; remixFrom?: number; input: Record<string, string> }) =>
  call<{ request: StudioRequest; used: number }>("POST", "/child/requests", body);
export const childSpeak = (artifactId: number, voice?: VoiceChoice | null) =>
  call<{ audio: string; mime: string }>("POST", `/child/artifacts/${artifactId}/speak`, voice ? { voice } : undefined);
export const childVoices = () => call<{ voices: VoiceOption[] }>("GET", "/child/voices");
/** One adventure page read aloud (works for the Studio, the Hub Gallery and staff). */
export const speakAdventurePage = (artifactId: number, pageId: string, voice?: VoiceChoice | null) =>
  call<{ audio: string; mime: string }>("POST", `/artifacts/${artifactId}/speak-page`, voice ? { pageId, voice } : { pageId });

/* The Hero Guide */
export type GuideGo = "remix" | "make" | "hub" | "arcade" | "gallery" | "lounge";
export type GuideStep = {
  id: "hello" | "remix" | "changes" | "hub" | "front";
  where: "remix" | "make" | "hub";
  title: string;
  say: string;
  action?: { label: string; go: GuideGo };
  listen?: { word: string; label: string; go: "arcade" | "gallery" | "lounge" }[];
};
export type GuideHero = { artifactId: number; name: string; portrait: string | null; voice: VoiceChoice | null };
export type GuideInfo = {
  steps: GuideStep[];
  heroes: GuideHero[];
  tune: { artifactId: number; title: string; src: string } | null;
  voices: VoiceOption[];
  ttsReady: boolean;
  micAllowed: boolean;
};
export type GuideLine = { kind: "step"; id: GuideStep["id"] } | { kind: "reply"; id: "arcade" | "lounge" | "gallery" | "unsure" } | { kind: "preview" };
export const childGuide = () => call<GuideInfo>("GET", "/child/guide");
export const childGuideSay = (body: { line: GuideLine; heroId?: number; heroName?: string; voice?: VoiceChoice | null }) =>
  call<{ text: string; audio: string | null; mime: string | null }>("POST", "/child/guide/say", body);
export const childGuideHear = (text: string) => call<{ room: "arcade" | "lounge" | "gallery" | null }>("POST", "/child/guide/hear", { text });
export const childRequest = (id: number) => call<{ request: StudioRequest }>("GET", `/child/requests/${id}`);
export const childArcade = () => call<{ items: ArtifactMeta[] }>("GET", "/child/arcade");
/** The Hub: games on the Arcade shelf, everything else in the Gallery; across the club's classes when the facilitator allows it. */
/** Saves a child's own block program (kind "blocks": the program itself) or Code Lab workspace (kind "robot": under "lab"). */
export const childSaveLab = (artifactId: number, body: { program?: unknown; state?: unknown }) => call<{ ok: true }>("PUT", `/child/artifacts/${artifactId}/lab`, body);
export const hubSaveLab = (artifactId: number, body: { program?: unknown; state?: unknown }) => call<{ ok: true }>("PUT", `/hub/artifacts/${artifactId}/lab`, body);
export const childHub = () => call<{ arcade: ArtifactMeta[]; gallery: ArtifactMeta[]; acrossClasses: boolean }>("GET", "/child/hub");
/** A guardrail door after a held or blocked order. "reword" may bring back a screened, kid-safe rewording of the order to start from. */
export type Door = "reword" | "lounge" | "advanced";
export const childDoor = (requestId: number, door: Door) =>
  call<{ ok: true; door: Door; suggestion: { values: Record<string, string>; changes: string[] } | null }>("POST", `/child/requests/${requestId}/door`, { door });
/* Child: the Remix workflow (hero → put them in → remix → ideas) */
export const childRemixInfo = () => call<{ styles: string[]; tools: ModeId[] }>("GET", "/child/remix");
export const childSaveHero = (body: { name: string; look: string; personality?: string; style: string; voice?: { provider: string; id: string } | null; heroId?: number }) =>
  call<{ request: StudioRequest; used: number }>("POST", "/child/heroes", body);
export const childRemixSuggest = (artifactId: number, mode: ModeId) =>
  call<{ source: { id: number; title: string; kind: string }; mode: ModeId; values: Record<string, string>; ai: boolean }>("POST", "/child/remix/suggest", { artifactId, mode });
export const childRemixIdeas = (artifactId: number) => call<{ source: { id: number; title: string; kind: string }; ideas: Idea[] }>("POST", "/child/remix/ideas", { artifactId });

export type LoungeItem = { id: number | string; title: string; url: string; source: string; note: string; youtubeId?: string; starter?: boolean; class_id?: number | null };
export const fLounge = () => call<{ items: LoungeItem[]; starters: LoungeItem[] }>("GET", "/facilitator/lounge");
export const fLoungeAdd = (body: { title: string; url: string; source?: string; note?: string; classId?: number | null }) => call<{ item: LoungeItem }>("POST", "/facilitator/lounge", body);
export const fLoungeRemove = (id: number | string) => call<{ ok: true }>("DELETE", `/facilitator/lounge/${id}`);
export const childLounge = () => call<{ picked: LoungeItem[]; made: ArtifactMeta[] }>("GET", "/child/lounge");

export const DESK_TOOLS = [
  { id: "hint", label: "Help me with this", blurb: "Type your problem. The tutor explains the idea, shows an example, and does the steps with you.", placeholder: "I'm stuck on 3/4 + 1/8…" },
  { id: "lesson", label: "Teach me the idea", blurb: "Learn how it works, with two worked examples.", placeholder: "How does long division work?" },
  { id: "practice", label: "Give me practice", blurb: "Four new problems to try, then get them checked.", placeholder: "Practice on multiplying fractions" },
  { id: "check", label: "Check my answers", blurb: "Send your answers; find out which to look at again.", placeholder: "1) 12  2) 3/4  3) 56  4) 9" },
  { id: "read", label: "Read with me", blurb: "A short passage and three questions.", placeholder: "A passage about volcanoes" },
  { id: "research", label: "Research notes", blurb: "Background facts to check for a report.", placeholder: "Notes for a report on the water cycle" },
] as const;
export type DeskTool = (typeof DESK_TOOLS)[number]["id"];
export const DESK_SUBJECTS = [
  { id: "math", label: "Math", emoji: "➗" },
  { id: "reading", label: "Reading", emoji: "📖" },
  { id: "writing", label: "Writing", emoji: "✏️" },
  { id: "science", label: "Science", emoji: "🔬" },
  { id: "social", label: "Social Studies", emoji: "🌍" },
] as const;
export type DeskSubject = (typeof DESK_SUBJECTS)[number]["id"];
export const childPublish = (id: number, publish: boolean) => call<{ ok: true }>("POST", `/child/artifacts/${id}/publish`, { publish });

/* Shared */
export const getArtifact = (id: number) => call<{ artifact: Artifact }>("GET", `/artifacts/${id}`);

/* Facilitator */
/* Accounts */
export const authSignup = (body: { email: string; password: string; displayName: string }) =>
  call<{ ok: true; check: "email" }>("POST", "/auth/signup", body);
export const authVerify = (token: string) => call<{ facilitator: Facilitator }>("POST", "/auth/verify", { token });
export const authForgot = (email: string) => call<{ ok: true }>("POST", "/auth/forgot", { email });
export const authReset = (token: string, password: string) => call<{ facilitator: Facilitator }>("POST", "/auth/reset", { token, password });
export const googleStartUrl = "/api/aik/auth/google/start";
export const adminAccounts = () => call<{ accounts: Facilitator[] }>("GET", "/admin/accounts");
export const adminSetRole = (id: number, role: Role) => call<{ account: Facilitator }>("PATCH", `/admin/accounts/${id}`, { role });

export const fLogin = (email: string, password: string) => call<{ facilitator: Facilitator }>("POST", "/facilitator/login", { email, password });
export const fLogout = () => call<{ ok: true }>("POST", "/facilitator/logout");
export const fMe = () => call<{ facilitator: Facilitator }>("GET", "/facilitator/me");
export const fChangePassword = (current: string, next: string) => call<{ ok: true }>("POST", "/facilitator/password", { current, next });
export const fAddFacilitator = (body: { email: string; password: string; displayName: string; isAdmin?: boolean }) => call<{ facilitator: Facilitator }>("POST", "/facilitator/facilitators", body);
export const fClasses = () => call<{ classes: PublicClass[] }>("GET", "/facilitator/classes");
export const fCreateClass = (name: string) => call<{ class: PublicClass }>("POST", "/facilitator/classes", { name });
export type ClassFacilitator = { id: number; email: string; displayName: string; owner: boolean };
export type ClassDetail = { class: PublicClass; children: ChildSummary[]; requests: StudioRequest[]; approvals: ArtifactMeta[]; doors?: Record<string, number>; facilitators?: ClassFacilitator[]; robots?: RobotSummary[] };
export const fClass = (id: number) => call<ClassDetail>("GET", `/facilitator/classes/${id}`);
export const fAddClassFacilitator = (classId: number, email: string) => call<{ facilitators: ClassFacilitator[] }>("POST", `/facilitator/classes/${classId}/facilitators`, { email });
export const fRemoveClassFacilitator = (classId: number, facilitatorId: number) =>
  call<{ facilitators: ClassFacilitator[] }>("DELETE", `/facilitator/classes/${classId}/facilitators/${facilitatorId}`);
export const fPatchClass = (id: number, patch: Partial<{ name: string; modes: ModeId[]; ticketLimit: number; chatTurnLimit: number; paused: boolean; locked: boolean; soundEnabled: boolean; advancedEnabled: boolean; hubAllClasses: boolean; micEnabled: boolean; robotKit: RobotKit }>) =>
  call<{ class: PublicClass }>("PATCH", `/facilitator/classes/${id}`, patch);
export const fNewSession = (id: number) => call<{ class: PublicClass }>("POST", `/facilitator/classes/${id}/new-session`);
export const fRotateCode = (id: number) => call<{ class: PublicClass }>("POST", `/facilitator/classes/${id}/rotate-code`);
export const fDeleteClass = (id: number, confirmName: string) => call<{ ok: true }>("DELETE", `/facilitator/classes/${id}`, { confirmName });
export const fAddChild = (classId: number, body: { nickname: string; avatar: string; pin?: string; consentRecorded?: boolean }) => call<{ child: ChildSummary }>("POST", `/facilitator/classes/${classId}/children`, body);
export const fPatchChild = (classId: number, childId: number, patch: Partial<{ nickname: string; avatar: string; pin: string; consentRecorded: boolean; muted: boolean; unlock: boolean }>) =>
  call<{ child: ChildSummary }>("PATCH", `/facilitator/classes/${classId}/children/${childId}`, patch);
export const fDeleteChild = (classId: number, childId: number) => call<{ ok: true }>("DELETE", `/facilitator/classes/${classId}/children/${childId}`);
export const fApprove = (artifactId: number, approve: boolean) => call<{ ok: true }>("POST", `/facilitator/artifacts/${artifactId}/approve`, { approve });
/** Let a held order run: as the child wrote it, or with the facilitator's edited words. */
export const fUnblock = (requestId: number, input?: Record<string, string>) => call<{ ok: true }>("POST", `/facilitator/requests/${requestId}/unblock`, input ? { input } : {});
/** The facilitator agrees with the screening: the held order becomes a block. */
export const fKeepBlocked = (requestId: number) => call<{ ok: true }>("POST", `/facilitator/requests/${requestId}/keep-blocked`, {});
export const fProjector = (classId: number, body: { mode: ModeId; kind: "create" | "change" | "chat"; projectArtifactId?: number; input: Record<string, string> }) =>
  call<{ request: StudioRequest }>("POST", `/facilitator/classes/${classId}/projector`, body);
export const fRequest = (id: number) => call<{ request: StudioRequest }>("GET", `/facilitator/requests/${id}`);
export const fExportUrl = (classId: number) => `/api/aik/facilitator/classes/${classId}/export`;
export const fExportZipUrl = (classId: number) => `/api/aik/facilitator/classes/${classId}/export.zip`;
export const fFeedUrl = (classId: number) => `/api/aik/facilitator/classes/${classId}/feed`;

/* ------------------------------------------------------------------ *
 * The Hub — /aiforkids/hub
 * Staff-side: the same tools and the same screened pipeline, without the
 * kid-sized limits, plus projects to file the work under.
 * ------------------------------------------------------------------ */

export type ProjectKind = "org" | "program" | "class";

export type Project = {
  id: number;
  facilitator_id: number;
  class_id: number | null;
  name: string;
  summary: string;
  kind: ProjectKind;
  week: number | null;
  archived: boolean;
  created_at: string;
  updated_at: string;
  artifacts?: number;
  participant_name?: string | null;
  participant_email?: string | null;
  sent_at?: string | null;
};

export type HubState = {
  facilitator: Facilitator;
  workspaceId: number;
  capabilities: StudioConfig["capabilities"];
  tools: ModeDef[];
  projects: Project[];
  recent: ArtifactMeta[];
  classes: PublicClass[];
};

export const hubLoad = () => call<HubState>("GET", "/hub");
export const hubCreateProject = (body: { name: string; summary?: string; kind?: ProjectKind; week?: number | null }) =>
  call<{ project: Project }>("POST", "/hub/projects", body);
export const hubProject = (id: number) => call<{ project: Project; artifacts: ArtifactMeta[] }>("GET", `/hub/projects/${id}`);
export const hubPatchProject = (id: number, patch: Partial<{ name: string; summary: string; archived: boolean }>) =>
  call<{ project: Project }>("PATCH", `/hub/projects/${id}`, patch);
export const hubDeleteProject = (id: number) => call<{ ok: true }>("DELETE", `/hub/projects/${id}`);
export const hubFileArtifact = (artifactId: number, projectId: number | null) =>
  call<{ ok: true }>("PATCH", `/hub/artifacts/${artifactId}/project`, { projectId });
export const hubSubmit = (body: { mode: ModeId; kind: "create" | "change" | "chat"; projectArtifactId?: number; projectId?: number | null; remixFrom?: number; quality?: "fast" | "studio"; input: Record<string, string>; photo?: string }) =>
  call<{ request: StudioRequest; projectId: number | null }>("POST", "/hub/requests", body);
export const hubRequest = (id: number) => call<{ request: StudioRequest }>("GET", `/hub/requests/${id}`);
export const hubSpeak = (artifactId: number, voice?: VoiceChoice | null) =>
  call<{ audio: string; mime: string }>("POST", `/hub/artifacts/${artifactId}/speak`, voice ? { voice } : undefined);

/** Poll a child request until it settles (done/blocked/failed). */
/**
 * How long the screen keeps waiting for a movie, whatever the caller asked
 * for. Three Sora shots take two to five minutes when the lane is free, and
 * longer when another class is filming: the server queues shots and keeps
 * going, so giving up at three or five minutes told people the movie had
 * failed while it was still being made.
 */
const MOVIE_WAIT_MS = 20 * 60_000;

export async function waitForRequest(id: number, getter: (id: number) => Promise<{ request: StudioRequest }>, onTick?: (r: StudioRequest) => void, timeoutMs = 120_000): Promise<StudioRequest> {
  const start = Date.now();
  let delay = 900;
  for (;;) {
    const { request } = await getter(id);
    onTick?.(request);
    if (request.status === "done" || request.status === "blocked" || request.status === "failed" || request.status === "held") return request;
    const budget = request.mode === "video" ? Math.max(timeoutMs, MOVIE_WAIT_MS) : timeoutMs;
    if (Date.now() - start > budget) return { ...request, status: "failed", message: "That took too long. Try again!" };
    await new Promise((r) => setTimeout(r, delay));
    delay = Math.min(delay * 1.3, 3000);
  }
}

/* ------------------------------------------------------------------ *
 * Review queue and audit trail
 * ------------------------------------------------------------------ */

export type PendingItem = ArtifactMeta & { class_name: string | null; nickname: string | null; created_at: string };
export type AuditEntry = {
  id: number;
  class_id: number | null;
  actor_type: string;
  actor_id: number | null;
  action: string;
  detail: any;
  created_at: string;
  class_name: string | null;
};

export const hubReview = () => call<{ pending: PendingItem[] }>("GET", "/hub/review");
export const hubAudit = (limit = 200) => call<{ entries: AuditEntry[] }>("GET", `/hub/audit?limit=${limit}`);
export const fApproveArtifact = (artifactId: number, approve: boolean) =>
  call<{ ok: true }>("POST", `/facilitator/artifacts/${artifactId}/approve`, { approve });


/* ------------------------------------------------------------------ *
 * Remix workflow
 * ------------------------------------------------------------------ */

export type FileLink = { label: string; url: string; type: "pdf" | "image" | "audio" | "video" | "html" | "text" | "json" };
export type VoiceChoice = { provider: "elevenlabs" | "azure"; id: string; name?: string };
export type VoiceOption = { provider: "elevenlabs" | "azure"; id: string; name: string; description: string };
export type Hero = { format: "hero"; name: string; look: string; personality: string; style: string; portrait?: string; voice?: VoiceChoice; sample?: string; sampleText?: string };

export type LibraryItem = {
  id: number;
  classId: number;
  childId: number | null;
  kind: ArtifactMeta["kind"];
  title: string;
  summary: string | null;
  approved: boolean;
  published: boolean;
  version: number;
  projectId: number | null;
  projectName: string | null;
  remixOf: number | null;
  remixTitle: string | null;
  className: string;
  maker: string;
  createdAt: string;
  hero: Hero | null;
  files: FileLink[];
};

export type Idea = { tool: ModeId; title: string; pitch: string; values: Record<string, string> };
export type RemixStart = { source: { id: number; title: string; kind: string }; values: Record<string, string> };

export const hubLibrary = (projectId?: number | null) => call<{ items: LibraryItem[] }>("GET", `/hub/library${projectId ? `?projectId=${projectId}` : ""}`);
export const hubVoices = () => call<{ voices: VoiceOption[]; elevenlabs: boolean; azure: boolean; styles: string[] }>("GET", "/hub/voices");
export const hubSaveHero = (body: { name: string; look: string; personality?: string; style: string; voice?: { provider: string; id: string } | null; projectId?: number | null; heroId?: number }) =>
  call<{ request: StudioRequest }>("POST", "/hub/heroes", body);
export const hubRemixSuggest = (artifactId: number, mode: ModeId) =>
  call<{ source: { id: number; title: string; kind: string }; mode: ModeId; values: Record<string, string>; ai: boolean }>("POST", "/hub/remix/suggest", { artifactId, mode });
export const hubRemixIdeas = (artifactId: number) => call<{ source: { id: number; title: string; kind: string }; ideas: Idea[] }>("POST", "/hub/remix/ideas", { artifactId });
export const hubSendProject = (projectId: number, body: { participantName?: string; participantEmail: string; note?: string; send?: boolean }) =>
  call<{ project: Project; sent: boolean; saved?: boolean; reason?: string | null; to?: string; cc?: string[]; attached?: number; pieces?: number }>("POST", `/hub/projects/${projectId}/send`, body);

/* ---- Hub extras: AI box on every menu, Lounge video finder ---------- */
export const hubAssist = (menu: string, prompt: string) => call<{ reply: string; menu: string }>("POST", "/hub/assist", { menu, prompt });
export type LoungeSuggestion = { title: string; url: string; source: string; note: string; youtubeId?: string; kind: "video" | "search"; verified: string };
export const fLoungeTopics = () => call<{ topics: string[]; ages: string[]; channels: string[] }>("GET", "/facilitator/lounge/topics");
export const fLoungeSuggest = (body: { topic: string; ages: string; prompt?: string }) =>
  call<{ items: LoungeSuggestion[]; dropped: number }>("POST", "/facilitator/lounge/suggest", body);
