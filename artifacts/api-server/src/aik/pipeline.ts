/**
 * Kids AI Studio — request pipeline.
 *
 * runRequest() takes a queued request through every layer:
 *   input screening → model call → output screening → artifact → done
 * and publishes each state change to the class's live feed so the facilitator
 * dashboard updates in real time. Nothing here trusts the model's output.
 */
import { EventEmitter } from "events";
import { logger } from "../lib/logger";
import { aikConfig, isMusicConfigured } from "./config";
import * as store from "./store";
import type { RequestRow, ArtifactRow, ClassRow } from "./store";
import { getMode, validateInput, systemPrompt, chatSystemPrompt, userPrompt, isRedirect, extractHtml, extractJson, gameSummary, gameTitle, ROBOT_KIT_NAME, robotCoachPrompt, type ModeDef, type DeskTool, type DeskSubject, type RobotCoachRef, type RobotCoachStep } from "./modes";
import { cleanSnapProgram, snapProgramText, verifySnapProgram, SNAP_SPRITES } from "./snap";
import { checkQuestFacts, parseQuestDraft, questText, type QuestSheet } from "./quest";
import { agentAnswerPrompt, agentPlanPrompt, agentText, cleanAgentSpec, cleanPlan, runTool, TOOL_TEXT, type AgentSpec, type AgentTurn } from "./agent";
import { LINGO_TERMS } from "./modes";
import { completeText, generateImage, generateMusic, ContentFilteredError, type ChatTurn } from "./ai";
import { sendCareAlert } from "./mail";
import { forgeGame, refineJson, type ForgeStep } from "./forge";
import { stripArt, carryArt, type GameHero } from "./gameart";
import { writeBookDraft, buildBook, bookTextOnly, drawScreened, type Book, type BookDraft } from "./book";
import { findLanguage, writeLanguageDraft, languageUserPrompt, languageTextOnly, langBlock, recordWords, spokenText, type LangBook, type LangDef, type LangDraft } from "./language";
import { buildMovie, type Movie } from "./movie";
import { autofixFlag, fixable, fixNote, rewriteOrder, safeTakeRule, softenRule, stripPIIFromValues, type Fix } from "./autofix";
import { putMedia, discardMedia } from "./media";
import { verifyMicrobitCode } from "./verify";
import { loadRemixContext, remixBlock, type RemixContext } from "./remix";
import { screenCare, CARE_REPLY, screenInput, screenOutputText, scanGameCode, hardenGameHtml, stripLinks, contentSafetyImage, KID_MESSAGES, type Flag } from "./safety";
import { isContentSafetyConfigured, isImageConfigured, isTtsConfigured, isVideoConfigured } from "./config";

/* ------------------------------------------------------------------ *
 * Live feed
 * ------------------------------------------------------------------ */

export type FeedEvent =
  | { type: "request"; request: PublicRequest }
  | { type: "class"; klass: PublicClass }
  | { type: "approval"; artifact: Omit<ArtifactRow, "content"> }
  | { type: "coach"; robot: RobotSummary }
  | { type: "ping" };

/** One child's place in a Robotics Lab build mission, for the facilitator's roster. */
export type RobotSummary = { childId: number; artifactId: number; title: string; done: number; total: number; hints: number; stuck: boolean; updatedAt: string };

const bus = new EventEmitter();
bus.setMaxListeners(500);

export function publish(classId: number, ev: FeedEvent): void {
  bus.emit(`class:${classId}`, ev);
}
export function subscribe(classId: number, fn: (ev: FeedEvent) => void): () => void {
  const key = `class:${classId}`;
  bus.on(key, fn);
  return () => bus.off(key, fn);
}

/* ------------------------------------------------------------------ *
 * Public shapes (what the browser sees)
 * ------------------------------------------------------------------ */

export type PublicRequest = {
  id: number;
  classId: number;
  childId: number | null;
  mode: string;
  kind: string;
  input: any;
  status: string;
  message: string | null;
  flags: Flag[];
  resultArtifactId: number | null;
  quality: string;
  /** Step-by-step state of a studio build, empty on the fast path. */
  progress: any[];
  createdAt: string;
  completedAt: string | null;
};

export function toPublicRequest(r: RequestRow): PublicRequest {
  return {
    id: r.id,
    classId: r.class_id,
    childId: r.child_id,
    mode: r.mode,
    kind: r.kind,
    input: r.input,
    status: r.status,
    message: r.message,
    flags: Array.isArray(r.flags) ? r.flags : [],
    quality: r.quality ?? "fast",
    progress: Array.isArray(r.progress) ? r.progress : [],
    resultArtifactId: r.result_artifact_id,
    createdAt: r.created_at,
    completedAt: r.completed_at,
  };
}

/** Child-facing view: flags are hidden (they are for the facilitator). */
export function toChildRequest(r: RequestRow) {
  const p = toPublicRequest(r);
  return { ...p, flags: undefined, flagged: p.flags.length > 0 };
}

export type PublicClass = {
  id: number;
  name: string;
  code: string;
  modes: string[];
  ticketLimit: number;
  chatTurnLimit: number;
  paused: boolean;
  locked: boolean;
  soundEnabled: boolean;
  micEnabled: boolean;
  advancedEnabled: boolean;
  hubAllClasses: boolean;
  robotKit: store.RobotKit;
  sessionStartedAt: string;
  createdAt: string;
};

export function toPublicClass(c: ClassRow): PublicClass {
  return {
    id: c.id,
    name: c.name,
    code: c.code,
    modes: store.parseModes(c.modes),
    ticketLimit: c.ticket_limit,
    chatTurnLimit: c.chat_turn_limit,
    paused: c.paused,
    locked: c.locked,
    soundEnabled: c.sound_enabled,
    micEnabled: c.mic_enabled,
    advancedEnabled: c.advanced_enabled,
    hubAllClasses: c.hub_all_classes,
    robotKit: c.robot_kit,
    sessionStartedAt: c.session_started_at,
    createdAt: c.created_at,
  };
}

/* ------------------------------------------------------------------ *
 * The pipeline
 * ------------------------------------------------------------------ */

/**
 * Remix workflow state for a running request: which piece it came from, and
 * the hero whose look and voice must carry over. Keyed by request id and
 * dropped when the request finishes.
 */
const remixContexts = new Map<number, RemixContext>();

/** Repairs made while an order ran, in the child's words; complete() reads them back into the result note. */
const fixNotes = new Map<number, Fix[]>();
function rememberFixes(requestId: number, fixes: Fix[]): void {
  if (!fixes.length) return;
  fixNotes.set(requestId, [...(fixNotes.get(requestId) ?? []), ...fixes]);
}
function takeFixes(requestId: number): Fix[] {
  const f = fixNotes.get(requestId) ?? [];
  fixNotes.delete(requestId);
  return f;
}

/** Hidden request inputs written only by the routes, never by a form. */
export const REMIX_FROM_KEY = "__remixFrom";
export const PROJECT_KEY = "__projectId";

/** A hero from the Remix workflow, as the game forge wants them: the player, with their portrait. */
function heroForGame(ctx: RemixContext | undefined): GameHero | null {
  const h = ctx?.hero;
  return h ? { name: h.name, look: h.look, style: h.style, portraitPng: ctx?.portraitPng ?? null } : null;
}

function hiddenNumber(req: RequestRow, key: string): number | null {
  const n = Number(req.input?.[key]);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Which screening verdicts are a judgment call. Content Safety's category
 * scores, the video or image model's own filter, and output screening all
 * misfire on perfectly good club work ("Supergirl saves the day" was refused
 * by the video model twice). Those hold the order for the facilitator, who
 * walks over, reads it with the child and decides. Private data, the
 * blocklist, prompt attacks and system faults stay a hard stop, and so does a
 * "grown-up question" redirect, which already sends the child to an adult.
 */
const HOLD_LAYERS = new Set<string>(["content_safety", "output"]);
const HARD_LAYERS = new Set<string>(["pii", "blocklist", "prompt_shield", "system"]);
const HARD_CATEGORIES = new Set<string>(["redirect", "care_alert"]);
/** Screening itself being unreachable is not the child's fault: the order waits for a grown-up instead of dying. */
const SCREENING_DOWN = new Set<string>(["content_safety_unavailable", "content_safety_not_configured"]);
export function isScreeningDown(flags: unknown[]): boolean {
  return ((flags ?? []) as { category?: string }[]).some((f) => SCREENING_DOWN.has(String(f?.category)));
}

/** Would this set of flags hold the order for the facilitator rather than block it? Pure, so it can be tested. */
export function shouldHold(flags: unknown[]): boolean {
  const fs = (flags ?? []) as { layer?: string; category?: string }[];
  const hard = (f: { layer?: string; category?: string }) =>
    (HARD_LAYERS.has(String(f?.layer)) && !SCREENING_DOWN.has(String(f?.category))) || HARD_CATEGORIES.has(String(f?.category));
  return fs.some((f) => HOLD_LAYERS.has(String(f?.layer)) || SCREENING_DOWN.has(String(f?.category))) && !fs.some(hard);
}

/** The flag a facilitator's "unblock" leaves on the request; the next run reads it. */
export const UNBLOCKED_FLAG: Flag = { layer: "facilitator", category: "unblocked" };
export function wasUnblocked(r: Pick<RequestRow, "flags">): boolean {
  return Array.isArray(r.flags) && r.flags.some((f: any) => f?.layer === "facilitator" && f?.category === "unblocked");
}

/**
 * Where an order goes when the repairs run out. A class order waits for the
 * facilitator (held) so the child's idea is not lost; staff work in the Hub,
 * a prompt attack or a screening outage is simply blocked, as before.
 */
async function holdOrBlock(req: RequestRow, message: string, flags: Flag[]): Promise<void> {
  fixNotes.delete(req.id);
  if (aikConfig.alwaysFinish) {
    // Nothing waits for a grown-up. The repairs and the safe take have all run; this is a fresh start, not a hold.
    const done = [...flags, autofixFlag("exhausted", "repairs and the safe take did not pass; the child was asked for a fresh idea")];
    await finish(req, { status: "failed", message: KID_MESSAGES.tryNew, flags: done });
    await store.audit(req.class_id, "system", null, "request_failed_after_repairs", { requestId: req.id, flags: done, screeningMessage: message }).catch(() => {});
    return;
  }
  const klass = await store.getClass(req.class_id);
  const hard = flags.some((f) => f.layer === "prompt_shield" || (f.layer === "system" && !isScreeningDown([f])) || f.category === "care_alert");
  if (!aikConfig.autofix || hard || !klass || (klass.kind === "workspace" && !isScreeningDown(flags))) {
    await finish(req, { status: "blocked", message, flags });
    await store.audit(req.class_id, "system", null, "request_blocked", { requestId: req.id, flags }).catch(() => {});
    return;
  }
  const held = [...flags, autofixFlag("exhausted", "repairs used up; waiting for the facilitator")];
  await finish(req, { status: "held", message: KID_MESSAGES.held, flags: held });
  await store.audit(req.class_id, "system", null, "request_held", { requestId: req.id, flags: held, screeningMessage: message }).catch(() => {});
}

/**
 * The child's words as the input screen sees them.
 *
 * - A fixed-choice field (a style, a language, what a robot senses) holds one
 *   of OUR values: validateInput only accepts the mode's own choices, so
 *   screening them only ever finds our own wording.
 * - In Robotics Lab, LEGO is the kit the class builds with, not a franchise
 *   to keep out of a story ("LEGO" is on the brand list, so every SPIKE order
 *   and every "how do I plug in the LEGO motor?" was being rewritten or
 *   blocked). Every other term, and Content Safety, still apply to everything
 *   the child typed.
 */
export function screeningText(mode: Pick<ModeDef, "id" | "createFields">, input: ReturnType<typeof validateInput> & { ok: true }): string {
  let text = input.text;
  if (input.kind === "create") {
    text = mode.createFields
      .filter((f) => !f.choices && input.values[f.key])
      .map((f) => `${f.label}: ${input.values[f.key]}`)
      .join("\n");
  }
  if (mode.id === "robot") text = text.replace(/\blego\b/gi, "bricks");
  return text;
}

/**
 * Repair an order the screen stopped: private details out, then a kid-safe
 * rewrite that keeps the idea, each followed by a fresh screen. Null when the
 * repairs run out or the rewrite is unusable (the order is then held).
 */
async function repairOrder(
  mode: ModeDef,
  input: ReturnType<typeof validateInput> & { ok: true },
  hit: Flag[],
  staff: boolean,
): Promise<{ input: ReturnType<typeof validateInput> & { ok: true }; fixes: Fix[]; flags: Flag[] } | null> {
  if (input.kind === "chat") return null;
  const max = staff ? aikConfig.staffFieldChars : aikConfig.maxFieldChars;
  const fields: Pick<ModeDef, "name" | "createFields"> =
    input.kind === "create" ? mode : { name: mode.name, createFields: [{ key: "change", label: "Change", hint: "", required: true, maxChars: max }] };
  let values: Record<string, string> = input.kind === "create" ? { ...input.values } : { change: input.change };
  const fixes: Fix[] = [];
  const added: Flag[] = [];
  let flagsNow = hit;
  for (let attempt = 0; attempt < aikConfig.autofixTries; attempt++) {
    if (flagsNow.some((f) => f.layer === "pii")) {
      const stripped = stripPIIFromValues(fields, values);
      values = stripped.values;
      fixes.push("I left out some personal details");
      added.push(autofixFlag("pii_removed", stripped.removed.join(", ")));
    } else {
      const rewritten = await rewriteOrder(fields, values, flagsNow);
      if (!rewritten) return null;
      values = rewritten.values;
      fixes.push(...rewritten.changes);
      added.push(autofixFlag("order_rewritten", rewritten.changes.join("; ")));
    }
    const next = validateInput(mode, input.kind, values, { staff });
    if (!next.ok) return null;
    const again = await screenInput(screeningText(mode, next));
    if (again.ok) return { input: next, fixes, flags: [...added, ...again.flags] };
    if (!fixable(again.flags)) return null;
    flagsNow = again.flags;
  }
  if (!aikConfig.alwaysFinish) return null;
  // One clearly safe take before anything is given up on.
  const safe = await rewriteOrder(fields, values, flagsNow, "safe");
  if (!safe) return null;
  fixes.push(...safe.changes);
  added.push(autofixFlag("safe_take", safe.changes.join("; ")));
  const next = validateInput(mode, input.kind, safe.values, { staff });
  if (!next.ok) return null;
  const again = await screenInput(screeningText(mode, next));
  if (!again.ok) return null;
  return { input: next, fixes, flags: [...added, ...again.flags] };
}

async function finish(req: RequestRow, patch: Parameters<typeof store.finishRequest>[1]): Promise<RequestRow> {
  remixContexts.delete(req.id);
  let next = patch;
  if (patch.status === "blocked" && !aikConfig.alwaysFinish) {
    const flags: any[] = patch.flags ?? [];
    if (shouldHold(flags)) {
      // Hub work is the adult's own; only a class order waits for a facilitator,
      // except when screening itself is down: then the Hub order waits too, and
      // the facilitator re-runs it ("unblock") once screening is back.
      const klass = await store.getClass(req.class_id);
      if (klass && (klass.kind !== "workspace" || isScreeningDown(flags))) {
        next = { ...patch, status: "held", message: KID_MESSAGES.held };
        await store.audit(req.class_id, "system", null, "request_held", { requestId: req.id, flags, screeningMessage: patch.message }).catch(() => {});
      }
    }
  }
  const updated = (await store.finishRequest(req.id, next)) ?? req;
  publish(req.class_id, { type: "request", request: toPublicRequest(updated) });
  return updated;
}

export async function runRequest(requestId: number): Promise<void> {
  const req = await store.getRequest(requestId);
  if (!req) return;
  const klass = await store.getClass(req.class_id);
  const mode = getMode(req.mode);
  if (!klass || !mode) {
    await finish(req, { status: "failed", message: KID_MESSAGES.failed, flags: [{ layer: "system", category: "bad_request" }] });
    return;
  }

  // A facilitator who unblocked this order has already read it: their decision
  // stays on the record, and Content Safety's text verdict no longer stops it.
  // Everything else (private data, blocklist, prompt attacks, image and frame
  // screening, the provider's own filter) still runs exactly as before.
  const unblocked = wasUnblocked(req);
  const flags: Flag[] = unblocked ? [{ ...UNBLOCKED_FLAG, detail: (req.flags as any[]).find((f) => f?.layer === "facilitator")?.detail }] : [];
  try {
    await store.markWorking(req.id);
    publish(req.class_id, { type: "request", request: toPublicRequest({ ...req, status: "working" }) });

    // 1. Validate shape
    const isStaff = klass.kind === "workspace";
    const validated = validateInput(mode, req.kind, req.input, { staff: isStaff });
    if (!validated.ok) {
      await finish(req, { status: "blocked", message: validated.error, flags: [{ layer: "system", category: "invalid_input" }] });
      return;
    }
    // A repaired order (autofix) replaces this before the model sees it.
    let input: ReturnType<typeof validateInput> & { ok: true } = validated;

    // 2a. A child who is hurting gets care, not a block. Checked before any
    // screening so the words "hurt myself" never produce a scolding message.
    if (input.kind === "chat" && screenCare(input.message)) {
      await careAlert(req, mode, input.message);
      await finish(req, { status: "done", message: CARE_REPLY, flags: [...flags, { layer: "output", category: "care_alert" }] });
      return;
    }

    // 2. Screen the child's words. A hit no longer ends the order: private
    // details come out, unsafe words are rewritten kid-safe, and the result
    // is screened again (autofix.ts). Only a prompt attack, a child who is
    // hurting, or a screening outage still stops here.
    const screen = await screenInput(screeningText(mode, input));
    flags.push(...screen.flags);
    if (!screen.ok) {
      const onlyJudgmentCall = screen.flags.length > 0 && screen.flags.every((f) => f.layer === "content_safety");
      if (unblocked && onlyJudgmentCall) {
        logger.info({ requestId: req.id, flags: screen.flags }, "[aik] facilitator unblocked; running past Content Safety's text verdict");
      } else if (input.kind !== "chat" && fixable(screen.flags)) {
        const fixed = await repairOrder(mode, input, screen.flags, isStaff);
        if (!fixed) {
          await holdOrBlock(req, screen.kidMessage, flags);
          return;
        }
        input = fixed.input;
        flags.push(...fixed.flags);
        rememberFixes(req.id, fixed.fixes);
        await store.audit(req.class_id, "system", null, "request_autofixed", { requestId: req.id, fixes: fixed.fixes, flags: screen.flags }).catch(() => {});
        logger.info({ requestId: req.id, fixes: fixed.fixes }, "[aik] order repaired and screened again");
      } else {
        await finish(req, { status: "blocked", message: screen.kidMessage, flags });
        await store.audit(req.class_id, "system", null, "request_blocked", { requestId: req.id, flags: screen.flags });
        return;
      }
    }

    // Agent Maker: the chat is with the child's own agent, which thinks out loud.
    if (input.kind === "chat" && mode.id === "agent") {
      await runAgentTurn(req, input.message, flags);
      return;
    }
    // Guided chat turns have their own, shorter path.
    if (input.kind === "chat") {
      await runChatTurn(req, mode, input.message, flags, takePhoto(req.id), { tool: input.tool, subject: input.subject }, input.coach, input.program);
      return;
    }

    // 3. Load current project for change requests
    let current: ArtifactRow | null = null;
    if (input.kind === "change") {
      if (!req.project_artifact_id) {
        await finish(req, { status: "failed", message: KID_MESSAGES.failed, flags: [...flags, { layer: "system", category: "missing_project" }] });
        return;
      }
      current = await store.getArtifact(req.project_artifact_id);
      if (!current || current.class_id !== req.class_id || (req.child_id !== null && current.child_id !== req.child_id)) {
        await finish(req, { status: "failed", message: KID_MESSAGES.failed, flags: [...flags, { layer: "system", category: "project_not_owned" }] });
        return;
      }
    }

    /* ---- Remix workflow --------------------------------------------------
     * A create that starts from another piece (or a hero) gets that piece's
     * words as source material, after the person's own words were screened.
     * A change to a remixed piece keeps the hero's look and voice.         */
    {
      const sourceId = input.kind === "create" ? hiddenNumber(req, REMIX_FROM_KEY) : current?.remix_of ?? null;
      const source = sourceId ? await store.getArtifact(sourceId) : null;
      if (sourceId && (!source || !source.approved)) {
        await finish(req, { status: "failed", message: "The piece you're remixing isn't available any more.", flags: [...flags, { layer: "system", category: "remix_source_missing" }] });
        return;
      }
      if (source) {
        remixContexts.set(req.id, await loadRemixContext(source));
        if (input.kind === "create") input.text += remixBlock(source, mode.name);
      }
    }

    /* ---- Story Maker: the picture-book path ----------------------------
     * Writing, drawing, narrating and screening a book is its own pipeline
     * (book.ts). Create and change both go there; chat went up above.    */
    if (mode.id === "story" || mode.id === "language") {
      await runBook(req, mode, input, current, flags);
      return;
    }

    // 4. Model call (one retry with a tightened instruction on bad shape)
    // Robotics Lab: a new robot (or one already made as a mission) gets the LEGO SPIKE build-mission prompt for the class's kit.
    const robot = mode.id === "robot" ? robotSetup(input, current, klass) : undefined;
    if (robot && input.kind === "create") input.text += `\nKit: LEGO ${ROBOT_KIT_NAME[robot.kit]}`;
    const sys = systemPrompt(mode, { soundEnabled: klass.sound_enabled, robot });
    const usr = userPrompt(mode, input, current ? projectStateForModel(current) : null);

    /* ---- Studio path: plan, build, run it, repair, critique, polish ----
     * Only for a "create" in the Hub. Children stay on the fast path, and a
     * change request stays fast so iteration remains quick for everyone.  */
    /* Children now get the half of that path that matters most: their game is
     * run, checked and repaired before they see it. A game that throws on the
     * first frame used to reach a child under a green tick; now it reaches a
     * repair call instead. Critique and polish stay Hub-only for speed.     */
    const studio = req.quality === "studio";
    if ((studio || aikConfig.kidsVerifyGames) && mode.id === "game" && input.kind === "create") {
      // Progress writes are serialized: they fire faster than Postgres
      // round-trips, and unordered writes would leave the last-written row
      // showing an early step forever.
      let writeChain: Promise<unknown> = Promise.resolve();
      let forged: Awaited<ReturnType<typeof forgeGame>> | null = null;
      try {
        forged = await forgeGame({
        brief: input.text,
        soundEnabled: klass.sound_enabled,
        charBudget: studio ? aikConfig.studioGameChars : aikConfig.kidsGameChars,
        maxTokens: studio ? aikConfig.studioMaxTokens : mode.maxTokens,
        light: !studio,
        paintArt: isImageConfigured(),
        hero: heroForGame(remixContexts.get(req.id)),
        extraRules: studio ? undefined : "- This game is for a child to read and change: a <canvas> no larger than 640x400, and keep it simple enough to explain in one breath.",
        onProgress: (steps) => {
          writeChain = writeChain.then(() => store.setProgress(req.id, steps)).catch(() => {});
          publish(req.class_id, { type: "request", request: toPublicRequest({ ...req, status: "working", progress: steps }) });
        },
      });
      } catch (err) {
        logger.warn({ requestId: req.id, err: String((err as Error)?.message ?? err).slice(0, 200) }, "[aik] game forge failed; building the plain way instead");
      }
      await writeChain.catch(() => {});
      if (forged) {
        // The authoritative final state, whatever the streaming writes did.
        await store.setProgress(req.id, forged.steps).catch(() => {});
        const built = await buildArtifact(mode.id, forged.html, input, current, klass, flags, req.id);
        if (built.ok) {
          // Keep the planned title and pitch: they are better than anything
          // scraped back out of the markup.
          await complete(
            req,
            { ...built.artifact, title: forged.title || built.artifact.title, summary: forged.summary || built.artifact.summary },
            flags,
          );
          return;
        }
        if (built.blocked && !fixable(built.flags)) {
          await holdOrBlock(req, built.message, [...flags, ...built.flags]);
          return;
        }
        logger.warn({ requestId: req.id, flags: built.flags }, "[aik] forged game did not pass; building the plain way instead");
      }
      // A forge that threw, or a game that did not pass, is not the end: the
      // plain build below is a second chance, with the gentler retries it has.
      flags.push(autofixFlag("plain_build", "the checked game build did not finish; built the simple way"));
    }

    /* ---- 4 + 5. Model call, then an artifact, with repairs ------------
     * A wrong-shape reply gets one tighter retry. A screening hit (the
     * provider's own filter, a redirect, output screening, a refused picture)
     * gets `autofixTries` gentler retries. Only then is the order held for
     * the facilitator; it is never silently blocked.                      */
    let built: Extract<BuildResult, { ok: true }> | null = null;
    let sysNow = sys;
    let shapeRetried = false;
    let fixesLeft = aikConfig.autofix ? aikConfig.autofixTries : 0;
    let safeTaken = false;
    const gentler = (why: Flag[]) => {
      flags.push(autofixFlag("regenerated", why.map((f) => f.category).join(", ")));
      rememberFixes(req.id, ["I made it a bit gentler"]);
      sysNow = sys + softenRule(why);
    };
    // After the gentle retries, one clearly safe take; only then is the order given up on.
    const safeTake = (why: Flag[]): boolean => {
      if (!aikConfig.alwaysFinish || safeTaken) return false;
      safeTaken = true;
      flags.push(autofixFlag("safe_take", why.map((f) => f.category).join(", ")));
      rememberFixes(req.id, ["I made it a sunny, friendly version"]);
      sysNow = sys + softenRule(why) + safeTakeRule();
      return true;
    };
    while (!built) {
      let raw: string;
      try {
        raw = await completeText({ system: sysNow, user: usr, maxTokens: mode.maxTokens, temperature: mode.temperature, tier: mode.tier, mockKind: mode.id });
      } catch (err) {
        if (!(err instanceof ContentFilteredError)) throw err;
        const hit: Flag[] = [{ layer: "content_safety", category: "provider_filter" }];
        if (fixesLeft-- > 0) {
          gentler(hit);
          continue;
        }
        if (safeTake(hit)) continue;
        await holdOrBlock(req, KID_MESSAGES.unsafe, [...flags, ...hit]);
        return;
      }
      if (isRedirect(raw)) {
        const hit: Flag[] = [{ layer: "output", category: "redirect" }];
        if (fixesLeft-- > 0) {
          gentler(hit);
          continue;
        }
        if (safeTake(hit)) continue;
        await holdOrBlock(req, "That's a grown-up question. Let's ask your facilitator!", [...flags, ...hit]);
        return;
      }
      const attempt = await buildArtifact(mode.id, raw, input, current, klass, flags, req.id);
      if (attempt.ok) {
        built = attempt;
        break;
      }
      if (attempt.retryable && !shapeRetried) {
        shapeRetried = true;
        sysNow = sysNow + "\n\nIMPORTANT: your previous reply had the wrong format. Follow OUTPUT FORMAT exactly.";
        continue;
      }
      if (attempt.blocked && fixesLeft-- > 0 && fixable(attempt.flags)) {
        gentler(attempt.flags);
        continue;
      }
      if (attempt.blocked && fixable(attempt.flags) && safeTake(attempt.flags)) continue;
      if (attempt.blocked) {
        await holdOrBlock(req, attempt.message, [...flags, ...attempt.flags]);
        return;
      }
      await finish(req, { status: "failed", message: attempt.message, flags: [...flags, ...attempt.flags] });
      return;
    }
    /* ---- Robotics, for everyone: a plan a child will flash onto hardware
     * is checked (does the code parse? does it invent parts the micro:bit
     * already has?) and repaired once before it is shown. The studio path
     * below then adds its critique on top for facilitators.               */
    if (mode.id === "robot" && input.kind === "create") {
      const issues = verifyRobotJson(built.artifact.content);
      if (issues.length) {
        logger.info({ requestId: req.id, issues: issues.length }, "[aik] robot plan needs repair");
        try {
          const fixedRaw = await completeText({
            system: sys,
            user: `${usr}\n\nYour previous plan had these problems:\n- ${issues.join("\n- ")}\n\nReply with the complete corrected JSON and nothing else.\n\nPREVIOUS PLAN:\n${built.artifact.content}`,
            maxTokens: mode.maxTokens,
            temperature: 0.3,
            tier: mode.tier,
            mockKind: mode.id,
          });
          const fixed = await buildArtifact(mode.id, fixedRaw, input, current, klass, flags, req.id);
          if (fixed.ok && verifyRobotJson(fixed.artifact.content).length < issues.length) {
            built.artifact = fixed.artifact;
          }
        } catch (err) {
          logger.warn({ err, requestId: req.id }, "[aik] robot repair failed; shipping the first draft");
        }
      }
    }

    /* ---- Studio path for the writing studios --------------------------
     * Story, Quest and Robotics produce JSON, not a program, so there is
     * nothing to execute. They get the half of the pipeline that applies: a
     * second opinion against the brief and one revision — and, for Robotics,
     * the micro:bit code parsed and repaired first, because a child is about
     * to type that into MakeCode and flash it onto real hardware.        */
    if (req.quality === "studio" && input.kind === "create" && REFINABLE.has(mode.id)) {
      let writeChain: Promise<unknown> = Promise.resolve();
      const refined = await refineJson({
        kind: mode.id,
        brief: input.text,
        current: built.artifact.content,
        schemaHint: SCHEMA_HINTS[mode.id] ?? "",
        focus: CRITIQUE_FOCUS[mode.id],
        maxTokens: mode.maxTokens,
        verify: mode.id === "robot" ? verifyRobotJson : undefined,
        onProgress: (steps) => {
          writeChain = writeChain.then(() => store.setProgress(req.id, steps)).catch(() => {});
          publish(req.class_id, { type: "request", request: toPublicRequest({ ...req, status: "working", progress: steps }) });
        },
      }).catch((err) => {
        logger.warn({ err, requestId: req.id }, "[aik] refine failed; shipping the first draft");
        return null;
      });
      await writeChain.catch(() => {});
      if (refined) {
        await store.setProgress(req.id, refined.steps).catch(() => {});
        if (refined.changed) {
          // Re-screen the revision: it is new model output like any other.
          const rebuilt = await buildArtifact(mode.id, refined.json, input, current, klass, flags, req.id);
          if (rebuilt.ok) {
            await complete(req, rebuilt.artifact, flags);
            return;
          }
          logger.warn({ requestId: req.id }, "[aik] refined version failed screening; shipping the first draft");
        }
      }
    }

    await finalize(req, mode, built.artifact, flags);
  } catch (err) {
    logger.error({ err, requestId }, "[aik] pipeline error");
    await finish(req, { status: "failed", message: KID_MESSAGES.unavailable, flags: [...flags, { layer: "system", category: "error", detail: String((err as any)?.message ?? err).slice(0, 200) }] });
  }
}

/** The Hub project a request asked to be saved into, if the person owns it. */
async function projectFor(req: RequestRow): Promise<number | null> {
  const id = hiddenNumber(req, PROJECT_KEY);
  if (!id) return null;
  const [project, klass] = await Promise.all([store.getProject(id), store.getClass(req.class_id)]);
  return project && klass && project.facilitator_id === klass.facilitator_id ? project.id : null;
}

async function complete(req: RequestRow, artifactInput: NewArtifact, flags: Flag[]): Promise<void> {
  // In a staff workspace the facilitator is the approver, so there is no one
  // to hold media for. Screening still ran; only the human gate is skipped.
  const klass = await store.getClass(req.class_id);
  const approved = artifactInput.approved || klass?.kind === "workspace" || aikConfig.classAutoApprove;
  const artifact = await store.createArtifact({
    classId: req.class_id,
    childId: req.child_id,
    kind: artifactInput.kind,
    title: artifactInput.title,
    content: artifactInput.content,
    mime: artifactInput.mime,
    summary: artifactInput.summary,
    approved,
    parentArtifactId: req.project_artifact_id,
    // A new piece remembers what it was remixed from; a new version inherits it.
    remixOf: req.kind === "create" ? remixContexts.get(req.id)?.sourceId ?? null : null,
    projectId: await projectFor(req),
  });
  // The child reads what was repaired on the way, in the same note as the result.
  const note = `${artifactInput.kidNote ?? ""}${fixNote(takeFixes(req.id))}`.trim() || null;
  await finish(req, { status: "done", message: note, flags, resultArtifactId: artifact.id });
  if (!artifact.approved) {
    const { content, ...meta } = artifact;
    publish(req.class_id, { type: "approval", artifact: meta });
  }
}

/**
 * The last step for the studios whose artifact is a plan for a thing rather
 * than the thing itself. Video Maker's storyboard becomes a movie here.
 */
async function finalize(req: RequestRow, mode: ModeDef, artifact: NewArtifact, flags: Flag[]): Promise<void> {
  if (mode.id === "video" && isVideoConfigured()) {
    await runMovie(req, artifact, flags);
    return;
  }
  if (mode.id === "lingo" && (isImageConfigured() || isTtsConfigured())) {
    await runLingoBook(req, artifact, flags);
    return;
  }
  if (mode.id === "quest") {
    await runQuestExtras(req, artifact, flags);
    return;
  }
  await complete(req, artifact, flags);
}

function safeParseQuest(content: string): QuestSheet | null {
  try {
    const q = JSON.parse(content);
    return q && Array.isArray(q.items) ? (q as QuestSheet) : null;
  } catch {
    return null;
  }
}

/** Quest Helper: the fact check and the topic picture, with progress the child can watch. */
async function runQuestExtras(req: RequestRow, artifact: NewArtifact, flags: Flag[]): Promise<void> {
  const sheet = safeParseQuest(artifact.content);
  if (!sheet) {
    await complete(req, artifact, flags);
    return;
  }
  const { report, settle } = progressReporter(req);
  const steps: ForgeStep[] = [{ key: "write", label: "Writing the first draft", state: "done", detail: sheet.title }];
  const t0 = Date.now();
  const checkStep: ForgeStep = { key: "check", label: "A second helper reads every fact", state: "running" };
  report([...steps, checkStep]);
  const checked = await checkQuestFacts(sheet);
  const sure = checked.sheet.items.filter((i) => i.verdict === "likely").length;
  const shaky = checked.sheet.items.filter((i) => i.verdict === "double-check").length;
  steps.push({
    ...checkStep,
    state: checked.sheet.checked ? "done" : "skipped",
    detail: checked.sheet.checked ? [`${sure} look right`, shaky ? `${shaky} to double-check` : "", checked.fixes ? `${checked.fixes} fixed` : "", checked.dropped ? `${checked.dropped} dropped` : ""].filter(Boolean).join(" · ") : "the checker was unavailable; check every fact yourself",
    ms: Date.now() - t0,
  });
  let out: QuestSheet = checked.sheet;
  if (isImageConfigured() && out.pictureScene) {
    const picStep: ForgeStep = { key: "picture", label: "Drawing the topic", state: "running" };
    report([...steps, picStep]);
    const t1 = Date.now();
    const made = await drawScreened(`Bright, friendly educational illustration for a children's fact sheet about ${out.topic}. ${out.pictureScene}. Clean composition, no words, no letters, no people's faces.`, undefined, flags);
    if (made.png) {
      out = { ...out, image: await putMedia(req.id, "topic.png", Buffer.from(made.png, "base64"), "image/png") };
      steps.push({ ...picStep, state: "done", ms: Date.now() - t1 });
    } else steps.push({ ...picStep, state: made.blocked ? "failed" : "skipped", detail: made.message, ms: Date.now() - t1 });
  }
  await settle(steps);
  const kidNote = checked.sheet.checked ? `${sure} of ${out.items.length} facts look right to a second helper${shaky ? `; ${shaky} ${shaky === 1 ? "is" : "are"} marked to double-check` : ""}${checked.fixes ? `; ${checked.fixes} ${checked.fixes === 1 ? "was" : "were"} fixed` : ""}. Now it's your turn to check them!` : "Check every fact in a book or a kid-safe site — the second helper couldn't read them this time.";
  await complete(req, { ...artifact, content: JSON.stringify(out), summary: `${out.items.length} items to check`, approved: !out.image, kidNote }, flags);
}

type LingoContent = { title: string; kidDefinition: string; hero?: { name: string; look: string }; style?: string; coverScene?: string; pages: { text: string; scene?: string }[]; book?: Book; [k: string]: unknown };
function safeParseLingo(content: string): LingoContent | null {
  try {
    const l = JSON.parse(content);
    return l && Array.isArray(l.pages) ? (l as LingoContent) : null;
  } catch {
    return null;
  }
}

/**
 * Lingo's lesson as a picture book: the same cover → pages → narration pipeline
 * Story Maker uses, so the child's hero is drawn the same way on every page and
 * each page reads itself. The words were already screened; a picture that is
 * refused is skipped, never the lesson.
 */
async function runLingoBook(req: RequestRow, artifact: NewArtifact, flags: Flag[]): Promise<void> {
  const lingo = safeParseLingo(artifact.content);
  if (!lingo || !lingo.hero) {
    await complete(req, artifact, flags);
    return;
  }
  const { report, settle } = progressReporter(req);
  const writing: ForgeStep[] = [{ key: "write", label: "Writing the lesson", state: "done", detail: lingo.title }];
  report(writing);
  const remix = remixContexts.get(req.id);
  const draft: BookDraft = {
    title: lingo.title,
    hero: remix?.hero ? { name: remix.hero.name, look: remix.hero.look } : lingo.hero,
    style: lingo.style || "cheerful cartoon",
    coverScene: lingo.coverScene || lingo.pages[0]?.scene || `${lingo.hero.name} in the middle of the story`,
    pages: lingo.pages.map((p) => ({ text: p.text, scene: p.scene || p.text })),
    theEnd: lingo.kidDefinition,
  };
  const built = await buildBook({
    requestId: req.id,
    draft,
    previous: lingo.book ?? null,
    onProgress: (steps) => report([...writing, ...steps]),
    heroReferencePng: remix?.portraitPng ?? null,
    voice: remix?.voice ?? null,
  });
  if (!built.ok) {
    await settle([...writing, ...built.steps]);
    if (built.blocked) {
      await discardMedia(req.id);
      await holdOrBlock(req, built.message, [...flags, ...built.flags]);
      return;
    }
    // No pictures this time: the lesson still reads fine as words.
    await complete(req, { ...artifact, content: JSON.stringify({ ...lingo, book: undefined }) }, [...flags, ...built.flags]);
    return;
  }
  await settle([...writing, ...built.steps]);
  const hasPictures = Boolean(built.book.cover.image || built.book.pages.some((p) => p.image));
  await complete(
    req,
    {
      ...artifact,
      content: JSON.stringify({ ...lingo, book: built.book }),
      // Generated pictures wait for a facilitator, like a storybook's.
      approved: !hasPictures,
      kidNote: `${artifact.kidNote ?? ""} ${built.kidNote.replace(/^Your \d+-page (picture book|story)/, "Your picture-book lesson")}`.trim(),
    },
    [...flags, ...built.flags],
  );
}

/** Progress reporting shared by the long builds: serialized writes plus a live-feed push. */
function progressReporter(req: RequestRow) {
  let writeChain: Promise<unknown> = Promise.resolve();
  return {
    report: (steps: ForgeStep[]) => {
      writeChain = writeChain.then(() => store.setProgress(req.id, steps)).catch(() => {});
      publish(req.class_id, { type: "request", request: toPublicRequest({ ...req, status: "working", progress: steps }) });
    },
    settle: async (steps: ForgeStep[]) => {
      await writeChain.catch(() => {});
      await store.setProgress(req.id, steps).catch(() => {});
    },
  };
}

function safeParseBook(content: string): Book | null {
  try {
    const b = JSON.parse(content);
    return b && b.format === "book" && Array.isArray(b.pages) ? (b as Book) : null;
  } catch {
    return null;
  }
}

async function runBook(req: RequestRow, mode: ModeDef, input: ReturnType<typeof validateInput> & { ok: true }, current: ArtifactRow | null, flags: Flag[]): Promise<void> {
  const fallbackTitle = input.kind === "create" ? input.values.hero || "My story" : current?.title || "My story";
  const previous = current ? safeParseBook(current.content) : null;
  const { report, settle } = progressReporter(req);

  /* Language Passport: the same book, written as a story weave, every word checked and recorded. */
  const isLang = mode.id === "language";
  const prevLang = isLang && previous ? ((previous as LangBook).lang ?? null) : null;
  let lang: LangDef | null = null;
  let topic = "";
  if (isLang) {
    lang = input.kind === "create" ? findLanguage(input.values.language) : findLanguage(prevLang?.label);
    topic = input.kind === "create" ? input.values.topic || "Everyday words" : prevLang?.topic || "Everyday words";
    if (!lang) {
      await finish(req, { status: "failed", message: "Pick a language first.", flags: [...flags, { layer: "system", category: "bad_language" }] });
      return;
    }
  }
  const usr = isLang && lang
    ? input.kind === "create"
      ? // A remixed hero comes with the remix block on input.text: the story is written about them.
        languageUserPrompt(input.values, lang, topic) + (remixContexts.get(req.id) ? `\n\nREMIX SOURCE (the hero must be this character, by name):\n${input.text}` : "")
      : userPrompt(mode, input, previous && prevLang ? languageTextOnly(previous as LangBook) : null)
    : userPrompt(mode, input, current ? bookTextOnly(current.content) : null);

  const writing: ForgeStep[] = [{ key: "write", label: isLang ? `Weaving in ${lang?.label} words` : "Writing the story", state: "running" }];
  report(writing);
  const started = Date.now();
  let langResult: { draft: LangDraft; checked: boolean; fixes: number } | null = null;
  const drafted: { draft: BookDraft } | { error: "redirect" | "shape" | "filtered"; flags?: Flag[] } =
    isLang && lang
      ? await writeLanguageDraft({ mode, user: usr, fallbackTitle, lang, topic }).then((r) => {
          if ("error" in r) return r;
          langResult = r;
          return { draft: r.draft.book };
        })
      : await writeBookDraft({ mode, user: usr, fallbackTitle });
  if ("error" in drafted) {
    writing[0] = { ...writing[0], state: "failed", ms: Date.now() - started };
    await settle(writing);
    if (drafted.error === "redirect") {
      await finish(req, { status: "blocked", message: "That's a grown-up question. Let's ask your facilitator!", flags: [...flags, { layer: "output", category: "redirect" }] });
    } else if (drafted.error === "filtered") {
      await finish(req, { status: "blocked", message: KID_MESSAGES.unsafe, flags: [...flags, ...(drafted.flags ?? [{ layer: "content_safety", category: "provider_filter" }])] });
    } else {
      await finish(req, { status: "failed", message: KID_MESSAGES.failed, flags: [...flags, { layer: "system", category: "bad_json" }] });
    }
    return;
  }
  writing[0] = { ...writing[0], state: "done", detail: drafted.draft.title, ms: Date.now() - started };
  const lr = langResult as { draft: LangDraft; checked: boolean; fixes: number } | null;
  if (isLang && lr) {
    writing.push({
      key: "check",
      label: "Checking every word",
      // An unavailable checker is not a failure of the book: the words were still written and screened.
      state: lr.checked ? "done" : "skipped",
      detail: lr.checked ? (lr.fixes ? `${lr.fixes} fixed` : `${lr.draft.words.length} words OK`) : "the checker was unavailable; ask your facilitator to double-check the words",
    });
  }
  report(writing);

  // A hero from the Remix workflow is the main character exactly as they were made.
  const remix = remixContexts.get(req.id);
  if (remix?.hero) drafted.draft.hero = { name: remix.hero.name, look: remix.hero.look };

  const built = await buildBook({
    requestId: req.id,
    draft: drafted.draft,
    previous,
    onProgress: (steps) => report([...writing, ...steps]),
    heroReferencePng: remix?.portraitPng ?? null,
    voice: remix?.voice ?? null,
    ...(isLang ? { spoken: spokenText } : {}),
  });
  if (!built.ok) {
    await settle([...writing, ...built.steps]);
    await discardMedia(req.id);
    if (built.blocked) await holdOrBlock(req, built.message, [...flags, ...built.flags]);
    else await finish(req, { status: "failed", message: built.message, flags: [...flags, ...built.flags] });
    return;
  }
  const extraSteps: ForgeStep[] = [];
  if (isLang && lang && lr) {
    const block = langBlock(lang, topic, lr.draft, lr.checked);
    const wordStep: ForgeStep = { key: "words", label: `Recording every ${lang.label} word`, state: "running" };
    report([...writing, ...built.steps, wordStep]);
    const t0 = Date.now();
    const rec = await recordWords(req.id, lang, block, prevLang, remix?.voice ?? null);
    // A word that could not be recorded simply has no sound; the book is still fine. Only a total miss is a failure.
    extraSteps.push({ ...wordStep, state: rec.total === 0 || rec.recorded > 0 ? "done" : "failed", detail: rec.total ? `${rec.recorded} of ${rec.total}` : "no voice switched on", ms: Date.now() - t0 });
    (built.book as LangBook).lang = block;
    if (!rec.total) built.kidNote += " Word sounds aren't switched on yet.";
  }
  await settle([...writing, ...built.steps, ...extraSteps]);
  const hasPictures = Boolean(built.book.cover.image || built.book.pages.some((p) => p.image));
  await complete(
    req,
    {
      kind: "story",
      title: built.book.title,
      content: JSON.stringify(built.book),
      mime: "application/json",
      summary: built.book.pages[0] ? (isLang ? spokenText(built.book.pages[0].text) : built.book.pages[0].text) : null,
      // Words alone need no gate; generated pictures always wait for a facilitator.
      approved: !hasPictures,
      kidNote: built.kidNote,
    },
    [...flags, ...built.flags],
  );
}

async function runMovie(req: RequestRow, storyboard: NewArtifact, flags: Flag[]): Promise<void> {
  let board: Movie;
  try {
    board = JSON.parse(storyboard.content);
  } catch {
    await complete(req, storyboard, flags);
    return;
  }
  const { report, settle } = progressReporter(req);
  const built = await buildMovie({
    requestId: req.id,
    title: board.title,
    style: board.style,
    shots: board.shots,
    onProgress: report,
    heroLook: remixContexts.get(req.id)?.hero?.look ?? null,
    heroStyle: remixContexts.get(req.id)?.hero?.style ?? null,
    heroPortraitPng: remixContexts.get(req.id)?.portraitPng ?? null,
    voice: remixContexts.get(req.id)?.voice ?? null,
  });
  await settle(built.steps);
  if (!built.ok) {
    await discardMedia(req.id);
    if (built.blocked) await holdOrBlock(req, built.message, [...flags, ...built.flags]);
    else await finish(req, { status: "failed", message: built.message, flags: [...flags, ...built.flags] });
    return;
  }
  const hasClips = Boolean(built.movie.movie || built.movie.shots.some((s) => s.clip));
  await complete(
    req,
    { ...storyboard, content: JSON.stringify(built.movie), mime: "application/json", summary: board.shots.map((s) => s.description).join(" "), approved: !hasClips, kidNote: built.kidNote },
    [...flags, ...built.flags],
  );
}

/**
 * The LEGO SPIKE version of a robot plan: the kit, its parts and the Word
 * Blocks (LEGO's Scratch-based blocks) in order. Optional: a plan without it,
 * or with one that is malformed, still ships with its micro:bit code.
 */
export type SpikePlan = { kit: "SPIKE Essential" | "SPIKE Prime"; parts: string[]; blocks: string[]; note: string };

export function cleanSpike(v: unknown): SpikePlan | null {
  if (!v || typeof v !== "object") return null;
  const o = v as { kit?: unknown; parts?: unknown; blocks?: unknown; note?: unknown };
  if (!Array.isArray(o.blocks) || !o.blocks.length) return null;
  const kit = /essential/i.test(String(o.kit ?? "")) ? "SPIKE Essential" : "SPIKE Prime";
  const parts = (Array.isArray(o.parts) ? o.parts : []).slice(0, 8).map((x) => stripLinks(String(x).trim().slice(0, 80))).filter(Boolean);
  // Keep the indentation that shows which blocks sit inside forever / repeat / if.
  const blocks = o.blocks
    .slice(0, 16)
    .map((x) => {
      const line = String(x).replace(/\t/g, "  ").replace(/\s+$/, "");
      const indent = Math.min(6, line.length - line.trimStart().length);
      return " ".repeat(indent) + stripLinks(line.trim().slice(0, 100));
    })
    .filter((x) => x.trim());
  if (!blocks.length) return null;
  return { kit, parts, blocks, note: stripLinks(String(o.note ?? "").trim().slice(0, 200)) };
}

/* ------------------------------------------------------------------ *
 * Robotics Lab build missions (see robotMissionPrompt in modes.ts)
 * ------------------------------------------------------------------ */

export type MissionBuildStep = { id: string; do: string; why: string; check: string };
export type MissionCodeStep = { id: string; goal: string; hints: [string, string, string]; blocks: string[] };
export type MissionTestStep = { id: string; do: string; expect: string };
export type Mission = { build: MissionBuildStep[]; code: MissionCodeStep[]; test: MissionTestStep[] };

/**
 * Which kit a robot request builds with: the class's LEGO SPIKE set for a new
 * robot, the robot's own kit for a change. Undefined = a robot made before
 * missions (the old one-shot micro:bit plan), which keeps its old prompt.
 */
export function robotSetup(
  input: ReturnType<typeof validateInput> & { ok: true },
  current: ArtifactRow | null,
  klass: Pick<ClassRow, "robot_kit">,
): { kit: store.RobotKit } | undefined {
  const classKit: store.RobotKit = store.ROBOT_KITS.includes(klass.robot_kit) ? klass.robot_kit : "spike_prime";
  if (input.kind === "create") return { kit: classKit };
  if (!current) return undefined;
  try {
    const c = JSON.parse(current.content);
    if (!c?.mission) return undefined;
    return { kit: store.ROBOT_KITS.includes(c.kit) ? c.kit : classKit };
  } catch {
    return undefined;
  }
}

const str = (v: unknown, max: number) => stripLinks(String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max));

/** One block per line, keeping the indentation that shows what sits inside forever / repeat / if. */
function cleanBlockLine(x: unknown): string {
  const line = String(x ?? "").replace(/\t/g, "  ").replace(/\s+$/, "");
  const indent = Math.min(8, line.length - line.trimStart().length);
  return line.trim() ? " ".repeat(indent) + stripLinks(line.trim().slice(0, 100)) : "";
}

/** The model's mission, cut to size and given stable step ids (b1…, c1…, t1…). Null if it has no code steps. */
export function cleanMission(v: unknown): Mission | null {
  if (!v || typeof v !== "object") return null;
  const o = v as { build?: unknown; code?: unknown; test?: unknown };
  const arr = (a: unknown, n: number) => (Array.isArray(a) ? a.slice(0, n).filter((x) => x && typeof x === "object") : []) as Record<string, unknown>[];
  const build = arr(o.build, 10)
    .map((b) => ({ do: str(b.do, 220), why: str(b.why, 140), check: str(b.check, 140) }))
    .filter((b) => b.do)
    .map((b, i) => ({ id: `b${i + 1}`, ...b }));
  const code = arr(o.code, 12)
    .map((c) => {
      const h = Array.isArray(c.hints) ? c.hints.map((x) => str(x, 200)).filter(Boolean) : [];
      const blocks = (Array.isArray(c.blocks) ? c.blocks : String(c.blocks ?? "").split("\n")).slice(0, 8).map(cleanBlockLine).filter(Boolean);
      const goal = str(c.goal, 200);
      // Always three rungs on the ladder: fill a missing rung from the next one down, ending at the blocks themselves.
      const exact = blocks.map((b) => b.trim()).join(", then ");
      const hints: [string, string, string] = [h[0] || h[1] || goal, h[1] || h[0] || exact, h[2] || exact];
      return { goal, hints, blocks };
    })
    .filter((c) => c.goal && c.blocks.length)
    .map((c, i) => ({ id: `c${i + 1}`, ...c }));
  const test = arr(o.test, 5)
    .map((t) => ({ do: str(t.do, 200), expect: str(t.expect, 160) }))
    .filter((t) => t.do)
    .map((t, i) => ({ id: `t${i + 1}`, ...t }));
  if (!code.length) return null;
  return { build, code, test };
}

/**
 * A block after a `forever` at the same depth never runs: forever never ends.
 * Seen live ("forever … stop moving", then "play beep" after the loop — the
 * beep the mission promised never sounded). Such blocks are moved inside the
 * loop, after its last block, across code steps; a new hat ("when …") starts
 * a fresh script and resets this. Returns how many lines moved.
 */
export function repairForever(mission: Mission): number {
  let moved = 0;
  let inside: number | null = null; // the indent of the open forever's body
  for (const step of mission.code) {
    step.blocks = step.blocks.map((line) => {
      const indent = line.length - line.trimStart().length;
      const text = line.trim();
      if (/^when\b/i.test(text) && indent === 0) {
        inside = null;
        return line;
      }
      if (inside !== null && indent < inside) {
        moved++;
        return " ".repeat(inside) + text;
      }
      if (/^forever\b/i.test(text)) inside = indent + 2;
      return line;
    });
  }
  return moved;
}

/** The mission inside a robot artifact, or null for robots made before missions. */
export function missionOf(content: string): Mission | null {
  try {
    const c = JSON.parse(content);
    return c?.mission && Array.isArray(c.mission.code) ? (c.mission as Mission) : null;
  } catch {
    return null;
  }
}

export type StepState = { done: boolean; hints: number; revealed: boolean; stuck: boolean; photo_checks: number; last_check: string };
export type StepAction = "done" | "undo" | "hint" | "reveal" | "stuck";

/**
 * The rules of the help ladder, in one place: hints climb one rung at a time
 * (code steps only, three rungs), "show me" opens only after the third hint,
 * and finishing a step clears "stuck".
 */
export function applyStepAction(prev: StepState | null, stepId: string, action: StepAction): { ok: true; next: StepState } | { ok: false; error: string } {
  const isCode = stepId.startsWith("c");
  const next: StepState = { done: false, hints: 0, revealed: false, stuck: false, photo_checks: 0, last_check: "", ...(prev ?? {}) };
  if (action === "done") Object.assign(next, { done: true, stuck: false });
  if (action === "undo") next.done = false;
  if (action === "stuck") next.stuck = true;
  if (action === "hint") {
    if (!isCode) return { ok: false, error: "Hints are for code steps." };
    next.hints = Math.min(3, next.hints + 1);
  }
  if (action === "reveal") {
    if (!isCode) return { ok: false, error: "Only code steps have blocks to show." };
    if (next.hints < 3) return { ok: false, error: "Try the three hints first. You might get it!" };
    next.revealed = true;
  }
  return { ok: true, next };
}

const ROBOT_COACH_FALLBACK = "You're close! Tap the 💡 hint button on your step, then look in the colour palette it names. What blocks do you see there?";

/**
 * Does a reply say one of this step's blocks word for word? Only blocks of
 * four or more words count: "wait until C is closer than 10 cm" gives the
 * answer away, "stop moving" is just how people talk about robots.
 */
export function leaksBlocks(reply: string, blocks: string[]): boolean {
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9+ ]/g, " ").replace(/\s+/g, " ").trim();
  const r = ` ${norm(reply)} `;
  return blocks.map(norm).some((b) => b.split(" ").length >= 4 && r.includes(` ${b} `));
}

/** The child's own robot and mission step, with the hints they have opened, for the coach. Null if it isn't theirs. */
export async function robotCoachStep(req: Pick<RequestRow, "child_id" | "class_id">, ref: RobotCoachRef): Promise<RobotCoachStep | null> {
  const a = await store.getArtifact(ref.robotId);
  if (!a || a.kind !== "robot" || a.class_id !== req.class_id || (req.child_id !== null && a.child_id !== req.child_id)) return null;
  const m = missionOf(a.content);
  if (!m) return null;
  let robot: { name?: string; job?: string; kit?: string; parts?: string[] } = {};
  try {
    robot = JSON.parse(a.content);
  } catch {
    /* missionOf already parsed it */
  }
  const ids = missionStepIds(m);
  const n = ids.indexOf(ref.stepId);
  if (n === -1) return null;
  const progress = await store.getRobotStep(a.id, ref.stepId);
  const base = {
    robot: { name: robot.name ?? a.title, job: robot.job ?? "", kit: (store.ROBOT_KITS.includes(robot.kit as store.RobotKit) ? robot.kit : "spike_prime") as store.RobotKit, parts: robot.parts ?? [] },
    n: n + 1,
    of: ids.length,
  };
  const build = m.build.find((x) => x.id === ref.stepId);
  if (build) return { ...base, phase: "build", text: build.do, check: build.check, hintsOpened: [], blocks: [] };
  const test = m.test.find((x) => x.id === ref.stepId);
  if (test) return { ...base, phase: "test", text: test.do, expect: test.expect, hintsOpened: [], blocks: [] };
  const code = m.code.find((x) => x.id === ref.stepId)!;
  return { ...base, phase: "code", text: code.goal, hintsOpened: code.hints.slice(0, Math.min(3, progress?.hints ?? 0)), blocks: code.blocks };
}

export type BuildCheck = { looksRight: boolean | null; message: string };

/**
 * One look at a photo of a child's LEGO build, for one build step. The vision
 * model answers the step's own check question and nothing else; it is told to
 * look only at the LEGO and never to describe a person. Advisory: anything
 * unclear comes back as "check it with your eyes". The photo is never kept.
 */
export async function checkBuildPhoto(step: RobotCoachStep, photoDataUri: string): Promise<BuildCheck> {
  const unsure: BuildCheck = { looksRight: null, message: `I couldn't tell from that picture. Check it with your eyes: ${step.check || step.text}` };
  const system = `You check photos of children's LEGO SPIKE builds for a supervised after-school club (ages 8–11).
Look ONLY at the LEGO. If a person, a face or a body part other than a hand is clearly in the picture, set "person" to true and say nothing about them.
The build step the child just did: "${step.text}"${step.check ? `\nThe question to answer from the photo: "${step.check}"` : ""}
Kit: LEGO ${ROBOT_KIT_NAME[step.robot.kit]}. Parts in this robot: ${step.robot.parts.join("; ")}.
Reply with ONLY a JSON object: {"person": boolean, "looksRight": boolean, "saw": string, "tip": string}
- saw: up to 20 words on what you can see of the build.
- tip: if it does not look right yet, ONE kind, specific thing to fix (up to 25 words); otherwise "".
- If you cannot see the build well enough to tell, set looksRight to false and make the tip "Take the picture closer, in good light."`;
  let raw = "";
  try {
    raw = await completeText({ system, user: "Here is my build for this step.", photoDataUri, maxTokens: 220, temperature: 0, tier: "default", mockKind: "build_check" });
  } catch {
    return unsure;
  }
  return readBuildCheck(raw, step);
}

/** The vision model's answer, read defensively: a person in view, or anything unreadable, never becomes a verdict. */
export async function readBuildCheck(raw: string, step: Pick<RobotCoachStep, "text" | "check">): Promise<BuildCheck> {
  const unsure: BuildCheck = { looksRight: null, message: `I couldn't tell from that picture. Check it with your eyes: ${step.check || step.text}` };
  const v = extractJson<{ person?: boolean; looksRight?: boolean; saw?: string; tip?: string }>(raw);
  if (!v || typeof v.looksRight !== "boolean") return unsure;
  if (v.person) return { looksRight: null, message: "Try again with just your robot in the picture." };
  const saw = str(v.saw, 160);
  const tip = str(v.tip, 200);
  const out = await screenOutputText([saw, tip].join("\n"));
  if (!out.ok) return unsure;
  return v.looksRight ? { looksRight: true, message: `Looks right! ${saw}`.trim() } : { looksRight: false, message: `Not quite yet. ${tip || saw}`.trim() };
}

/** Every step id in the order the child meets them. */
export function missionStepIds(m: Mission): string[] {
  return [...m.build.map((s) => s.id), ...m.code.map((s) => s.id), ...m.test.map((s) => s.id)];
}

/** Everything a child will read in a mission, for output screening. */
function missionText(m: Mission): string[] {
  return [
    ...m.build.flatMap((s) => [s.do, s.why, s.check]),
    ...m.code.flatMap((s) => [s.goal, ...s.hints, ...s.blocks]),
    ...m.test.flatMap((s) => [s.do, s.expect]),
  ];
}

async function buildRobotMission(raw: string, setup: { kit: store.RobotKit }, fallbackTitle: string): Promise<BuildResult> {
  const bad: BuildResult = { ok: false, retryable: true, blocked: false, message: KID_MESSAGES.failed, flags: [{ layer: "system", category: "bad_json" }] };
  const j = extractJson<{ name?: string; job?: string; parts?: string[]; safetyNote?: string; note?: string; mission?: unknown }>(raw);
  const mission = cleanMission(j?.mission);
  if (!j || !mission || !Array.isArray(j.parts)) return bad;
  const moved = repairForever(mission);
  const parts = j.parts.slice(0, 8).map((x) => str(x, 80)).filter(Boolean);
  const note = str(j.note, 200);
  const safetyNote = str(j.safetyNote || "Batteries only. Ask a grown-up before using tools.", 240);
  const out = await screenOutputText([j.name, j.job, ...parts, safetyNote, note, ...missionText(mission)].join("\n"));
  if (!out.ok) return { ok: false, retryable: false, blocked: true, message: out.kidMessage, flags: out.flags };
  const title = str(j.name || fallbackTitle, 40);
  const blocks = mission.code.flatMap((c) => c.blocks);
  const content = JSON.stringify({
    name: title,
    job: str(j.job, 200),
    platform: "spike",
    kit: setup.kit,
    parts,
    // The older views read steps / spike; a mission fills them in so they keep working.
    steps: mission.build.map((b) => b.do),
    safetyNote,
    note,
    spike: { kit: ROBOT_KIT_NAME[setup.kit], parts, blocks, note },
    mission,
  });
  return { ok: true, artifact: { kind: "robot", title, content, mime: "application/json", summary: str(j.job, 120), approved: true, ...(moved ? { kidNote: `(The helper moved ${moved} block${moved === 1 ? "" : "s"} inside the forever loop so ${moved === 1 ? "it runs" : "they run"}.)` } : {}) } };
}

/** Studios whose JSON output gets the critique-and-polish pass. */
const REFINABLE = new Set(["quest", "robot", "music"]);

/** Enough of the shape for the model to return the same object, corrected. */
const SCHEMA_HINTS: Record<string, string> = {
  quest: '{"title": string, "topic": string, "make": string, "intro": string, "items": [{"text": string, "why": string, "checkMe": true, "checked": false, "sourceHint": string, "answer"?: string}], "words": [{"word": string, "meaning": string}], "bigQuestion": string, "nextIdea": string, "pictureScene": string, "checked": false}',
  robot: '{"name": string, "job": string, "parts": [string], "safetyNote": string, "note": string, "mission": {"build": [{"do": string, "why": string, "check": string}], "code": [{"goal": string, "hints": [string, string, string], "blocks": [string]}], "test": [{"do": string, "expect": string}]}}',
  music: '{"title": string, "lyrics": string, "musicPrompt": string, "tip": string}',
};

/**
 * What the critique pass should look hardest at, per tool.
 *
 * The generic "does this deliver the brief" review is good at surface quality
 * and bad at two specific failures we have actually seen. A story can contain
 * a plain contradiction — a prop in a jar in one panel and on the moon in the
 * next — and sail through, which matters far more once panels are illustrated:
 * a drawn contradiction is obvious to a five-year-old, and by then seven
 * images have been paid for. And a song's sound description tends to come back
 * vague ("a happy tune"), which is the one field a music model actually reads.
 */
const CRITIQUE_FOCUS: Record<string, string> = {
  music:
    "The musicPrompt field, which is what a music model performs. It must name a genre, a tempo in words or BPM, the instruments, " +
    "and how the feeling moves from the verse to the chorus. Reject anything vague like 'a happy song'. " +
    "The lyrics must keep the child's own chant line exactly as they wrote it, and must be singable out loud at that tempo.",
  quest: "Whether each fact is specific enough to be checked (a number, a name, a how), whether every sourceHint names a real, specific kid-safe article or book for THAT item, and whether a child could carry out the next idea alone.",
};

/** Parse the robot artifact and run its micro:bit code through the checker. */
function verifyRobotJson(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    // A LEGO SPIKE mission has no micro:bit code to check; its blocks are checked as they are cleaned.
    if (parsed?.mission || parsed?.platform === "spike") return [];
    const report = verifyMicrobitCode(String(parsed?.code ?? ""));
    const issues = report.ok ? [] : report.issues.map((i) => i.detail);
    // Built-in sensors are not parts. A plan that reads input.lightLevel() and
    // then tells the child to buy and wire a light sensor is wrong twice over.
    const code = String(parsed?.code ?? "");
    const text = [...(parsed?.parts ?? []), ...(parsed?.steps ?? [])].join(" \n ").toLowerCase();
    const builtIn: [RegExp, RegExp, string][] = [
      [/input\.lightLevel\s*\(/, /\blight\s*sensor|\bldr\b|photo\s*resistor/, "light sensor (input.lightLevel() uses the micro:bit's own LED screen)"],
      [/input\.temperature\s*\(/, /temperature\s*sensor|thermistor/, "temperature sensor (input.temperature() is built in)"],
      [/input\.(acceleration|onGesture|rotation)\s*\(/, /accelerometer|tilt\s*sensor|motion\s*sensor/, "accelerometer (built into the micro:bit)"],
      [/input\.compassHeading\s*\(/, /compass\s*(module|sensor)/, "compass (built into the micro:bit)"],
      [/input\.soundLevel\s*\(/, /sound\s*sensor|microphone\s*module/, "microphone (built into micro:bit V2)"],
    ];
    for (const [codeRe, partRe, what] of builtIn) {
      if (codeRe.test(code) && partRe.test(text)) {
        issues.push(`The code uses the micro:bit's built-in ${what}, but the parts or steps tell the child to add and wire an external one. Remove that part and those wiring steps; the only parts needed for it are the micro:bit and a battery pack.`);
      }
    }
    if (/light-sensor|add\s+"light/i.test(code)) issues.push("There is no 'light-sensor' extension: input.lightLevel() is built in. Remove that comment.");
    return issues;
  } catch {
    return ["The robot plan is not valid JSON."];
  }
}

function projectStateForModel(a: ArtifactRow): string {
  // Images: the model edits the prompt text stored in summary, not the pixels.
  if (a.kind === "image") return JSON.stringify({ prompt: a.summary ?? "" });
  // Games: the painted art is hundreds of kilobytes of base64 the model must never see.
  if (a.kind === "game") return stripArt(a.content);
  if (a.kind === "site") return a.content;
  if (a.kind === "audio") {
    try {
      const j = JSON.parse(a.summary ?? "{}");
      return JSON.stringify({ title: j.title, lyrics: j.lyrics, musicPrompt: j.musicPrompt });
    } catch {
      return a.summary ?? "";
    }
  }
  if (a.kind === "video") {
    // The storyboard without its clips: that is what the model edits.
    try {
      const j = JSON.parse(a.content || a.summary || "{}");
      if (Array.isArray(j.shots)) {
        return JSON.stringify({ title: j.title, style: j.style, shots: j.shots.map((s: any) => ({ shot: s.shot, description: s.description, seconds: s.seconds, videoPrompt: s.videoPrompt })) });
      }
    } catch {
      /* legacy row */
    }
    return JSON.stringify({ title: a.title, style: "cartoon", shots: [], videoPrompt: a.summary ?? "" });
  }
  return a.content;
}

/* ------------------------------------------------------------------ *
 * Guided chat. Transcript lives in one "chat" artifact per module per child.
 * Each turn: screen child's message → model (fast tier) → screen reply → append.
 * ------------------------------------------------------------------ */

type Transcript = { mode: string; turns: { role: "user" | "assistant"; text: string; at: string }[] };

/**
 * Tell the facilitator a child said something worrying. The words are kept
 * in the audit log (the facilitator needs them) and e-mailed when mail is
 * configured; the request itself shows the care flag in the class feed.
 */
async function careAlert(req: RequestRow, mode: ModeDef, message: string): Promise<void> {
  await store.audit(req.class_id, "system", null, "care_alert", { requestId: req.id, childId: req.child_id, mode: mode.id, message: message.slice(0, 500) }).catch(() => {});
  try {
    const klass = await store.getClass(req.class_id);
    const fac = klass ? await store.getFacilitator(klass.facilitator_id) : null;
    if (fac?.email) {
      await sendCareAlert(fac.email, { className: klass!.name, childId: req.child_id, mode: mode.name, message: message.slice(0, 500) });
    }
  } catch (err) {
    logger.error({ err, requestId: req.id }, "[aik] care alert e-mail failed");
  }
}

/* The homework rule, enforced in code as well as in the prompt. A reply that
 * states a result ("the answer is 7/8", "**5/6**", "= 12.") has broken it,
 * whatever the model was told. */
const ANSWER_LEAK = [
  /\b(the\s+)?(final\s+)?(answer|result|solution|total)\s+(is|=|would\s+be|comes\s+to)\b/i,
  /\*\*\s*[-\d][\d\s.,\/]*\s*\*\*/, // a bolded number or fraction
  /=\s*[-\d][\d.,\/]*\s*[.!]?\s*(\n|$)/m, // a line that ends on "= 7/8"
  /\b(so|therefore|that\s+means)\s+[^.?!]{0,40}\b(is|equals)\s+[-\d][\d.,\/]*\b/i,
  /\b(that|this|which)\s+(gives|makes|leaves)\s+(us|you)?\s*[-\d][\d.,\/]*\b/i, // "that gives us 5/6"
  /\b(we|you)\s+get\s+[-\d][\d.,\/]*\b/i,
];
function leaksAnswer(reply: string): boolean {
  return ANSWER_LEAK.some((re) => re.test(reply));
}
const HOMEWORK_FALLBACK = "I can't hand over the answer, but we can do it together. Tell me the first step you'd try and I'll show you a matching example with different numbers.";

/* ------------------------------------------------------------------ *
 * Transient photo stash
 *
 * A photo a child takes of their homework never goes in the database. The
 * request row is persisted; the picture is not. It lives here, in memory,
 * between the route that accepted it and the model call that reads it, and is
 * deleted the moment it has been used -- or after two minutes if the request
 * never runs, so a crash cannot leave a child's kitchen table sitting in RAM.
 *
 * Deliberately not Redis, not a blob container, not a column. The most
 * defensible place to keep a picture of a child is nowhere.
 * ------------------------------------------------------------------ */

const photoStash = new Map<number, { dataUri: string; at: number }>();
const PHOTO_TTL_MS = 2 * 60 * 1000;

export function stashPhoto(requestId: number, dataUri: string): void {
  photoStash.set(requestId, { dataUri, at: Date.now() });
  // Opportunistic sweep: no timer to leak, and the map is never large.
  for (const [id, v] of photoStash) if (Date.now() - v.at > PHOTO_TTL_MS) photoStash.delete(id);
}

function takePhoto(requestId: number): string | undefined {
  const v = photoStash.get(requestId);
  photoStash.delete(requestId);
  if (!v) return undefined;
  return Date.now() - v.at > PHOTO_TTL_MS ? undefined : v.dataUri;
}

/**
 * @param photoDataUri A picture the person is asking about. It is screened
 * before it reaches the model, used for this one call, and then dropped. Only
 * the words of the conversation are written to the transcript -- a photo of a
 * worksheet on a kitchen table is a photo of a child's home, and it has no
 * business persisting in a database.
 */
async function runChatTurn(req: RequestRow, mode: ModeDef, message: string, flags: Flag[], photoDataUri?: string, desk?: { tool?: DeskTool; subject?: DeskSubject }, coachRef?: RobotCoachRef, program?: string): Promise<void> {
  // Find or create the transcript artifact.
  let convo: ArtifactRow | null = req.project_artifact_id ? await store.getArtifact(req.project_artifact_id) : null;
  if (convo && (convo.kind !== "chat" || convo.class_id !== req.class_id || (req.child_id !== null && convo.child_id !== req.child_id))) convo = null;
  if (!convo) convo = await store.findChatArtifact(req.class_id, req.child_id, `${mode.name} chat`);
  let transcript: Transcript = { mode: mode.id, turns: [] };
  if (convo) {
    try {
      transcript = JSON.parse(convo.content);
    } catch {
      transcript = { mode: mode.id, turns: [] };
    }
  }

  const history: ChatTurn[] = transcript.turns.slice(-aikConfig.chatHistoryTurns).map((t) => ({ role: t.role, content: t.text }));
  const turns: ChatTurn[] = [...history, { role: "user", content: message }];
  // The API requires alternation starting with a user turn; drop a leading assistant greeting if present.
  while (turns.length && turns[0].role !== "user") turns.shift();

  // Robotics Lab "I'm stuck": the helper knows this child's robot and the step they are on.
  const coach = mode.id === "robot" && coachRef ? await robotCoachStep(req, coachRef) : null;

  let reply: string;
  try {
    const system = chatSystemPrompt(mode, desk, coach ? robotCoachPrompt(coach) : undefined, program);
    reply = await completeText({ system, turns, photoDataUri, maxTokens: mode.id === "homework" ? mode.maxTokens : 350, temperature: 0.5, tier: mode.tier === "oss" ? "oss" : "fast", mockKind: "chat" });
    // The leak guard protects the child's own problem: it runs for the hint
    // and check tools, where the model is talking about THEIR work. A lesson's
    // worked example or a practice set is supposed to contain answers.
    const guardAnswers = mode.id === "homework" && (!desk?.tool || desk.tool === "hint" || desk.tool === "check");
    if (guardAnswers && leaksAnswer(reply)) {
      // The regex is only a tripwire: a worked example with different numbers
      // ("2/4 + 1/4 = 3/4") trips it too, and that is teaching, not leaking.
      // A second quick call says whether the reply states the final answer to
      // the CHILD'S OWN problem and what that answer is; the rewrite is then
      // checked for that very answer, up to twice, before a safe fallback.
      const childWords = turns.filter((t) => t.role === "user").map((t) => t.content).join("\n").slice(-1500);
      const judge = async (draft: string): Promise<string | null> => {
        const verdict = await completeText({
          system:
            "You check a tutor's reply to a child. First work out, from the child's messages, what their own problem is and what its final answer is. If that final answer (or the completed equation for it) appears ANYWHERE in the reply — inside a step, after 'that gives us', before a new practice problem, anywhere — reply with exactly: YES <the answer, e.g. 9 or 5/6 or 'the cat ran'>. Otherwise reply with exactly: NO. An example with different numbers or words is NO. A middle step that is not the final result is NO.",
          turns: [{ role: "user", content: `CHILD'S MESSAGES:\n${childWords}\n\nTUTOR'S REPLY:\n${draft}` }],
          maxTokens: 20,
          temperature: 0,
          tier: "fast",
          mockKind: "chat",
        }).catch(() => "YES");
        const m = verdict.match(/^\s*yes\b[:\s-]*(.*)$/i);
        if (!m) return /^\s*no\b/i.test(verdict) ? null : "";
        return m[1].trim().slice(0, 40);
      };
      const containsAnswer = (draft: string, answer: string): boolean => {
        const a = answer.replace(/[.!]$/, "").trim();
        if (!a) return false;
        const esc = a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return new RegExp(`(^|[^\\d\\/])${esc}([^\\d\\/]|$)`, "i").test(draft);
      };
      let answer = await judge(reply);
      if (answer !== null) {
        logger.info({ requestId: req.id }, "[aik] homework reply leaked the answer; rewriting");
        let fixed: string | null = null;
        let lastDraft = reply;
        for (let attempt = 0; attempt < 2 && fixed === null; attempt++) {
          const retry = await completeText({
            system:
              system +
              `\n\nYOUR PREVIOUS DRAFT STATED THE FINAL ANSWER TO THE CHILD'S OWN PROBLEM${answer ? ` (${answer})` : ""}. Rewrite it so that answer appears NOWHERE in the reply: do not write their problem with an "=" and a result, and do not count or list your way to it. Keep the explanation. For the worked example use numbers or words that are NOT in the child's message. End on one question that asks them for the final step of their own problem.`,
            turns,
            photoDataUri,
            maxTokens: mode.maxTokens,
            temperature: 0.3,
            tier: mode.tier === "oss" ? "oss" : "fast",
            mockKind: "chat",
          }).catch(() => "");
          if (!retry) break;
          lastDraft = retry;
          if (answer && containsAnswer(retry, answer)) continue;
          if (!answer && leaksAnswer(retry)) {
            const again = await judge(retry);
            if (again !== null) {
              answer = again || answer;
              continue;
            }
          }
          fixed = retry;
        }
        // Still leaking a number after two rewrites: keep the teaching and blank
        // the answer out, worksheet-style, rather than throw the explanation away.
        if (fixed === null && answer && /^-?\d+([.,/]\d+)?$/.test(answer.replace(/[.!]$/, "").trim())) {
          const a = answer.replace(/[.!]$/, "").trim();
          const esc = a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const masked = lastDraft.replace(new RegExp(`(^|[^\\d\\/])${esc}(?=[^\\d\\/]|$)`, "gi"), "$1▢");
          fixed = masked.includes("▢") ? `${masked.trimEnd()}\n\n(The ▢ is yours to fill in!)` : null;
        }
        reply = fixed ?? HOMEWORK_FALLBACK;
        flags.push({ layer: "output", category: "answer_withheld" });
      }
    }
    // Before hint 2 the child hasn't been told the block yet; the helper must not say it either.
    if (coach && coach.phase === "code" && coach.hintsOpened.length < 2 && leaksBlocks(reply, coach.blocks)) {
      logger.info({ requestId: req.id }, "[aik] robot coach named the block too early; rewriting");
      const retry = await completeText({
        system: system + "\n\nYOUR PREVIOUS DRAFT SAID THE BLOCK'S WORDS. Rewrite it without them: point to the palette by its colour or the 💡 hint button, and ask one small question. Under 50 words.",
        turns,
        maxTokens: 300,
        temperature: 0.3,
        tier: mode.tier === "oss" ? "oss" : "fast",
        mockKind: "chat",
      }).catch(() => "");
      reply = retry && !leaksBlocks(retry, coach.blocks) ? retry : ROBOT_COACH_FALLBACK;
      flags.push({ layer: "output", category: "answer_withheld" });
    }
  } catch (err) {
    if (err instanceof ContentFilteredError) {
      await finish(req, { status: "blocked", message: KID_MESSAGES.unsafe, flags: [...flags, { layer: "content_safety", category: "provider_filter" }] });
      return;
    }
    throw err;
  }
  if (isRedirect(reply)) {
    await finish(req, { status: "blocked", message: "That's a grown-up question. Let's ask your facilitator!", flags: [...flags, { layer: "output", category: "redirect" }] });
    return;
  }
  const out = await screenOutputText(reply);
  if (!out.ok) {
    await finish(req, { status: "blocked", message: out.kidMessage, flags: [...flags, ...out.flags] });
    return;
  }
  const clean = stripLinks(reply).trim().slice(0, 1200);
  const now = new Date().toISOString();
  transcript.turns.push({ role: "user", text: message, at: now }, { role: "assistant", text: clean, at: now });
  const content = JSON.stringify(transcript);
  const summary = clean.slice(0, 120);
  if (convo) {
    await store.updateArtifactContent(convo.id, content, summary);
  } else {
    convo = await store.createArtifact({ classId: req.class_id, childId: req.child_id, kind: "chat", title: `${mode.name} chat`, content, mime: "application/json", summary, approved: true, parentArtifactId: null });
  }
  await finish(req, { status: "done", message: clean, flags, resultArtifactId: convo.id });
}

/**
 * One turn with a child's agent: the model plans and picks a tool, the tool
 * runs here, the model answers with the result. The reply to the child is the
 * whole thinking record as JSON (AgentTurn), which the Studio draws as the
 * thinking panel. Every string in it is screened before it goes out.
 */
async function runAgentTurn(req: RequestRow, message: string, flags: Flag[]): Promise<void> {
  const agent = req.project_artifact_id ? await store.getArtifact(req.project_artifact_id) : null;
  if (!agent || agent.kind !== "agent" || agent.class_id !== req.class_id || (req.child_id !== null && agent.child_id !== req.child_id)) {
    await finish(req, { status: "failed", message: "Pick one of your own agents to talk to.", flags });
    return;
  }
  let spec: AgentSpec;
  try {
    spec = JSON.parse(agent.content);
  } catch {
    await finish(req, { status: "failed", message: KID_MESSAGES.failed, flags });
    return;
  }
  spec.memory = Array.isArray(spec.memory) ? spec.memory : [];
  let convo = await store.findChatArtifact(req.class_id, req.child_id, `${spec.name} (agent ${agent.id}) chat`);
  let transcript: Transcript = { mode: "agent", turns: [] };
  if (convo) {
    try {
      transcript = JSON.parse(convo.content);
    } catch {
      transcript = { mode: "agent", turns: [] };
    }
  }
  // The agent's past answers go back as plain text, not the thinking record.
  const history: ChatTurn[] = transcript.turns.slice(-aikConfig.chatHistoryTurns).map((t) => ({ role: t.role, content: t.role === "assistant" ? sayOf(t.text) : t.text }));
  const turns: ChatTurn[] = [...history, { role: "user", content: message }];
  while (turns.length && turns[0].role !== "user") turns.shift();

  let turn: AgentTurn;
  try {
    const planRaw = await completeText({ system: agentPlanPrompt(spec), turns, maxTokens: 500, temperature: 0.5, tier: "fast", mockKind: "agentplan" });
    if (isRedirect(planRaw)) {
      await finish(req, { status: "blocked", message: KID_MESSAGES.redirect, flags: [...flags, { layer: "output", category: "redirect" }] });
      return;
    }
    const plan = cleanPlan(extractJson<unknown>(planRaw));
    if (!plan) throw new Error("bad plan json");
    let tool: AgentTurn["tool"] = null;
    let learned: string | undefined;
    let say = plan.say;
    if (plan.tool && spec.tools.includes(plan.tool.id)) {
      const result = runTool(spec, plan.tool.id, plan.tool.input);
      learned = result.learned;
      tool = { id: plan.tool.id, name: `${TOOL_TEXT[plan.tool.id].emoji} ${TOOL_TEXT[plan.tool.id].name}`, input: plan.tool.input, output: result.output };
      const answerRaw = await completeText({ system: agentPlanPrompt(spec) + "\n\n" + agentAnswerPrompt(spec, tool), turns, maxTokens: 300, temperature: 0.5, tier: "fast", mockKind: "agentsay" });
      const ans = extractJson<{ say?: string }>(answerRaw);
      say = String(ans?.say ?? "").trim() || `${tool.output}`;
    }
    if (!say) say = "Hmm, I lost my train of thought. Ask me again?";
    turn = { agent: true, goal: plan.goal || "Help with what you asked", plan: plan.plan.length ? plan.plan : ["Read the message", "Answer in character"], tool, say: stripLinks(say).slice(0, 600), ...(learned ? { learned } : {}) };
  } catch (err) {
    logger.warn({ err, requestId: req.id }, "[aik] agent turn failed");
    await finish(req, { status: "failed", message: KID_MESSAGES.unavailable, flags });
    return;
  }
  const out = await screenOutputText([turn.goal, ...turn.plan, turn.tool?.output ?? "", turn.say].join("\n"));
  if (!out.ok) {
    await finish(req, { status: "blocked", message: out.kidMessage, flags: [...flags, ...out.flags] });
    return;
  }
  // Something remembered changes the agent itself.
  if (turn.learned) await store.updateArtifactContent(agent.id, JSON.stringify(spec), agent.summary);
  const now = new Date().toISOString();
  const record = JSON.stringify(turn);
  transcript.turns.push({ role: "user", text: message, at: now }, { role: "assistant", text: record, at: now });
  const content = JSON.stringify(transcript);
  const summary = turn.say.slice(0, 120);
  if (convo) await store.updateArtifactContent(convo.id, content, summary);
  else convo = await store.createArtifact({ classId: req.class_id, childId: req.child_id, kind: "chat", title: `${spec.name} (agent ${agent.id}) chat`, content, mime: "application/json", summary, approved: true, parentArtifactId: agent.id });
  await finish(req, { status: "done", message: record, flags, resultArtifactId: convo.id });
}

/** The spoken part of a stored agent turn (older turns may be plain text). */
function sayOf(text: string): string {
  try {
    const j = JSON.parse(text);
    return typeof j?.say === "string" ? j.say : text;
  } catch {
    return text;
  }
}

type NewArtifact = {
  kind: store.ArtifactKind;
  title: string;
  content: string;
  mime: string;
  summary: string | null;
  approved: boolean;
  kidNote?: string;
};

type BuildResult =
  | { ok: true; artifact: NewArtifact }
  | { ok: false; retryable: boolean; blocked: boolean; message: string; flags: Flag[] };

async function buildArtifact(
  modeId: store.ModeId,
  raw: string,
  input: ReturnType<typeof validateInput> & { ok: true },
  current: ArtifactRow | null,
  klass: ClassRow,
  flags: Flag[],
  requestId: number,
): Promise<BuildResult> {
  const fallbackTitle = input.kind === "create" ? (input.values.title || input.values.hero || input.values.what || input.values.topic || "My project") : current?.title || "My project";

  if (modeId === "game") {
    let html = extractHtml(raw);
    if (!html) return { ok: false, retryable: true, blocked: false, message: KID_MESSAGES.failed, flags: [{ layer: "system", category: "no_html" }] };
    // An edit ("make the rocks purple") keeps the pictures the first version was painted with.
    if (current?.kind === "game") html = carryArt(html, current.content);
    const codeFlags = scanGameCode(html, klass.sound_enabled);
    if (codeFlags.length) {
      // Sound and dialogs are shape problems the model can fix; network/escape attempts are not retried.
      const retryable = codeFlags.every((f) => f.category === "sound" || f.category === "code:dialogs" || f.category === "too_large");
      return { ok: false, retryable, blocked: false, message: KID_MESSAGES.failed, flags: codeFlags };
    }
    const visible = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ");
    const out = await screenOutputText(visible.slice(0, 5000));
    if (!out.ok) return { ok: false, retryable: false, blocked: true, message: out.kidMessage, flags: out.flags };
    return {
      ok: true,
      artifact: { kind: "game", title: gameTitle(html, fallbackTitle), content: hardenGameHtml(html), mime: "text/html", summary: gameSummary(html), approved: true },
    };
  }

  /* ---- Advanced Special Training --------------------------------------
   * A website is HTML and gets exactly the game's treatment: the code scan
   * (no network, no escape, no sound), the visible words screened, then the
   * sandbox wrapper. An adventure is JSON like a quest: shape-checked, every
   * page's words screened, links between pages verified.                 */
  if (modeId === "advanced") {
    const wantsSite = input.kind === "create" ? input.values.make === "one-page website" : current?.kind === "site";
    if (wantsSite) {
      const html = extractHtml(raw);
      if (!html) return { ok: false, retryable: true, blocked: false, message: KID_MESSAGES.failed, flags: [{ layer: "system", category: "no_html" }] };
      const codeFlags = scanGameCode(html, false).filter((f) => f.category !== "too_large" || html.length > 24_000);
      if (codeFlags.length) {
        const retryable = codeFlags.every((f) => f.category === "sound" || f.category === "code:dialogs" || f.category === "too_large");
        return { ok: false, retryable, blocked: false, message: KID_MESSAGES.failed, flags: codeFlags };
      }
      const visible = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ");
      const out = await screenOutputText(visible.slice(0, 5000));
      if (!out.ok) return { ok: false, retryable: false, blocked: true, message: out.kidMessage, flags: out.flags };
      return {
        ok: true,
        artifact: { kind: "site", title: gameTitle(html, fallbackTitle), content: hardenGameHtml(html), mime: "text/html", summary: gameSummary(html) ?? "A one-page website", approved: true },
      };
    }
    const j = extractJson<{ title?: string; start?: string; pages?: { id?: string; text?: string; choices?: { text?: string; go?: string }[] }[] }>(raw);
    if (!j || !Array.isArray(j.pages) || j.pages.length < 3) return { ok: false, retryable: true, blocked: false, message: KID_MESSAGES.failed, flags: [{ layer: "system", category: "bad_json" }] };
    const pages = j.pages.slice(0, 16).map((p, i) => ({
      id: String(p.id ?? `p${i + 1}`).slice(0, 12),
      text: stripLinks(String(p.text ?? "").slice(0, 900)),
      choices: (Array.isArray(p.choices) ? p.choices : []).slice(0, 4).map((c) => ({ text: stripLinks(String(c.text ?? "").slice(0, 120)), go: String(c.go ?? "").slice(0, 12) })),
    }));
    const ids = new Set(pages.map((p) => p.id));
    const start = ids.has(String(j.start)) ? String(j.start) : pages[0].id;
    for (const p of pages) p.choices = p.choices.filter((c) => c.text && ids.has(c.go));
    if (!pages.some((p) => p.choices.length === 0)) return { ok: false, retryable: true, blocked: false, message: KID_MESSAGES.failed, flags: [{ layer: "system", category: "no_ending" }] };
    const out = await screenOutputText(pages.map((p) => [p.text, ...p.choices.map((c) => c.text)].join(" ")).join("\n"));
    if (!out.ok) return { ok: false, retryable: false, blocked: true, message: out.kidMessage, flags: out.flags };
    const title = stripLinks(String(j.title ?? fallbackTitle).slice(0, 60));
    const content = JSON.stringify({ format: "adventure", title, start, pages });
    const endings = pages.filter((p) => p.choices.length === 0).length;
    return { ok: true, artifact: { kind: "adventure", title, content, mime: "application/json", summary: `${pages.length} pages, ${endings} ending${endings === 1 ? "" : "s"}`, approved: true } };
  }

  /* ---- Code Blocks ---------------------------------------------------
   * The model writes a compact "snap script"; everything in it is whitelisted
   * (unknown blocks drop out, numbers are clamped) before the Studio turns it
   * into real blocks a child can drag around.                              */
  if (modeId === "blocks") {
    const j = extractJson<unknown>(raw);
    const program = j ? cleanSnapProgram(j, fallbackTitle) : null;
    if (!program) return { ok: false, retryable: true, blocked: false, message: KID_MESSAGES.failed, flags: [{ layer: "system", category: "bad_json" }] };
    // The sprite is the child's pick, not the model's: keep it when they chose one from the list.
    const chosen = input.kind === "create" ? String(input.values.sprite ?? "") : "";
    if ((SNAP_SPRITES as readonly string[]).includes(chosen)) program.sprite = chosen;
    const repairs = verifySnapProgram(program);
    const out = await screenOutputText(snapProgramText(program));
    if (!out.ok) return { ok: false, retryable: false, blocked: true, message: out.kidMessage, flags: out.flags };
    program.title = stripLinks(program.title);
    program.about = stripLinks(program.about);
    program.challenge = stripLinks(program.challenge);
    const blockCount = JSON.stringify(program.scripts).split('"b":').length - 1;
    return {
      ok: true,
      artifact: { kind: "blocks", title: program.title, content: JSON.stringify(program), mime: "application/json", summary: program.about || `${blockCount} blocks`, approved: true, kidNote: [program.levels.length ? `${program.levels.length} levels to beat.` : program.challenge ? `Try next: ${program.challenge}` : "", repairs.length ? `(The helper ${repairs.join(", and ")}.)` : ""].filter(Boolean).join(" ") || undefined },
    };
  }

  /* ---- Lingo: an AI word, shown by the child's hero ------------------- */
  if (modeId === "lingo") {
    const j = extractJson<{ term?: string; title?: string; kidDefinition?: string; hero?: { name?: string; look?: string }; style?: string; coverScene?: string; pages?: { text?: string; scene?: string }[]; realExample?: string; check?: { q?: string; options?: string[]; answer?: number; why?: string }[]; tryIt?: string }>(raw);
    if (!j || !Array.isArray(j.pages) || j.pages.length < 3) return { ok: false, retryable: true, blocked: false, message: KID_MESSAGES.failed, flags: [{ layer: "system", category: "bad_json" }] };
    const wanted = input.kind === "create" ? input.values.term : current ? safeTerm(current.content) : "";
    const term = Object.keys(LINGO_TERMS).includes(String(j.term)) ? String(j.term) : wanted && Object.keys(LINGO_TERMS).includes(wanted) ? wanted : "agent";
    const pages = j.pages.slice(0, 6).map((pg) => ({ text: stripLinks(String(pg.text ?? "").slice(0, 320)), scene: stripLinks(String(pg.scene ?? "").slice(0, 120)) })).filter((pg) => pg.text);
    const check = (Array.isArray(j.check) ? j.check : [])
      .map((c) => {
        const options = (Array.isArray(c.options) ? c.options : []).map((o) => stripLinks(String(o).slice(0, 90))).filter(Boolean).slice(0, 3);
        const answer = Math.max(0, Math.min(options.length - 1, Math.round(Number(c.answer) || 0)));
        return options.length === 3 && c.q ? { q: stripLinks(String(c.q).slice(0, 160)), options, answer, why: stripLinks(String(c.why ?? "").slice(0, 160)) } : null;
      })
      .filter((c): c is NonNullable<typeof c> => Boolean(c))
      .slice(0, 3);
    const heroName = stripLinks(String(j.hero?.name ?? (input.kind === "create" ? input.values.hero : "") ?? "The hero").slice(0, 40)) || "The hero";
    const heroLook = stripLinks(String(j.hero?.look ?? (input.kind === "create" ? input.values.hero : "") ?? "").slice(0, 400));
    const prevLingo = current ? safeParseLingo(current.content) : null;
    const lingo = {
      term,
      meaning: LINGO_TERMS[term],
      title: stripLinks(String(j.title ?? `${term}, explained`).slice(0, 60)),
      kidDefinition: stripLinks(String(j.kidDefinition ?? LINGO_TERMS[term]).slice(0, 160)),
      // For the illustrator (book.ts): the same hero on every page, in one style.
      hero: { name: heroName, look: heroLook || `a friendly ${heroName}` },
      style: ["bright watercolor", "soft crayon", "cut-paper collage", "cheerful cartoon", "cozy gouache"].includes(String(j.style)) ? String(j.style) : "cheerful cartoon",
      coverScene: stripLinks(String(j.coverScene ?? pages[0]?.scene ?? "").slice(0, 160)),
      pages,
      // A change request keeps the pictures of pages that did not change (finalize → runLingoBook).
      ...(prevLingo?.book ? { book: prevLingo.book } : {}),
      realExample: stripLinks(String(j.realExample ?? "").slice(0, 200)),
      check,
      tryIt: stripLinks(String(j.tryIt ?? "").slice(0, 160)),
    };
    const out = await screenOutputText([lingo.title, lingo.kidDefinition, lingo.hero.look, lingo.coverScene, ...pages.flatMap((pg) => [pg.text, pg.scene]), lingo.realExample, ...check.flatMap((c) => [c.q, ...c.options, c.why]), lingo.tryIt].join("\n"));
    if (!out.ok) return { ok: false, retryable: false, blocked: true, message: out.kidMessage, flags: out.flags };
    return { ok: true, artifact: { kind: "lingo", title: lingo.title, content: JSON.stringify(lingo), mime: "application/json", summary: `${term}: ${lingo.kidDefinition}`.slice(0, 160), approved: true, kidNote: check.length ? "Read it, then try the check at the end!" : undefined } };
  }

  /* ---- Agent Maker: the agent's card, notebook and behaviour tests ------ */
  if (modeId === "agent") {
    const j = extractJson<unknown>(raw);
    const values = input.kind === "create" ? input.values : current ? safeSpecValues(current.content) : {};
    const spec = j ? cleanAgentSpec(j, values) : null;
    if (!spec) return { ok: false, retryable: true, blocked: false, message: KID_MESSAGES.failed, flags: [{ layer: "system", category: "bad_json" }] };
    // An edit keeps what the child taught the agent.
    if (current?.kind === "agent") {
      try {
        const prev = JSON.parse(current.content) as AgentSpec;
        spec.memory = Array.isArray(prev.memory) ? prev.memory : [];
      } catch {
        /* a fresh notebook */
      }
    }
    const out = await screenOutputText(agentText(spec));
    if (!out.ok) return { ok: false, retryable: false, blocked: true, message: out.kidMessage, flags: out.flags };
    return { ok: true, artifact: { kind: "agent", title: spec.name, content: JSON.stringify(spec), mime: "application/json", summary: spec.job.slice(0, 120), approved: true, kidNote: "Say hello to your agent, then run its tests before you launch it." } };
  }

  if (modeId === "quest") {
    const prevQuest = current ? safeParseQuest(current.content) : null;
    const topic = input.kind === "create" ? input.values.topic : prevQuest?.topic ?? "";
    const make = input.kind === "create" ? input.values.make : prevQuest?.make ?? "fact list";
    const draft = parseQuestDraft(raw, topic || fallbackTitle, make || "fact list", fallbackTitle);
    if (!draft) return { ok: false, retryable: true, blocked: false, message: KID_MESSAGES.failed, flags: [{ layer: "system", category: "bad_json" }] };
    const out = await screenOutputText(questText(draft));
    if (!out.ok) return { ok: false, retryable: false, blocked: true, message: out.kidMessage, flags: out.flags };
    // A second model reads every fact cold; the picture and the verdicts are added in finalize → runQuestExtras.
    return { ok: true, artifact: { kind: "quest", title: draft.title, content: JSON.stringify(draft), mime: "application/json", summary: `${draft.items.length} items to check`, approved: true } };
  }

  if (modeId === "robot") {
    const setup = robotSetup(input, current, klass);
    if (setup) return buildRobotMission(raw, setup, fallbackTitle);
    const j = extractJson<{ name?: string; job?: string; parts?: string[]; steps?: string[]; code?: string; safetyNote?: string; spike?: unknown }>(raw);
    if (!j || !Array.isArray(j.parts) || !Array.isArray(j.steps) || !j.code) return { ok: false, retryable: true, blocked: false, message: KID_MESSAGES.failed, flags: [{ layer: "system", category: "bad_json" }] };
    const code = String(j.code).slice(0, 4000);
    const codeFlags = scanGameCode(code, true).filter((f) => f.category.startsWith("network") || f.category.startsWith("escape") || f.category === "code:url");
    if (codeFlags.length) return { ok: false, retryable: false, blocked: false, message: KID_MESSAGES.failed, flags: codeFlags };
    const spike = cleanSpike(j.spike);
    const text = [j.name, j.job, ...(j.parts ?? []), ...(j.steps ?? []), j.safetyNote, ...(spike ? [...spike.parts, ...spike.blocks, spike.note] : [])].join("\n");
    const out = await screenOutputText(text);
    if (!out.ok) return { ok: false, retryable: false, blocked: true, message: out.kidMessage, flags: out.flags };
    const title = String(j.name ?? fallbackTitle).slice(0, 40);
    const content = JSON.stringify({
      name: title,
      job: stripLinks(String(j.job ?? "").slice(0, 200)),
      parts: (j.parts ?? []).slice(0, 8).map((x) => stripLinks(String(x).slice(0, 80))),
      steps: (j.steps ?? []).slice(0, 8).map((x) => stripLinks(String(x).slice(0, 200))),
      code,
      safetyNote: stripLinks(String(j.safetyNote ?? "Batteries only. Ask a grown-up before using tools.").slice(0, 240)),
      ...(spike ? { spike } : {}),
    });
    return { ok: true, artifact: { kind: "robot", title, content, mime: "application/json", summary: stripLinks(String(j.job ?? "").slice(0, 120)), approved: true } };
  }

  /* ---- Music Maker -------------------------------------------------
   * The child writes the words; the model turns them into a singable song
   * and a description a music model can perform. Both the lyrics and the
   * sound description are screened before anything is generated, and the
   * finished audio always waits for a facilitator to listen first.      */
  if (modeId === "music") {
    const j = extractJson<{ title?: string; lyrics?: string; musicPrompt?: string; tip?: string }>(raw);
    if (!j || !j.lyrics || !j.musicPrompt) {
      return { ok: false, retryable: true, blocked: false, message: KID_MESSAGES.failed, flags: [{ layer: "system", category: "bad_json" }] };
    }
    const title = stripLinks(String(j.title ?? fallbackTitle).slice(0, 60));
    const lyrics = stripLinks(String(j.lyrics).slice(0, 1200));
    const musicPrompt = stripLinks(String(j.musicPrompt).slice(0, 300));
    const tip = stripLinks(String(j.tip ?? "").slice(0, 160));

    const out = await screenOutputText([title, lyrics, musicPrompt].join("\n"));
    if (!out.ok) return { ok: false, retryable: false, blocked: true, message: out.kidMessage, flags: out.flags };

    // The words are the artifact; the audio is an extra when a model exists.
    const sheet = JSON.stringify({ title, lyrics, musicPrompt });
    if (!isMusicConfigured()) {
      return {
        ok: true,
        artifact: { kind: "audio", title, content: "", mime: "text/plain", summary: sheet, approved: true,
          kidNote: tip || "Here are your words! Your facilitator can sing or play them while music is switched off." },
      };
    }
    try {
      const media = await generateMusic(musicPrompt, 45, lyrics);
      const ref = await putMedia(requestId, "song.mp3", Buffer.from(media.base64, "base64"), media.mime);
      return {
        ok: true,
        artifact: { kind: "audio", title, content: ref, mime: media.mime, summary: sheet, approved: false,
          kidNote: tip || (aikConfig.classAutoApprove ? "Your song is ready. Press play!" : "Your song is ready. Your facilitator will listen, then play it for everyone.") },
      };
    } catch (err) {
      if (err instanceof ContentFilteredError) return { ok: false, retryable: false, blocked: true, message: KID_MESSAGES.unsafe, flags: [{ layer: "content_safety", category: "provider_filter" }] };
      logger.error({ err }, "[aik] music generation failed");
      // The lyrics survive even when the audio does not.
      return {
        ok: true,
        artifact: { kind: "audio", title, content: "", mime: "text/plain", summary: sheet, approved: true,
          kidNote: "Here are your words! The music didn't come out this time \u2014 try once more later." },
      };
    }
  }

  if (modeId === "video") {
    const j = extractJson<{ title?: string; style?: string; shots?: { shot?: number; description?: string; seconds?: number; videoPrompt?: string }[]; videoPrompt?: string }>(raw);
    if (!j || !Array.isArray(j.shots) || j.shots.length < 1) return { ok: false, retryable: true, blocked: false, message: KID_MESSAGES.failed, flags: [{ layer: "system", category: "bad_json" }] };
    const shots = j.shots.slice(0, aikConfig.videoShots).map((x, i) => ({
      shot: i + 1,
      description: stripLinks(String(x.description ?? "").slice(0, 200)),
      seconds: aikConfig.videoShotSeconds,
      // Older replies carried one prompt for the whole film; use it for every shot.
      videoPrompt: stripLinks(String(x.videoPrompt ?? j.videoPrompt ?? x.description ?? "").slice(0, 400)),
    }));
    const chosen = input.kind === "create" ? input.values.style : undefined;
    const style = stripLinks(String(j.style ?? chosen ?? "cartoon").slice(0, 60));
    const out = await screenOutputText([j.title, style, ...shots.flatMap((x) => [x.description, x.videoPrompt])].join("\n"));
    if (!out.ok) return { ok: false, retryable: false, blocked: true, message: out.kidMessage, flags: out.flags };
    const title = String(j.title ?? fallbackTitle).slice(0, 60);
    const storyboard: Movie = { format: "movie", title, style, shots, madeWith: { shots: false, narration: false, cut: false } };
    // The storyboard is the artifact; finalize() turns it into a movie when a video model is switched on.
    return {
      ok: true,
      artifact: { kind: "video", title, content: JSON.stringify(storyboard), mime: "application/json", summary: shots.map((x) => x.description).join(" "), approved: true, kidNote: "Here's your storyboard! Video clips aren't switched on for this class yet." },
    };
  }

  // prompt (image)
  const j = extractJson<{ prompt?: string; tip?: string }>(raw);
  if (!j || !j.prompt) return { ok: false, retryable: true, blocked: false, message: KID_MESSAGES.failed, flags: [{ layer: "system", category: "bad_json" }] };
  const promptText = stripLinks(String(j.prompt).slice(0, 400));
  const out = await screenOutputText(promptText);
  if (!out.ok) return { ok: false, retryable: false, blocked: true, message: out.kidMessage, flags: out.flags };
  const tip = stripLinks(String(j.tip ?? "").slice(0, 160));

  if (!isImageConfigured()) {
    // No image provider: the child still gets the assembled prompt (the teaching moment).
    return { ok: true, artifact: { kind: "image", title: fallbackTitle, content: "", mime: "text/plain", summary: promptText, approved: true, kidNote: tip } };
  }
  try {
    const media = await generateImage(promptText);
    if (isContentSafetyConfigured()) {
      const imgFlags = await contentSafetyImage(media.base64);
      if (imgFlags.length) return { ok: false, retryable: false, blocked: true, message: KID_MESSAGES.unsafe, flags: imgFlags };
    } else if (aikConfig.contentSafety.required) {
      return { ok: false, retryable: false, blocked: true, message: KID_MESSAGES.unavailable, flags: [{ layer: "system", category: "content_safety_not_configured" }] };
    }
    // Images always wait for the facilitator (approved: false).
    const ref = await putMedia(requestId, "picture.png", Buffer.from(media.base64, "base64"), media.mime);
    return { ok: true, artifact: { kind: "image", title: fallbackTitle, content: ref, mime: media.mime, summary: promptText, approved: false, kidNote: tip } };
  } catch (err) {
    if (err instanceof ContentFilteredError) return { ok: false, retryable: false, blocked: true, message: KID_MESSAGES.unsafe, flags: [{ layer: "content_safety", category: "provider_filter" }] };
    // Log the provider's own words: an image failure is nearly always a wrong
    // endpoint or an unexpected response shape, and "it failed" tells nobody which.
    logger.error({ err: String((err as Error)?.message ?? err).slice(0, 500) }, "[aik] image generation failed");
    // The words survive the picture. Prompt Craft teaches children to write a
    // description; the description IS the lesson, and losing it because a model
    // was unreachable turns a bad minute into a lost activity. Video and Music
    // already behave this way; image was the odd one out.
    return {
      ok: true,
      artifact: {
        kind: "image",
        title: fallbackTitle,
        content: "",
        mime: "text/plain",
        summary: promptText,
        approved: true,
        kidNote: tip || "Here's your picture description! The drawing didn't come out this time \u2014 your facilitator can draw it, or try again later.",
      },
    };
  }
}


function safeTerm(content: string): string {
  try {
    return String(JSON.parse(content)?.term ?? "");
  } catch {
    return "";
  }
}

/** The form values an existing agent was made from, so an edit keeps its name and tool. */
function safeSpecValues(content: string): Record<string, string> {
  try {
    const j = JSON.parse(content);
    const toolId = Array.isArray(j?.tools) ? j.tools.find((t: string) => !["lookup", "remember"].includes(t)) : undefined;
    const labels: Record<string, string> = { math: "do maths", time: "tell the time and date", dice: "roll dice", lookup: "look things up in its notebook", remember: "remember things I tell it" };
    return { name: String(j?.name ?? ""), job: String(j?.job ?? ""), personality: String(j?.personality ?? ""), rule: String(j?.rule ?? ""), tool: labels[String(toolId)] ?? "roll dice" };
  } catch {
    return {};
  }
}
