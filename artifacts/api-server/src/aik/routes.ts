/**
 * Kids AI Studio — HTTP API. Mounted at /api/aik when AIK_ENABLED=true.
 *
 * Two audiences, two session shapes, kept strictly apart:
 *   req.session.aikFacilitator  — { id, at }      facilitator dashboard
 *   req.session.aikChild        — { id, classId, at }  child workspace
 *   Both may be present at once: a facilitator trying the Studio as a child
 *   in the same browser stays signed in to the Hub.
 * Both ride on the site's existing express-session (Postgres-backed,
 * httpOnly, secure in production). Expiry is enforced here per audience.
 */
import type { Express, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { randomBytes, createHash } from "node:crypto";
import { aikConfig, isAiConfigured, isContentSafetyConfigured, isImageConfigured, isTtsConfigured, isGoogleConfigured, capabilitySummary } from "./config";
import { sendVerification, sendReset, sendProjectEmail, type ProjectPiece, type ProjectAttachment } from "./mail";
import { speak, generateImage, ContentFilteredError, usableVoice } from "./ai";
import { GUIDE_STEPS, lineText, hearRoom, sayCached, sayable, type GuideLine } from "./guide";
import { AVATARS, PLAYGROUND, MAX_AVATAR_TEXT, MAX_AVATAR_VALUE, avatarPrompt, describePick, newAvatarToken, customRef, parseCustomRef, isEmojiAvatar, type PlaygroundPick } from "./avatars";
import { putAvatarMedia } from "./media";
import * as store from "./store";
import { hashPassword, verifyPassword } from "../auth";
import { logger } from "../lib/logger";
import { publicModes, getMode } from "./modes";
import { runRequest, stashPhoto, subscribe, publish, toPublicRequest, toChildRequest, toPublicClass, REMIX_FROM_KEY, PROJECT_KEY, missionOf, missionStepIds, applyStepAction, robotCoachStep, checkBuildPhoto, type RobotSummary } from "./pipeline";
import { filesOf, representation, kindName, suggestValues, generateIdeas, runHeroJob, validateHero, parseHero, REMIX_TOOLS, HERO_STYLES } from "./remix";
import { listVoices, findVoice } from "./voices";
import { KID_MESSAGES, contentSafetyImage, screenInput } from "./safety";
import { cleanSnapProgram, snapProgramText } from "./snap";
import { snapToSb3 } from "./sb3";
import { rewriteOrder } from "./autofix";
import { getMedia, referencedNames } from "./media";
import { bookNarrationText, type Book } from "./book";
import { LOUNGE_STARTERS, youtubeIdOf, validateLoungeUrl } from "./lounge";
import { renderBookPdf } from "./bookpdf";
import { exportArtifact, exportBundle, safeFileName } from "./export";
import { registerConsoleRoutes } from "./console";
import { registerHubExtrasRoutes } from "./hubextras";

declare module "express-session" {
  interface SessionData {
    aikFacilitator?: { id: number; at: number };
    aikChild?: { id: number; classId: number; at: number };
  }
}


/* ------------------------------------------------------------------ *
 * Tiny in-memory rate limiter (per key, sliding minute)
 * ------------------------------------------------------------------ */
const buckets = new Map<string, number[]>();
function allow(key: string, perMinute: number): boolean {
  const now = Date.now();
  const arr = (buckets.get(key) ?? []).filter((t) => now - t < 60_000);
  if (arr.length >= perMinute) {
    buckets.set(key, arr);
    return false;
  }
  arr.push(now);
  buckets.set(key, arr);
  return true;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of buckets) {
    const kept = arr.filter((t) => now - t < 60_000);
    if (kept.length) buckets.set(k, kept);
    else buckets.delete(k);
  }
}, 60_000).unref();

function ip(req: Request): string {
  return (req.ip || req.socket.remoteAddress || "unknown").toString();
}

/**
 * Is this avatar value one this class may use? An emoji from the list always;
 * a Playground picture only if it was made in this class and is not already
 * some other child's. (A child remaking theirs gets a fresh row each time.)
 */
async function avatarAllowed(value: string, classId: number, childId: number | null): Promise<boolean> {
  if (isEmojiAvatar(value)) return true;
  const ref = parseCustomRef(value);
  if (!ref) return false;
  const row = await store.getAvatar(ref.id);
  return !!row && row.token === ref.token && row.class_id === classId && row.media_ref !== "" && (row.child_id === null || row.child_id === childId);
}

/** Shrink a 1024px model picture to a 256px sticker; the join screen may show thirty of them. */
async function stickerize(png: Buffer): Promise<{ bytes: Buffer; mime: string }> {
  try {
    const sharp = (await import("sharp")).default;
    const bytes = await sharp(png).resize(256, 256, { fit: "cover" }).webp({ quality: 88 }).toBuffer();
    return { bytes, mime: "image/webp" };
  } catch (err) {
    logger.warn({ err: String((err as Error)?.message ?? err).slice(0, 200) }, "[aik] sharp unavailable; keeping the avatar full size");
    return { bytes: png, mime: "image/png" };
  }
}

/**
 * Draw one Playground avatar for a class: screen the words, draw, screen the
 * picture, store, return the reference. Shared by the join screen (class code
 * only) and the signed-in "change my emoji" button.
 */
async function makeAvatar(klass: store.ClassRow, childId: number | null, pick: PlaygroundPick): Promise<{ ok: true; avatar: string; description: string } | { ok: false; status: number; error: string }> {
  if (!aikConfig.customAvatars) return { ok: false, status: 404, error: "The Emoji Playground is closed right now." };
  if (!isImageConfigured()) return { ok: false, status: 503, error: "The picture helper is taking a break. Pick an emoji for now!" };
  const recent = await store.countAvatarsSince(klass.id, 60);
  if (recent >= aikConfig.avatarMakesPerClassHour) return { ok: false, status: 429, error: "Your class has made lots of emoji this hour! Pick one from the list for now." };

  const text = (pick.text ?? "").trim().slice(0, MAX_AVATAR_TEXT);
  if (text) {
    const screened = await screenInput(text);
    if (!screened.ok) {
      await store.audit(klass.id, childId ? "child" : "system", childId, "avatar_blocked", { flags: screened.flags });
      return { ok: false, status: 422, error: screened.kidMessage };
    }
  }
  const prompt = avatarPrompt({ ...pick, text });
  const description = describePick({ ...pick, text });
  let picture: { base64: string };
  try {
    picture = await generateImage(prompt, { size: "1024x1024" });
  } catch (err) {
    if (err instanceof ContentFilteredError) {
      await store.audit(klass.id, childId ? "child" : "system", childId, "avatar_blocked", { reason: "provider_filter" });
      return { ok: false, status: 422, error: KID_MESSAGES.unsafe };
    }
    logger.error({ err: String((err as Error)?.message ?? err).slice(0, 300) }, "[aik] avatar generation failed");
    return { ok: false, status: 502, error: "That one didn't come out. Try again, or pick an emoji from the list." };
  }
  if (isContentSafetyConfigured()) {
    const flags = await contentSafetyImage(picture.base64).catch(() => [{ layer: "system" as const, category: "content_safety_unavailable" }]);
    if (flags.length) {
      await store.audit(klass.id, childId ? "child" : "system", childId, "avatar_blocked", { flags });
      return { ok: false, status: 422, error: KID_MESSAGES.unsafe };
    }
  } else if (aikConfig.contentSafety.required) {
    return { ok: false, status: 503, error: KID_MESSAGES.unavailable };
  }
  const row = await store.createAvatar(klass.id, newAvatarToken(), description, childId);
  const sticker = await stickerize(Buffer.from(picture.base64, "base64"));
  const ref = await putAvatarMedia(row.id, sticker.bytes, sticker.mime);
  await store.setAvatarMedia(row.id, ref);
  await store.audit(klass.id, childId ? "child" : "system", childId, "avatar_made", { avatarId: row.id, description });
  return { ok: true, avatar: customRef(row.id, row.token), description };
}

const pickSchema = z.object({
  who: z.string().max(24).optional(),
  look: z.string().max(24).optional(),
  extra: z.string().max(24).optional(),
  mood: z.string().max(24).optional(),
  text: z.string().max(MAX_AVATAR_TEXT).optional(),
});

/* ------------------------------------------------------------------ *
 * Auth middleware
 * ------------------------------------------------------------------ */

type FReq = Request & { facilitator: store.Facilitator };
type CReq = Request & { child: store.ChildRow; klass: store.ClassRow };

async function requireFacilitator(req: Request, res: Response, next: NextFunction) {
  const s = req.session.aikFacilitator;
  if (!s || Date.now() - s.at > aikConfig.facilitatorSessionMinutes * 60_000) {
    delete req.session.aikFacilitator;
    return void res.status(401).json({ error: "Please sign in." });
  }
  const f = await store.getFacilitator(s.id);
  if (!f) return void res.status(401).json({ error: "Please sign in." });
  s.at = Date.now();
  (req as FReq).facilitator = f;
  next();
}

/**
 * Anything that touches a class, a child or consent. Signing up does not get
 * you here — an admin has to grant the facilitator role first.
 */
async function requireRunClasses(req: Request, res: Response, next: NextFunction) {
  await requireFacilitator(req, res, () => {
    const f = (req as FReq).facilitator;
    if (!store.canRunClasses(f)) {
      return void res.status(403).json({
        error: "Your account can use the Hub tools, but running a class needs facilitator access. Ask a Humanity + AI admin to grant it.",
      });
    }
    next();
  });
}

async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  await requireFacilitator(req, res, () => {
    if (!store.isAdminRole((req as FReq).facilitator)) return void res.status(403).json({ error: "Admins only." });
    next();
  });
}

async function requireChild(req: Request, res: Response, next: NextFunction) {
  const s = req.session.aikChild;
  if (!s || Date.now() - s.at > aikConfig.childSessionMinutes * 60_000) {
    delete req.session.aikChild;
    return void res.status(401).json({ error: "Time to sign in again!" });
  }
  const child = await store.getChild(s.id);
  const klass = child ? await store.getClass(child.class_id) : null;
  if (!child || !klass || child.class_id !== s.classId) {
    delete req.session.aikChild;
    return void res.status(401).json({ error: "Time to sign in again!" });
  }
  (req as CReq).child = child;
  (req as CReq).klass = klass;
  next();
}

/** A facilitator may act on a class only if they own it or co-facilitate it (admins: any class). */
async function ownedClass(req: Request, res: Response): Promise<store.ClassRow | null> {
  const id = Number(req.params.id);
  const klass = Number.isInteger(id) ? await store.getClass(id) : null;
  const f = (req as FReq).facilitator;
  if (!klass || !(await store.canManageClass(f, klass))) {
    res.status(404).json({ error: "Class not found." });
    return null;
  }
  return klass;
}

const wrap = (fn: (req: Request, res: Response) => Promise<any>) => (req: Request, res: Response) =>
  fn(req, res).catch((err) => {
    logger.error({ err, url: req.originalUrl }, "[aik] route error");
    if (!res.headersSent) res.status(500).json({ error: "Something went wrong." });
  });

/* ------------------------------------------------------------------ *
 * Bootstrap
 * ------------------------------------------------------------------ */

/**
 * AIK_BOOTSTRAP_FACILITATOR = "email:password".
 *
 * Creates that facilitator when they do not exist, and **resets their
 * password when they do**. The reset matters because the password is set
 * through a shell, where a stray `$`, `!` or quote silently changes it — and
 * without a reset the account is then unreachable forever.
 *
 * This makes the variable a standing password reset for as long as it is set,
 * which is why it is logged loudly and must be removed after first sign-in.
 */
async function bootstrap(): Promise<void> {
  await store.ensureTables();
  const raw = aikConfig.bootstrapFacilitator;
  const idx = raw.indexOf(":");
  const email = idx === -1 ? "" : raw.slice(0, idx).trim();
  const password = idx === -1 ? "" : raw.slice(idx + 1);
  if (email && password) {
    const existing = await store.getFacilitatorByEmail(email);
    if (existing) {
      await store.updateFacilitatorPassword(existing.id, await hashPassword(password));
      logger.warn({ email }, "[aik] bootstrap facilitator password RESET — remove AIK_BOOTSTRAP_FACILITATOR now");
    } else {
      await store.createFacilitator(email, await hashPassword(password), "Facilitator", true);
      logger.info({ email }, "[aik] bootstrap facilitator created");
    }
  }
  logger.info(capabilitySummary(), "[aik] Kids AI Studio API mounted at /api/aik");
}

/* ------------------------------------------------------------------ *
 * Routes
 * ------------------------------------------------------------------ */

export function registerAikRoutes(app: Express): void {
  if (!aikConfig.enabled) {
    logger.info("[aik] AIK_ENABLED is not true — Kids AI Studio API not mounted");
    return;
  }
  bootstrap().catch((err) => logger.error({ err }, "[aik] bootstrap failed"));

  const base = "/api/aik";
  registerConsoleRoutes(app, base, { requireFacilitator, requireAdmin, requireChild });
  registerHubExtrasRoutes(app, base, { requireFacilitator });

  // Public: feature status + mode definitions for the forms.
  app.get(`${base}/config`, (_req, res) => {
    res.json({
      enabled: true,
      aiReady: isAiConfigured(),
      imagesReady: isImageConfigured(),
      ttsReady: isTtsConfigured(),
      capabilities: capabilitySummary(),
      screeningReady: isContentSafetyConfigured() || !aikConfig.contentSafety.required,
      modes: publicModes(),
      avatars: AVATARS,
      customAvatars: aikConfig.customAvatars && isImageConfigured(),
      playground: PLAYGROUND,
      googleReady: isGoogleConfigured(),
      signupsOpen: aikConfig.signupsOpen,
      maxFieldChars: aikConfig.maxFieldChars,
      maxChatChars: aikConfig.maxChatChars,
    });
  });


  /* ================================================================== *
   * Accounts — sign up, confirm, reset, Google
   *
   * Signing up gets you a MEMBER account: your own Hub workspace and
   * projects, and nothing else. No class, no child, no other person's work
   * is reachable. Children's records are behind the facilitator role, which
   * only an admin grants. That split is the whole safety story here.
   *
   * Two habits worth keeping: no endpoint reveals whether an address has an
   * account, and tokens are stored only as SHA-256 hashes.
   * ================================================================== */

  function tokenPair(): { token: string; hash: string } {
    const token = randomBytes(32).toString("base64url");
    return { token, hash: createHash("sha256").update(token).digest("hex") };
  }

  const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

  app.post(
    `${base}/auth/signup`,
    wrap(async (req, res) => {
      if (!aikConfig.signupsOpen) return void res.status(403).json({ error: "New accounts are closed right now." });
      if (!allow(`signup:${ip(req)}`, aikConfig.signupsPerHourPerIp)) return void res.status(429).json({ error: "Too many sign-ups from here. Try again later." });
      const body = z
        .object({
          email: z.string().email().max(200),
          password: z.string().min(10).max(200),
          displayName: z.string().trim().min(2).max(80),
        })
        .safeParse(req.body);
      if (!body.success) {
        return void res.status(400).json({ error: "Name, a valid email and a password of at least 10 characters, please." });
      }
      const email = body.data.email.toLowerCase().trim();
      const existing = await store.getFacilitatorByEmail(email);

      if (existing) {
        // Never confirm that an address is taken. If it is genuinely theirs
        // and unconfirmed, quietly re-send the confirmation.
        if (!existing.email_verified) {
          const { token, hash } = tokenPair();
          await store.createToken(existing.id, "verify", hash, aikConfig.verifyTokenMinutes);
          await sendVerification(existing.email, existing.display_name, token);
        }
        return void res.json({ ok: true, check: "email" });
      }

      const account = await store.createFacilitator(email, await hashPassword(body.data.password), body.data.displayName, false, {
        role: "member",
        emailVerified: false,
      });
      const { token, hash } = tokenPair();
      await store.createToken(account.id, "verify", hash, aikConfig.verifyTokenMinutes);
      await sendVerification(account.email, account.display_name, token);
      await store.audit(null, "system", account.id, "account_signup", { email });
      res.json({ ok: true, check: "email" });
    }),
  );

  app.post(
    `${base}/auth/verify`,
    wrap(async (req, res) => {
      const token = String(req.body?.token ?? "");
      if (!token) return void res.status(400).json({ error: "Missing token." });
      const account = await store.consumeToken("verify", hashToken(token));
      if (!account) return void res.status(400).json({ error: "That link has expired or was already used. Ask for a new one." });
      await store.markEmailVerified(account.id);
      req.session.aikFacilitator = { id: account.id, at: Date.now() };
      await store.audit(null, "facilitator", account.id, "email_verified");
      res.json({ facilitator: publicFacilitator({ ...account, email_verified: true }) });
    }),
  );

  app.post(
    `${base}/auth/forgot`,
    wrap(async (req, res) => {
      if (!allow(`forgot:${ip(req)}`, 5)) return void res.status(429).json({ error: "Too many requests. Wait a minute." });
      const body = z.object({ email: z.string().email().max(200) }).safeParse(req.body);
      // Same answer whether or not the account exists.
      if (body.success) {
        const account = await store.getFacilitatorByEmail(body.data.email);
        if (account) {
          const { token, hash } = tokenPair();
          await store.createToken(account.id, "reset", hash, aikConfig.resetTokenMinutes);
          await sendReset(account.email, account.display_name, token);
          await store.audit(null, "system", account.id, "password_reset_requested", { ip: ip(req) });
        }
      }
      res.json({ ok: true });
    }),
  );

  app.post(
    `${base}/auth/reset`,
    wrap(async (req, res) => {
      const body = z.object({ token: z.string().min(1), password: z.string().min(10).max(200) }).safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "Pick a password of at least 10 characters." });
      const account = await store.consumeToken("reset", hashToken(body.data.token));
      if (!account) return void res.status(400).json({ error: "That link has expired or was already used. Ask for a new one." });
      await store.updateFacilitatorPassword(account.id, await hashPassword(body.data.password));
      // A successful reset proves control of the inbox.
      if (!account.email_verified) await store.markEmailVerified(account.id);
      req.session.aikFacilitator = { id: account.id, at: Date.now() };
      await store.audit(null, "facilitator", account.id, "password_reset_completed");
      res.json({ facilitator: publicFacilitator({ ...account, email_verified: true }) });
    }),
  );

  /* ---------------- Sign in with Google ---------------- */

  app.get(
    `${base}/auth/google/start`,
    wrap(async (req, res) => {
      if (!isGoogleConfigured()) return void res.status(503).send("Google sign-in isn't configured.");
      const state = randomBytes(16).toString("base64url");
      (req.session as any).aikOauthState = state;
      const params = new URLSearchParams({
        client_id: aikConfig.google.clientId,
        redirect_uri: `${aikConfig.publicUrl}/api/aik/auth/google/callback`,
        response_type: "code",
        scope: "openid email profile",
        state,
        prompt: "select_account",
      });
      res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
    }),
  );

  app.get(
    `${base}/auth/google/callback`,
    wrap(async (req, res) => {
      const fail = (why: string) => res.redirect(`/aiforkids/hub?error=${encodeURIComponent(why)}`);
      if (!isGoogleConfigured()) return void fail("Google sign-in isn't configured.");
      const expected = (req.session as any).aikOauthState;
      delete (req.session as any).aikOauthState;
      if (!expected || req.query.state !== expected) return void fail("That sign-in attempt expired. Try again.");
      const code = String(req.query.code ?? "");
      if (!code) return void fail("Google didn't return a sign-in code.");

      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: aikConfig.google.clientId,
          client_secret: aikConfig.google.clientSecret,
          redirect_uri: `${aikConfig.publicUrl}/api/aik/auth/google/callback`,
          grant_type: "authorization_code",
        }),
      });
      if (!tokenRes.ok) {
        logger.error({ status: tokenRes.status }, "[aik] google token exchange failed");
        return void fail("Google sign-in failed. Try again.");
      }
      const tokens: any = await tokenRes.json();
      // The id_token came straight from Google over TLS in exchange for our
      // client secret, so the payload is trustworthy without re-verifying
      // the signature.
      const payloadPart = String(tokens.id_token ?? "").split(".")[1];
      if (!payloadPart) return void fail("Google sign-in failed. Try again.");
      let claims: any;
      try {
        claims = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
      } catch {
        return void fail("Google sign-in failed. Try again.");
      }
      const sub = String(claims.sub ?? "");
      const email = String(claims.email ?? "").toLowerCase().trim();
      const emailVerified = claims.email_verified === true || claims.email_verified === "true";
      const name = String(claims.name ?? "").trim() || email.split("@")[0];
      if (!sub || !email) return void fail("Google didn't share an email address.");
      if (!emailVerified) return void fail("That Google account has an unconfirmed email address.");

      let account = await store.getFacilitatorByGoogleSub(sub);
      if (!account) {
        const byEmail = await store.getFacilitatorByEmail(email);
        if (byEmail) {
          // Same person arriving by a different door: link, don't duplicate.
          await store.linkGoogleSub(byEmail.id, sub);
          account = { ...byEmail, google_sub: sub, email_verified: true };
        } else {
          if (!aikConfig.signupsOpen) return void fail("New accounts are closed right now.");
          account = await store.createFacilitator(email, "", name, false, { role: "member", emailVerified: true, googleSub: sub });
          await store.audit(null, "system", account.id, "account_signup", { email, via: "google" });
        }
      }
      req.session.aikFacilitator = { id: account.id, at: Date.now() };
      await store.audit(null, "facilitator", account.id, "login", { via: "google" });
      res.redirect("/aiforkids/hub");
    }),
  );

  /* ---------------- Admin: who is in, and what they may do ---------------- */

  app.get(
    `${base}/admin/accounts`,
    requireAdmin,
    wrap(async (_req, res) => {
      const accounts = await store.listAccounts();
      res.json({ accounts: accounts.map(publicFacilitator) });
    }),
  );

  app.patch(
    `${base}/admin/accounts/:id`,
    requireAdmin,
    wrap(async (req, res) => {
      const me = (req as FReq).facilitator;
      const id = Number(req.params.id);
      const body = z.object({ role: z.enum(["member", "facilitator", "admin"]) }).safeParse(req.body);
      if (!body.success || !Number.isInteger(id)) return void res.status(400).json({ error: "Pick a role." });
      if (id === me.id && body.data.role !== "admin") {
        return void res.status(400).json({ error: "Don't remove your own admin access — you'd lock yourself out." });
      }
      const updated = await store.setRole(id, body.data.role);
      if (!updated) return void res.status(404).json({ error: "No such account." });
      await store.audit(null, "facilitator", me.id, "role_changed", { target: id, role: body.data.role });
      res.json({ account: publicFacilitator(updated) });
    }),
  );

  /* ---------------- Facilitator: auth ---------------- */

  app.post(
    `${base}/facilitator/login`,
    wrap(async (req, res) => {
      if (!allow(`flogin:${ip(req)}`, aikConfig.loginAttemptsPerMinute)) return void res.status(429).json({ error: "Too many attempts. Wait a minute." });
      const body = z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200) }).safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "Email and password are required." });
      const f = await store.getFacilitatorByEmail(body.data.email);
      if (!f || !f.password_hash || !(await verifyPassword(body.data.password, f.password_hash))) {
        await store.audit(null, "system", null, "facilitator_login_failed", { email: body.data.email.toLowerCase(), ip: ip(req) });
        return void res.status(401).json({ error: "That email or password isn't right." });
      }
      if (!f.email_verified) {
        return void res.status(403).json({ error: "Check your email and click the link to confirm your address first.", needsVerification: true });
      }
      req.session.aikFacilitator = { id: f.id, at: Date.now() };
      await store.audit(null, "facilitator", f.id, "login");
      res.json({ facilitator: publicFacilitator(f) });
    }),
  );

  app.post(`${base}/facilitator/logout`, (req, res) => {
    delete req.session.aikFacilitator;
    res.json({ ok: true });
  });

  app.get(`${base}/facilitator/me`, requireFacilitator, (req, res) => {
    res.json({ facilitator: publicFacilitator((req as FReq).facilitator) });
  });

  app.post(
    `${base}/facilitator/password`,
    requireFacilitator,
    wrap(async (req, res) => {
      const f = (req as FReq).facilitator;
      const body = z.object({ current: z.string().min(1), next: z.string().min(12).max(200) }).safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "New password must be at least 12 characters." });
      if (!(await verifyPassword(body.data.current, f.password_hash))) return void res.status(401).json({ error: "Current password isn't right." });
      await store.updateFacilitatorPassword(f.id, await hashPassword(body.data.next));
      await store.audit(null, "facilitator", f.id, "password_changed");
      res.json({ ok: true });
    }),
  );

  // Admin: add another facilitator.
  app.post(
    `${base}/facilitator/facilitators`,
    requireAdmin,
    wrap(async (req, res) => {
      const f = (req as FReq).facilitator;
      if (!f.is_admin) return void res.status(403).json({ error: "Admins only." });
      const body = z.object({ email: z.string().email().max(200), password: z.string().min(12).max(200), displayName: z.string().min(1).max(80), isAdmin: z.boolean().optional() }).safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "Email, display name and a 12+ character password are required." });
      if (await store.getFacilitatorByEmail(body.data.email)) return void res.status(409).json({ error: "That email already has an account." });
      // An admin vouches for this person and hands them the temporary
      // password, so the account can run classes and sign in straight away.
      // (Without this it was a member stuck at "check your email": no
      // confirmation email is sent for accounts made here.)
      const isAdmin = Boolean(body.data.isAdmin);
      const created = await store.createFacilitator(body.data.email, await hashPassword(body.data.password), body.data.displayName, isAdmin, {
        role: isAdmin ? "admin" : "facilitator",
        emailVerified: true,
      });
      await store.audit(null, "facilitator", f.id, "facilitator_created", { id: created.id, email: created.email });
      res.json({ facilitator: publicFacilitator(created) });
    }),
  );

  /* ---------------- Facilitator: classes ---------------- */

  app.get(
    `${base}/facilitator/classes`,
    requireRunClasses,
    wrap(async (req, res) => {
      const f = (req as FReq).facilitator;
      const classes = await store.listClasses(f.id, f.is_admin);
      res.json({ classes: classes.map(toPublicClass) });
    }),
  );

  app.post(
    `${base}/facilitator/classes`,
    requireRunClasses,
    wrap(async (req, res) => {
      const f = (req as FReq).facilitator;
      const body = z.object({ name: z.string().min(1).max(80) }).safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "Give the class a name." });
      const klass = await store.createClass(f.id, body.data.name.trim(), aikConfig.defaultTicketLimit);
      await store.audit(klass.id, "facilitator", f.id, "class_created", { name: klass.name });
      res.json({ class: toPublicClass(klass) });
    }),
  );

  app.get(
    `${base}/facilitator/classes/:id`,
    requireRunClasses,
    wrap(async (req, res) => {
      const klass = await ownedClass(req, res);
      if (!klass) return;
      const [children, requests, approvals] = await Promise.all([
        store.listChildren(klass.id),
        store.listRecentRequestsForClass(klass.id),
        store.listPendingApprovals(klass.id),
      ]);
      const ticketCounts: Record<number, number> = {};
      const chatCounts: Record<number, number> = {};
      for (const c of children) {
        ticketCounts[c.id] = await store.countTicketsThisSession(c.id, klass.id);
        chatCounts[c.id] = await store.countChatTurnsThisSession(c.id, klass.id);
      }
      res.json({
        class: toPublicClass(klass),
        children: children.map((c) => publicChild(c, ticketCounts[c.id] ?? 0, chatCounts[c.id] ?? 0)),
        requests: requests.map(toPublicRequest),
        approvals,
        // Roadmap 6.3: which doors children took after a held or blocked order, so the themes can be tuned.
        doors: await store.countDoors(klass.id, klass.session_started_at),
        facilitators: (await store.listClassFacilitators(klass)).map(publicClassFacilitator),
        robots: await classRobotSummaries(klass.id),
      });
    }),
  );

  /* Co-facilitators: several adults can run the same class. Anyone who runs
   * the class can add another; the owner and admins can take one off, and a
   * co-facilitator can take themselves off. The added person needs an account
   * with facilitator access already (an admin grants it under People). */
  app.post(
    `${base}/facilitator/classes/:id/facilitators`,
    requireRunClasses,
    wrap(async (req, res) => {
      const klass = await ownedClass(req, res);
      if (!klass) return;
      const f = (req as FReq).facilitator;
      const body = z.object({ email: z.string().email().max(200) }).safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "Type the email they sign in with." });
      const other = await store.getFacilitatorByEmail(body.data.email);
      if (!other) return void res.status(404).json({ error: "No Hub account uses that email yet. Ask them to create one, then add them again." });
      if (!store.canRunClasses(other)) {
        return void res.status(400).json({ error: "That account can't run classes yet. An admin can give it facilitator access under 🔑 People." });
      }
      if (other.id !== klass.facilitator_id) await store.addClassFacilitator(klass.id, other.id, f.id);
      await store.audit(klass.id, "facilitator", f.id, "class_facilitator_added", { id: other.id, email: other.email });
      res.json({ facilitators: (await store.listClassFacilitators(klass)).map(publicClassFacilitator) });
    }),
  );

  app.delete(
    `${base}/facilitator/classes/:id/facilitators/:fid`,
    requireRunClasses,
    wrap(async (req, res) => {
      const klass = await ownedClass(req, res);
      if (!klass) return;
      const f = (req as FReq).facilitator;
      const fid = Number(req.params.fid);
      if (!Number.isInteger(fid)) return void res.status(400).json({ error: "Pick a facilitator." });
      if (fid === klass.facilitator_id) return void res.status(400).json({ error: "The person who created the class stays on it." });
      if (fid !== f.id && klass.facilitator_id !== f.id && !store.isAdminRole(f)) {
        return void res.status(403).json({ error: "Only the class owner or an admin can take someone else off." });
      }
      await store.removeClassFacilitator(klass.id, fid);
      await store.audit(klass.id, "facilitator", f.id, "class_facilitator_removed", { id: fid });
      res.json({ facilitators: (await store.listClassFacilitators(klass)).map(publicClassFacilitator) });
    }),
  );

  app.patch(
    `${base}/facilitator/classes/:id`,
    requireRunClasses,
    wrap(async (req, res) => {
      const klass = await ownedClass(req, res);
      if (!klass) return;
      const body = z
        .object({
          name: z.string().min(1).max(80).optional(),
          modes: z.array(z.enum(["game", "blocks", "story", "prompt", "music", "quest", "video", "robot", "homework", "language", "lingo", "agent", "advanced"])).optional(),
          ticketLimit: z.number().int().min(0).max(40).optional(),
          chatTurnLimit: z.number().int().min(0).max(60).optional(),
          paused: z.boolean().optional(),
          locked: z.boolean().optional(),
          soundEnabled: z.boolean().optional(),
          advancedEnabled: z.boolean().optional(),
          hubAllClasses: z.boolean().optional(),
          micEnabled: z.boolean().optional(),
          robotKit: z.enum(["spike_prime", "spike_essential"]).optional(),
        })
        .safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "Invalid settings." });
      const patch: any = {};
      if (body.data.name !== undefined) patch.name = body.data.name.trim();
      if (body.data.modes !== undefined) patch.modes = body.data.modes.join(",");
      if (body.data.ticketLimit !== undefined) patch.ticket_limit = body.data.ticketLimit;
      if (body.data.chatTurnLimit !== undefined) patch.chat_turn_limit = body.data.chatTurnLimit;
      if (body.data.paused !== undefined) patch.paused = body.data.paused;
      if (body.data.locked !== undefined) patch.locked = body.data.locked;
      if (body.data.soundEnabled !== undefined) patch.sound_enabled = body.data.soundEnabled;
      if (body.data.advancedEnabled !== undefined) patch.advanced_enabled = body.data.advancedEnabled;
      if (body.data.hubAllClasses !== undefined) patch.hub_all_classes = body.data.hubAllClasses;
      if (body.data.micEnabled !== undefined) patch.mic_enabled = body.data.micEnabled;
      if (body.data.robotKit !== undefined) patch.robot_kit = body.data.robotKit;
      const updated = await store.updateClass(klass.id, patch);
      if (!updated) return void res.status(404).json({ error: "Class not found." });
      await store.audit(klass.id, "facilitator", (req as FReq).facilitator.id, "class_updated", body.data);
      publish(klass.id, { type: "class", klass: toPublicClass(updated) });
      res.json({ class: toPublicClass(updated) });
    }),
  );

  app.post(
    `${base}/facilitator/classes/:id/new-session`,
    requireRunClasses,
    wrap(async (req, res) => {
      const klass = await ownedClass(req, res);
      if (!klass) return;
      const updated = await store.startNewSession(klass.id);
      await store.audit(klass.id, "facilitator", (req as FReq).facilitator.id, "session_started");
      if (updated) publish(klass.id, { type: "class", klass: toPublicClass(updated) });
      res.json({ class: updated ? toPublicClass(updated) : null });
    }),
  );

  app.post(
    `${base}/facilitator/classes/:id/rotate-code`,
    requireRunClasses,
    wrap(async (req, res) => {
      const klass = await ownedClass(req, res);
      if (!klass) return;
      const updated = await store.rotateClassCode(klass.id);
      await store.audit(klass.id, "facilitator", (req as FReq).facilitator.id, "code_rotated");
      res.json({ class: updated ? toPublicClass(updated) : null });
    }),
  );

  app.get(
    `${base}/facilitator/classes/:id/export`,
    requireRunClasses,
    wrap(async (req, res) => {
      const klass = await ownedClass(req, res);
      if (!klass) return;
      const data = await store.exportClass(klass.id);
      await store.audit(klass.id, "facilitator", (req as FReq).facilitator.id, "class_exported");
      res.setHeader("Content-Disposition", `attachment; filename="aik-class-${klass.id}-export.json"`);
      res.json(data);
    }),
  );

  app.delete(
    `${base}/facilitator/classes/:id`,
    requireRunClasses,
    wrap(async (req, res) => {
      const klass = await ownedClass(req, res);
      if (!klass) return;
      const body = z.object({ confirmName: z.string() }).safeParse(req.body);
      if (!body.success || body.data.confirmName.trim() !== klass.name) return void res.status(400).json({ error: "Type the class name exactly to confirm deletion." });
      await store.audit(null, "facilitator", (req as FReq).facilitator.id, "class_deleted", { classId: klass.id, name: klass.name });
      await store.deleteClass(klass.id);
      res.json({ ok: true });
    }),
  );

  /* ---------------- Facilitator: children ---------------- */

  app.post(
    `${base}/facilitator/classes/:id/children`,
    requireRunClasses,
    wrap(async (req, res) => {
      const klass = await ownedClass(req, res);
      if (!klass) return;
      const body = z
        .object({
          nickname: z.string().min(2).max(20).regex(/^[A-Za-z0-9 _-]+$/, "Letters and numbers only"),
          avatar: z.string().min(1).max(MAX_AVATAR_VALUE),
          pin: z.string().regex(/^\d{4}$/, "4 digits").optional(),
          consentRecorded: z.boolean().optional(),
        })
        .safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "A nickname (letters/numbers) and an avatar are required." });
      if (!(await avatarAllowed(body.data.avatar, klass.id, null))) return void res.status(400).json({ error: "Pick an avatar from the list." });
      const existing = await store.listChildren(klass.id);
      if (existing.some((c) => c.nickname.toLowerCase() === body.data.nickname.trim().toLowerCase())) return void res.status(409).json({ error: "That nickname is already in this class." });
      let child = await store.createChild(klass.id, body.data.nickname.trim(), body.data.avatar, await hashPassword(body.data.pin ?? randomBytes(16).toString("hex")));
      if (body.data.consentRecorded) child = (await store.updateChild(child.id, { consent_recorded: true, consent_recorded_by: (req as FReq).facilitator.id })) ?? child;
      const made = parseCustomRef(child.avatar);
      if (made) await store.claimAvatar(made.id, child.id);
      await store.audit(klass.id, "facilitator", (req as FReq).facilitator.id, "child_created", { childId: child.id, consent: child.consent_recorded });
      res.json({ child: publicChild(child, 0) });
    }),
  );

  app.patch(
    `${base}/facilitator/classes/:id/children/:cid`,
    requireRunClasses,
    wrap(async (req, res) => {
      const klass = await ownedClass(req, res);
      if (!klass) return;
      const child = await store.getChild(Number(req.params.cid));
      if (!child || child.class_id !== klass.id) return void res.status(404).json({ error: "Child not found." });
      const body = z
        .object({
          nickname: z.string().min(2).max(20).regex(/^[A-Za-z0-9 _-]+$/).optional(),
          avatar: z.string().min(1).max(MAX_AVATAR_VALUE).optional(),
          pin: z.string().regex(/^\d{4}$/).optional(),
          consentRecorded: z.boolean().optional(),
          muted: z.boolean().optional(),
          unlock: z.boolean().optional(),
        })
        .safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "Invalid update." });
      const patch: any = {};
      if (body.data.nickname) patch.nickname = body.data.nickname.trim();
      if (body.data.avatar) {
        if (!(await avatarAllowed(body.data.avatar, klass.id, child.id))) return void res.status(400).json({ error: "Pick an avatar from the list." });
        patch.avatar = body.data.avatar;
        const made = parseCustomRef(body.data.avatar);
        if (made) await store.claimAvatar(made.id, child.id);
      }
      if (body.data.pin) {
        patch.pin_hash = await hashPassword(body.data.pin);
        patch.pin_attempts = 0;
        patch.pin_locked = false;
      }
      if (body.data.consentRecorded !== undefined) {
        patch.consent_recorded = body.data.consentRecorded;
        patch.consent_recorded_by = body.data.consentRecorded ? (req as FReq).facilitator.id : null;
      }
      if (body.data.muted !== undefined) patch.muted = body.data.muted;
      if (body.data.unlock) {
        patch.pin_attempts = 0;
        patch.pin_locked = false;
      }
      const updated = await store.updateChild(child.id, patch);
      await store.audit(klass.id, "facilitator", (req as FReq).facilitator.id, "child_updated", { childId: child.id, fields: Object.keys(body.data) });
      res.json({ child: publicChild(updated ?? child, await store.countTicketsThisSession(child.id, klass.id)) });
    }),
  );

  app.delete(
    `${base}/facilitator/classes/:id/children/:cid`,
    requireRunClasses,
    wrap(async (req, res) => {
      const klass = await ownedClass(req, res);
      if (!klass) return;
      const child = await store.getChild(Number(req.params.cid));
      if (!child || child.class_id !== klass.id) return void res.status(404).json({ error: "Child not found." });
      await store.deleteChild(child.id);
      await store.audit(klass.id, "facilitator", (req as FReq).facilitator.id, "child_deleted", { childId: child.id });
      res.json({ ok: true });
    }),
  );

  /* ---------------- Facilitator: live feed, approvals, projector ---------------- */

  app.get(
    `${base}/facilitator/classes/:id/feed`,
    requireRunClasses,
    wrap(async (req, res) => {
      const klass = await ownedClass(req, res);
      if (!klass) return;
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders();
      const send = (ev: any) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
      send({ type: "ping" });
      const unsub = subscribe(klass.id, send);
      const ping = setInterval(() => send({ type: "ping" }), 25_000);
      req.on("close", () => {
        clearInterval(ping);
        unsub();
      });
    }),
  );

  app.get(
    `${base}/facilitator/classes/:id/requests`,
    requireRunClasses,
    wrap(async (req, res) => {
      const klass = await ownedClass(req, res);
      if (!klass) return;
      const after = Number(req.query.after ?? 0) || 0;
      const requests = await store.listRequestsForClass(klass.id, after);
      res.json({ requests: requests.map(toPublicRequest) });
    }),
  );

  app.post(
    `${base}/facilitator/artifacts/:aid/approve`,
    requireRunClasses,
    wrap(async (req, res) => {
      const a = await store.getArtifact(Number(req.params.aid));
      if (!a) return void res.status(404).json({ error: "Not found." });
      const klass = await store.getClass(a.class_id);
      const f = (req as FReq).facilitator;
      if (!klass || !(await store.canManageClass(f, klass))) return void res.status(404).json({ error: "Not found." });
      const approve = Boolean(req.body?.approve);
      if (approve) await store.setArtifactApproved(a.id, true);
      else {
        // Rejected images are removed entirely; the child sees "your facilitator picked a different idea".
        await store.setArtifactApproved(a.id, false);
        await store.setArtifactPublished(a.id, false);
      }
      await store.audit(a.class_id, "facilitator", f.id, approve ? "artifact_approved" : "artifact_rejected", { artifactId: a.id });
      const { content, ...meta } = { ...a, approved: approve };
      publish(a.class_id, { type: "approval", artifact: meta });
      res.json({ ok: true });
    }),
  );

  /* ---------------- Held orders: the facilitator decides ----------------
   * A judgment-call screening result holds an order instead of blocking it
   * (see HOLD_LAYERS in pipeline.ts). The facilitator reads it with the
   * child and either lets it run — as written, or with words they edited —
   * or keeps it blocked. Both decisions are audited. A blocked order can be
   * unblocked too, so an earlier hard "no" is never final without an adult.
   */
  async function ownRequest(req: Request, res: Response): Promise<{ r: store.RequestRow; f: FReq["facilitator"] } | null> {
    const r = await store.getRequest(Number(req.params.rid));
    const klass = r ? await store.getClass(r.class_id) : null;
    const f = (req as FReq).facilitator;
    if (!r || !klass || !(await store.canManageClass(f, klass))) {
      res.status(404).json({ error: "Not found." });
      return null;
    }
    return { r, f };
  }

  app.post(
    `${base}/facilitator/requests/:rid/unblock`,
    requireRunClasses,
    wrap(async (req, res) => {
      const own = await ownRequest(req, res);
      if (!own) return;
      const { r, f } = own;
      if (r.status !== "held" && r.status !== "blocked") return void res.status(409).json({ error: "Only a held or blocked order can be unblocked." });
      const body = z.object({ input: z.record(z.string().max(40), z.string().max(2000)).optional() }).safeParse(req.body ?? {});
      if (!body.success) return void res.status(400).json({ error: "Edited words must be short text." });
      const edited = Boolean(body.data.input && Object.keys(body.data.input).length);
      const input = edited ? { ...r.input, ...body.data.input } : r.input;
      const updated = await store.requeueRequest(r.id, input, [
        { layer: "facilitator", category: "unblocked", detail: edited ? "words edited by the facilitator" : "run as the child wrote it" },
      ]);
      await store.audit(r.class_id, "facilitator", f.id, "request_unblocked", { requestId: r.id, edited, previousStatus: r.status, previousFlags: r.flags });
      if (updated) publish(r.class_id, { type: "request", request: toPublicRequest(updated) });
      void runRequest(r.id);
      res.json({ ok: true });
    }),
  );

  app.post(
    `${base}/facilitator/requests/:rid/keep-blocked`,
    requireRunClasses,
    wrap(async (req, res) => {
      const own = await ownRequest(req, res);
      if (!own) return;
      const { r, f } = own;
      if (r.status !== "held") return void res.status(409).json({ error: "Only a held order can be kept blocked." });
      const updated = await store.finishRequest(r.id, { status: "blocked", message: KID_MESSAGES.unsafe, flags: Array.isArray(r.flags) ? r.flags : [] });
      await store.audit(r.class_id, "facilitator", f.id, "request_kept_blocked", { requestId: r.id });
      if (updated) publish(r.class_id, { type: "request", request: toPublicRequest(updated) });
      res.json({ ok: true });
    }),
  );

  /* ---------------- Review queue and audit trail ----------------
   * The approve endpoint above has existed since the beginning. Nothing ever
   * listed what was waiting for it, so a child's song held "for your
   * facilitator to listen to" was held indefinitely by a gate with no handle.
   * And the audit table has been filling since the first request with nobody
   * able to read it. Both are reads; approving still goes through the route
   * above, with its own ownership check.
   */
  app.get(
    `${base}/hub/review`,
    requireRunClasses,
    wrap(async (req, res) => {
      const f = (req as FReq).facilitator;
      const pending = await store.listPendingApproval(f.id);
      res.json({
        pending: pending.map((a) => ({ ...a, createdAt: a.created_at })),
      });
    }),
  );

  app.get(
    `${base}/hub/audit`,
    requireRunClasses,
    wrap(async (req, res) => {
      const f = (req as FReq).facilitator;
      const limit = Math.min(Number(req.query.limit) || 200, 500);
      const entries = await store.listAudit(f.id, limit);
      res.json({ entries });
    }),
  );

  // Projector mode: the facilitator runs any mode from the front of the room, no child account.
  app.post(
    `${base}/facilitator/classes/:id/projector`,
    requireRunClasses,
    wrap(async (req, res) => {
      const klass = await ownedClass(req, res);
      if (!klass) return;
      const body = z.object({ mode: z.enum(["game", "blocks", "story", "prompt", "music", "quest", "video", "robot", "homework", "language", "lingo", "agent", "advanced"]), kind: z.enum(["create", "change", "chat"]), projectArtifactId: z.number().int().optional(), input: z.record(z.any()) }).safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "Invalid order." });
      const request = await store.createRequest({ classId: klass.id, childId: null, mode: body.data.mode, kind: body.data.kind, projectArtifactId: body.data.projectArtifactId ?? null, input: body.data.input });
      publish(klass.id, { type: "request", request: toPublicRequest(request) });
      void runRequest(request.id);
      res.json({ request: toPublicRequest(request) });
    }),
  );

  app.get(
    `${base}/facilitator/requests/:rid`,
    requireRunClasses,
    wrap(async (req, res) => {
      const r = await store.getRequest(Number(req.params.rid));
      const klass = r ? await store.getClass(r.class_id) : null;
      const f = (req as FReq).facilitator;
      if (!r || !klass || !(await store.canManageClass(f, klass))) return void res.status(404).json({ error: "Not found." });
      res.json({ request: toPublicRequest(r) });
    }),
  );

  /* ---------------- Child: sign-in ---------------- */

  // Step 1: class code → roster (nicknames + avatars only). The class key is the gate:
  // every child in the class is listed, and a new child can join with a nickname.
  app.post(
    `${base}/child/class`,
    wrap(async (req, res) => {
      if (!allow(`ccode:${ip(req)}`, aikConfig.loginAttemptsPerMinute)) return void res.status(429).json({ error: "Slow down a little and try again." });
      const code = store.normalizeCode(String(req.body?.code ?? ""));
      const klass = code.length === 6 ? await store.getClassByCode(code) : null;
      if (!klass || klass.kind === "workspace") return void res.status(404).json({ error: "That class code isn't right. Check the board!" });
      if (klass.paused) return void res.status(423).json({ error: KID_MESSAGES.closed });
      const children = await store.listChildren(klass.id);
      res.json({ className: klass.name, children: children.map((c) => ({ id: c.id, nickname: c.nickname, avatar: c.avatar })) });
    }),
  );

  // Step 2: tap your name (or type a new nickname) → you're in. No PIN: the class key is the key.
  app.post(
    `${base}/child/join`,
    wrap(async (req, res) => {
      if (!allow(`cjoin:${ip(req)}`, aikConfig.loginAttemptsPerMinute)) return void res.status(429).json({ error: "Slow down a little and try again." });
      const body = z
        .object({
          code: z.string(),
          childId: z.number().int().optional(),
          nickname: z.string().min(2).max(20).regex(/^[A-Za-z0-9 _-]+$/).optional(),
          avatar: z.string().min(1).max(MAX_AVATAR_VALUE).optional(),
        })
        .safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "Pick a nickname with letters and numbers (2–20)." });
      const klass = await store.getClassByCode(body.data.code);
      if (!klass || klass.kind === "workspace") return void res.status(404).json({ error: "That class code isn't right. Check the board!" });
      if (klass.paused) return void res.status(423).json({ error: KID_MESSAGES.closed });

      let child: store.ChildRow | null = null;
      if (body.data.childId !== undefined) {
        child = await store.getChild(body.data.childId);
        if (!child || child.class_id !== klass.id) return void res.status(404).json({ error: "Hmm, that didn't match. Ask your facilitator." });
      } else {
        const nickname = (body.data.nickname ?? "").trim();
        if (nickname.length < 2) return void res.status(400).json({ error: "Pick a nickname with letters and numbers (2–20)." });
        const avatar = body.data.avatar && (await avatarAllowed(body.data.avatar, klass.id, null)) ? body.data.avatar : AVATARS[Math.floor(Math.random() * AVATARS.length)];
        const existing = (await store.listChildren(klass.id)).find((c) => c.nickname.toLowerCase() === nickname.toLowerCase());
        if (existing) {
          child = existing;
        } else {
          // No PIN is used any more; store an unguessable hash so the column stays non-null.
          child = await store.createChild(klass.id, nickname, avatar, await hashPassword(randomBytes(16).toString("hex")));
          child = (await store.updateChild(child.id, { consent_recorded: true })) ?? child;
          const made = parseCustomRef(child.avatar);
          if (made) await store.claimAvatar(made.id, child.id);
          await store.audit(klass.id, "child", child.id, "child_joined", { nickname });
        }
      }
      await store.updateChild(child.id, { pin_attempts: 0, pin_locked: false });
      req.session.aikChild = { id: child.id, classId: klass.id, at: Date.now() };
      await store.audit(klass.id, "child", child.id, "login");
      res.json({ ok: true });
    }),
  );

  // Step 2: pick yourself, type PIN.
  app.post(
    `${base}/child/login`,
    wrap(async (req, res) => {
      if (!allow(`clogin:${ip(req)}`, aikConfig.loginAttemptsPerMinute)) return void res.status(429).json({ error: "Slow down a little and try again." });
      const body = z.object({ code: z.string(), childId: z.number().int(), pin: z.string().regex(/^\d{4}$/) }).safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "Type your 4-digit PIN." });
      const klass = await store.getClassByCode(body.data.code);
      const child = await store.getChild(body.data.childId);
      if (!klass || !child || child.class_id !== klass.id) return void res.status(404).json({ error: "Hmm, that didn't match. Ask your facilitator." });
      if (!child.consent_recorded) return void res.status(403).json({ error: "Your account isn't unlocked yet. Ask your facilitator." });
      if (child.pin_locked) return void res.status(423).json({ error: "Your PIN is locked. Ask your facilitator to reset it." });
      if (!(await verifyPassword(body.data.pin, child.pin_hash))) {
        const attempts = child.pin_attempts + 1;
        const locked = attempts >= aikConfig.maxPinAttempts;
        await store.updateChild(child.id, { pin_attempts: attempts, pin_locked: locked });
        await store.audit(klass.id, "child", child.id, "pin_failed", { attempts, locked });
        return void res.status(401).json({ error: locked ? "Your PIN is locked. Ask your facilitator to reset it." : `That PIN isn't right. ${aikConfig.maxPinAttempts - attempts} tries left.` });
      }
      await store.updateChild(child.id, { pin_attempts: 0 });
      req.session.aikChild = { id: child.id, classId: klass.id, at: Date.now() };
      await store.audit(klass.id, "child", child.id, "login");
      res.json({ ok: true });
    }),
  );

  app.post(`${base}/child/logout`, (req, res) => {
    delete req.session.aikChild;
    res.json({ ok: true });
  });

  /* ---------------- Child: workspace ---------------- */

  /* ---------------- Emoji Playground ---------------- */

  // Before joining: the class code is the key, as it is for /child/join.
  app.post(
    `${base}/child/avatar/make`,
    wrap(async (req, res) => {
      if (!allow(`cavatar:${ip(req)}`, 4)) return void res.status(429).json({ error: "Slow down a little — one emoji at a time!" });
      const body = z.object({ code: z.string() }).merge(pickSchema).safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "Pick something from each row." });
      const klass = await store.getClassByCode(body.data.code);
      if (!klass || klass.kind === "workspace") return void res.status(404).json({ error: "That class code isn't right. Check the board!" });
      if (klass.paused) return void res.status(423).json({ error: KID_MESSAGES.closed });
      const { code: _code, ...pick } = body.data;
      const r = await makeAvatar(klass, null, pick);
      if (!r.ok) return void res.status(r.status).json({ error: r.error });
      res.json({ avatar: r.avatar, description: r.description });
    }),
  );

  // Signed in: draw a new one and wear it straight away.
  app.post(
    `${base}/child/avatar`,
    requireChild,
    wrap(async (req, res) => {
      const { child, klass } = req as CReq;
      if (!allow(`cavatar:${child.id}`, 4)) return void res.status(429).json({ error: "Slow down a little — one emoji at a time!" });
      const body = z.object({ avatar: z.string().min(1).max(MAX_AVATAR_VALUE).optional() }).merge(pickSchema).safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "Pick something from each row." });
      let avatar = body.data.avatar;
      let description: string | undefined;
      if (!avatar) {
        const { avatar: _a, ...pick } = body.data;
        const r = await makeAvatar(klass, child.id, pick);
        if (!r.ok) return void res.status(r.status).json({ error: r.error });
        avatar = r.avatar;
        description = r.description;
      } else if (!(await avatarAllowed(avatar, klass.id, child.id))) {
        return void res.status(400).json({ error: "Pick an avatar from the list." });
      }
      const made = parseCustomRef(avatar);
      if (made) await store.claimAvatar(made.id, child.id);
      await store.updateChild(child.id, { avatar });
      await store.audit(klass.id, "child", child.id, "avatar_changed", { avatar: made ? `img:${made.id}` : avatar });
      res.json({ avatar, description });
    }),
  );

  // The picture behind an `img:<id>-<token>` avatar. The token is the only
  // key: the picture is a sticker a child designed, never a photo, and every
  // classmate's browser needs it on the join screen before anyone signs in.
  app.get(
    `${base}/avatars/:id/:token`,
    wrap(async (req, res) => {
      const id = Number(req.params.id);
      const row = Number.isInteger(id) ? await store.getAvatar(id) : null;
      if (!row || row.token !== req.params.token || !row.media_ref) return void res.status(404).end();
      const media = await getMedia(row.media_ref);
      if (!media) return void res.status(404).end();
      res.setHeader("content-type", media.mime);
      res.setHeader("cache-control", "public, max-age=31536000, immutable");
      res.send(media.bytes);
    }),
  );

  app.get(
    `${base}/child/me`,
    requireChild,
    wrap(async (req, res) => {
      const { child, klass } = req as CReq;
      const [tickets, chatTurns, requests, portfolio] = await Promise.all([
        store.countTicketsThisSession(child.id, klass.id),
        store.countChatTurnsThisSession(child.id, klass.id),
        store.listRequestsForChild(child.id),
        store.listPortfolio(child.id),
      ]);
      res.json({
        child: { id: child.id, nickname: child.nickname, avatar: child.avatar, muted: child.muted },
        class: {
          id: klass.id,
          name: klass.name,
          modes: klass.advanced_enabled ? [...store.ALL_MODES, store.ADVANCED_MODE] : store.ALL_MODES,
          paused: klass.paused,
          locked: klass.locked,
          ticketLimit: klass.ticket_limit,
          chatTurnLimit: klass.chat_turn_limit,
          advancedEnabled: klass.advanced_enabled,
          hubAllClasses: klass.hub_all_classes,
          micEnabled: klass.mic_enabled,
          robotKit: klass.robot_kit,
        },
        ticketsUsed: tickets,
        chatTurnsUsed: chatTurns,
        requests: requests.map(toChildRequest),
        portfolio: portfolio.filter((a) => a.approved),
        sessionExpiresAt: (req.session.aikChild?.at ?? Date.now()) + aikConfig.childSessionMinutes * 60_000,
      });
    }),
  );

  app.post(
    `${base}/child/requests`,
    requireChild,
    wrap(async (req, res) => {
      const { child, klass } = req as CReq;
      if (!allow(`creq:${child.id}`, aikConfig.childRequestsPerMinute)) return void res.status(429).json({ error: "Whoa, fast fingers! Wait a moment and try again." });
      const body = z.object({ mode: z.enum(["game", "blocks", "story", "prompt", "music", "quest", "video", "robot", "homework", "language", "lingo", "agent", "advanced"]), kind: z.enum(["create", "change", "chat"]), projectArtifactId: z.number().int().optional(), remixFrom: z.number().int().optional(), input: z.record(z.any()) }).safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "That order didn't look right." });

      if (klass.paused) return void res.status(423).json({ error: KID_MESSAGES.paused });
      if (klass.locked) return void res.status(423).json({ error: "Your portfolio is locked for the Expo. Nice work!" });
      if (child.muted) return void res.status(423).json({ error: "Your facilitator paused your orders. Look up front!" });
      if (!getMode(body.data.mode)) return void res.status(404).json({ error: "That studio doesn't exist." });
      if (body.data.mode === "advanced" && !klass.advanced_enabled) return void res.status(403).json({ error: "Advanced Special Training isn't open for your class yet. Ask your facilitator!" });
      const mode = getMode(body.data.mode)!;
      let used: number;
      if (body.data.kind === "chat") {
        if (mode.interaction === "form") return void res.status(400).json({ error: "This module doesn't have a chat helper." });
        used = await store.countChatTurnsThisSession(child.id, klass.id);
        if (used >= klass.chat_turn_limit) return void res.status(429).json({ error: "You've used all your helper chats for today. Try making something!" });
      } else {
        if (mode.interaction === "chat") return void res.status(400).json({ error: "This module is chat only." });
        used = await store.countTicketsThisSession(child.id, klass.id);
        if (used >= klass.ticket_limit) return void res.status(429).json({ error: KID_MESSAGES.tickets });
      }
      if (body.data.kind === "change" || (body.data.kind === "chat" && body.data.projectArtifactId)) {
        const a = body.data.projectArtifactId ? await store.getArtifact(body.data.projectArtifactId) : null;
        if (!a || a.child_id !== child.id) return void res.status(404).json({ error: "Pick one of your own projects." });
      }

      // Keep only known fields; the pipeline validates values.
      const input: Record<string, string> = {};
      if (body.data.kind === "change") input.change = String(body.data.input.change ?? "").slice(0, aikConfig.maxFieldChars);
      else if (body.data.kind === "chat") {
        input.message = String(body.data.input.message ?? "").slice(0, aikConfig.maxChatChars);
        // Robotics Lab "I'm stuck": the robot and step the question is about (checked against the child in the pipeline).
        if (mode.id === "robot" && body.data.input.coachRobot && body.data.input.coachStep) {
          input.coachRobot = String(body.data.input.coachRobot).slice(0, 12);
          input.coachStep = String(body.data.input.coachStep).slice(0, 8);
        }
        // Code Blocks / Code Lab: the child's current program, one block per line, for the helper to read.
        if ((mode.id === "blocks" || mode.id === "robot") && typeof body.data.input.program === "string") input.program = body.data.input.program.slice(0, 6000);
      } else for (const f of mode.createFields) if (body.data.input[f.key] !== undefined) input[f.key] = String(body.data.input[f.key]).slice(0, f.maxChars ?? aikConfig.maxFieldChars);
      // Remix: a child may start from their own piece, or from one a classmate put in the Arcade.
      if (body.data.kind === "create" && body.data.remixFrom) {
        const src = await store.getArtifact(body.data.remixFrom);
        const hubIds = src ? await store.hubClassIds(klass) : [];
        const ok = src && src.approved && src.kind !== "chat" && ((src.class_id === klass.id && src.child_id === child.id) || (src.published && hubIds.includes(src.class_id)));
        if (!ok) return void res.status(404).json({ error: "Pick something you made, or something from the Hub, to remix." });
        input[REMIX_FROM_KEY] = String(src!.id);
      }

      const request = await store.createRequest({ classId: klass.id, childId: child.id, mode: body.data.mode, kind: body.data.kind, projectArtifactId: body.data.projectArtifactId ?? null, input });
      publish(klass.id, { type: "request", request: toPublicRequest(request) });
      void runRequest(request.id);
      res.json({ request: toChildRequest(request), used: used + 1 });
    }),
  );

  app.get(
    `${base}/child/requests/:rid`,
    requireChild,
    wrap(async (req, res) => {
      const { child } = req as CReq;
      const r = await store.getRequest(Number(req.params.rid));
      if (!r || r.child_id !== child.id) return void res.status(404).json({ error: "Not found." });
      res.json({ request: toChildRequest(r) });
    }),
  );

  /* ---------------- Screen Time Lounge ---------------- */

  app.get(
    `${base}/child/lounge`,
    requireChild,
    wrap(async (req, res) => {
      const { klass } = req as CReq;
      const picked = (await store.listLounge(klass.id, klass.facilitator_id)).map((v) => ({ id: v.id, title: v.title, url: v.url, source: v.source, note: v.note, youtubeId: youtubeIdOf(v.url) }));
      const starters = LOUNGE_STARTERS.map((s, i) => ({ ...s, id: `starter-${i}` }));
      const made = (await store.listArcade(klass.id)).filter((a) => a.kind === "video" || a.kind === "audio" || a.kind === "story");
      res.json({ picked: [...picked, ...starters], made });
    }),
  );

  app.get(
    `${base}/facilitator/lounge`,
    requireRunClasses,
    wrap(async (req, res) => {
      const items = await store.listLoungeForFacilitator((req as FReq).facilitator.id);
      res.json({ items: items.map((v) => ({ ...v, youtubeId: youtubeIdOf(v.url) })), starters: LOUNGE_STARTERS });
    }),
  );

  app.post(
    `${base}/facilitator/lounge`,
    requireRunClasses,
    wrap(async (req, res) => {
      const body = z.object({ title: z.string().min(2).max(90), url: z.string().min(4).max(500), source: z.string().max(60).optional(), note: z.string().max(200).optional(), classId: z.number().int().nullable().optional() }).safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "Give the video a title and a link." });
      const v = validateLoungeUrl(body.data.url);
      if (!v.ok) return void res.status(400).json({ error: v.error });
      const fac = (req as FReq).facilitator;
      if (body.data.classId) {
        const klass = await store.getClass(body.data.classId);
        if (!klass || !(await store.canManageClass(fac, klass))) return void res.status(404).json({ error: "Class not found." });
      }
      const row = await store.addLounge({ facilitatorId: fac.id, classId: body.data.classId ?? null, title: body.data.title.trim(), url: v.url, source: (body.data.source ?? "").trim(), note: (body.data.note ?? "").trim() });
      await store.audit(body.data.classId ?? null, "facilitator", fac.id, "lounge_added", { id: row.id, url: row.url });
      res.json({ item: { ...row, youtubeId: v.youtubeId } });
    }),
  );

  app.delete(
    `${base}/facilitator/lounge/:lid`,
    requireRunClasses,
    wrap(async (req, res) => {
      const ok = await store.removeLounge(Number(req.params.lid), (req as FReq).facilitator.id);
      if (!ok) return void res.status(404).json({ error: "Not found." });
      res.json({ ok: true });
    }),
  );

  /* ---------------- Child: the Remix workflow ----------------
   * The same cycle staff have in the Hub, kid-sized: make a hero, put them in a
   * storybook / movie / game / song / picture, remix any saved piece into any
   * other room, or ask for ideas. Everything stays in the child's own portfolio
   * and runs through the same screening as every other order. */

  /** A piece a child may remix: their own, or one a classmate put in the Hub (across the club's classes when the facilitator allows it). */
  async function childVisible(child: store.ChildRow, klass: store.ClassRow, id: number): Promise<store.ArtifactRow | null> {
    const a = Number.isInteger(id) ? await store.getArtifact(id) : null;
    if (!a || a.kind === "chat") return null;
    if (a.class_id === klass.id && a.child_id === child.id) return a;
    if (!(a.published && a.approved)) return null;
    return (await store.hubClassIds(klass)).includes(a.class_id) ? a : null;
  }

  app.get(
    `${base}/child/remix`,
    requireChild,
    wrap(async (_req, res) => {
      res.json({ styles: HERO_STYLES, tools: REMIX_TOOLS.filter((t) => getMode(t)) });
    }),
  );

  app.post(
    `${base}/child/heroes`,
    requireChild,
    wrap(async (req, res) => {
      const { child, klass } = req as CReq;
      if (!allow(`chero:${child.id}`, 6)) return void res.status(429).json({ error: "Whoa, fast fingers! Wait a moment and try again." });
      if (klass.paused) return void res.status(423).json({ error: KID_MESSAGES.paused });
      if (klass.locked) return void res.status(423).json({ error: "Your portfolio is locked for the Expo. Nice work!" });
      if (child.muted) return void res.status(423).json({ error: "Your facilitator paused your orders. Look up front!" });
      const used = await store.countTicketsThisSession(child.id, klass.id);
      if (used >= klass.ticket_limit) return void res.status(429).json({ error: KID_MESSAGES.tickets });
      const v = validateHero(req.body);
      if (!v.ok) return void res.status(400).json({ error: v.error });
      let previous: store.ArtifactRow | null = null;
      if (req.body?.heroId) {
        previous = await store.getArtifact(Number(req.body.heroId));
        if (!previous || previous.kind !== "hero" || previous.child_id !== child.id) return void res.status(404).json({ error: "Hero not found." });
      }
      let voice = null;
      if (req.body?.voice?.provider && req.body?.voice?.id) {
        const found = await findVoice(String(req.body.voice.provider), String(req.body.voice.id));
        if (found) voice = { provider: found.provider, id: found.id, name: found.name };
      }
      const request = await store.createRequest({
        classId: klass.id,
        childId: child.id,
        mode: "prompt",
        kind: previous ? "change" : "create",
        projectArtifactId: previous?.id ?? null,
        input: previous
          ? { change: `Hero ${v.hero.name}: new look or voice${voice?.name ? ` (${voice.name})` : ""}` }
          : { what: `Hero: ${v.hero.name}, ${v.hero.look}`, mood: v.hero.personality, style: v.hero.style, voice: voice?.name ?? "" },
      });
      await store.audit(klass.id, "child", child.id, previous ? "hero_updated" : "hero_created", { requestId: request.id, name: v.hero.name });
      publish(klass.id, { type: "request", request: toPublicRequest(request) });
      void runHeroJob({ requestId: request.id, classId: klass.id, childId: child.id, projectId: null, input: v.hero, voice, previous });
      res.json({ request: toChildRequest(request), used: used + 1 });
    }),
  );

  app.post(
    `${base}/child/remix/suggest`,
    requireChild,
    wrap(async (req, res) => {
      const { child, klass } = req as CReq;
      if (!allow(`crsug:${child.id}`, 20)) return void res.status(429).json({ error: "Whoa, fast fingers! Wait a moment and try again." });
      const body = z.object({ artifactId: z.number().int(), mode: z.enum(["game", "blocks", "story", "language", "prompt", "music", "quest", "video", "robot", "lingo", "agent"]) }).safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "Pick a piece and a room." });
      const src = await childVisible(child, klass, body.data.artifactId);
      if (!src || !src.approved) return void res.status(404).json({ error: "Pick something you made, or something from the Hub, to remix." });
      const mode = getMode(body.data.mode)!;
      const { values, ai } = await suggestValues(src, mode, { staff: false });
      res.json({ source: { id: src.id, title: src.title, kind: src.kind }, mode: mode.id, values, ai });
    }),
  );

  app.post(
    `${base}/child/remix/ideas`,
    requireChild,
    wrap(async (req, res) => {
      const { child, klass } = req as CReq;
      if (!allow(`cridea:${child.id}`, 8)) return void res.status(429).json({ error: "Whoa, fast fingers! Wait a moment and try again." });
      const src = await childVisible(child, klass, Number(req.body?.artifactId));
      if (!src || !src.approved) return void res.status(404).json({ error: "Pick something you made, or something from the Arcade, to remix." });
      const tools = REMIX_TOOLS.filter((t) => t !== (src.kind === "audio" ? "music" : src.kind === "image" ? "prompt" : src.kind === "video" ? "video" : src.kind));
      try {
        const ideas = await generateIdeas(src, tools);
        res.json({ source: { id: src.id, title: src.title, kind: src.kind }, ideas });
      } catch (err) {
        logger.warn({ err: String((err as Error)?.message ?? err).slice(0, 200) }, "[aik] child ideas failed");
        res.status(503).json({ error: "The idea machine is taking a break. Try again in a moment!" });
      }
    }),
  );

  app.get(
    `${base}/child/arcade`,
    requireChild,
    wrap(async (req, res) => {
      const { klass } = req as CReq;
      res.json({ items: await store.listArcade(klass.id) });
    }),
  );

  /* ---------------- The Hub (roadmap 4) ----------------
   * One shared place. A piece's kind decides its shelf: a game is always a
   * game (Arcade); books, movies, songs, pictures, quests, robots, websites
   * and adventures go to the Gallery. With the facilitator's switch on, the
   * Hub also shows approved, shared work from the club's other classes. */
  app.get(
    `${base}/child/hub`,
    requireChild,
    wrap(async (req, res) => {
      const { klass } = req as CReq;
      const ids = await store.hubClassIds(klass);
      const items = (await store.listHub(ids)).filter((a) => a.kind !== "chat" && a.kind !== "hero");
      res.json({
        arcade: items.filter((a) => store.hubShelf(a.kind) === "arcade"),
        gallery: items.filter((a) => store.hubShelf(a.kind) === "gallery"),
        acrossClasses: ids.length > 1,
      });
    }),
  );

  /* ---------------- Guardrail doors (roadmap 6) ----------------
   * When an order ends held or blocked, the child picks a door. Every pick is
   * audited so the facilitator can see which doors the class takes. The
   * "reword" door asks the text model for a kid-safe rewording of the order
   * (the same rewrite the autofix uses) and screens the result like any other
   * text before the child sees it; a suggestion that fails the screen is
   * simply not offered. Nothing here weakens the screening of the order
   * itself: the suggestion is only a filled-in form the child can send. */
  app.post(
    `${base}/child/requests/:rid/door`,
    requireChild,
    wrap(async (req, res) => {
      const { child, klass } = req as CReq;
      const body = z.object({ door: z.enum(["reword", "lounge", "advanced"]) }).safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "That door doesn't exist." });
      const r = await store.getRequest(Number(req.params.rid));
      if (!r || r.child_id !== child.id) return void res.status(404).json({ error: "Not found." });
      if (r.status !== "held" && r.status !== "blocked") return void res.status(409).json({ error: "That order isn't waiting on a door." });
      if (!allow(`door:${child.id}`, aikConfig.childRequestsPerMinute)) return void res.status(429).json({ error: "Whoa, fast fingers! Wait a moment and try again." });
      const door = body.data.door;
      if (door === "advanced" && !klass.advanced_enabled) return void res.status(403).json({ error: "Advanced Special Training isn't open for your class yet." });

      let suggestion: { values: Record<string, string>; changes: string[] } | null = null;
      if (door === "reword") {
        const mode = getMode(r.mode);
        const flags = Array.isArray(r.flags) ? r.flags : [];
        if (mode && r.kind !== "chat") {
          const fields = r.kind === "create" ? mode : { name: mode.name, createFields: [{ key: "change", label: "Change", hint: "", required: true, maxChars: aikConfig.maxFieldChars }] };
          const values: Record<string, string> = {};
          for (const f of fields.createFields) if (typeof r.input?.[f.key] === "string" && r.input[f.key]) values[f.key] = String(r.input[f.key]);
          const rewritten = (await rewriteOrder(fields, values, flags, "gentle")) ?? (await rewriteOrder(fields, values, flags, "safe"));
          if (rewritten) {
            const text = fields.createFields.map((f) => rewritten.values[f.key] ?? "").filter(Boolean).join("\n");
            const screen = text.trim() ? await screenInput(text) : null;
            if (screen?.ok) suggestion = rewritten;
          }
        }
      }
      await store.audit(klass.id, "child", child.id, "door_taken", { requestId: r.id, door, mode: r.mode, status: r.status, suggested: door === "reword" ? Boolean(suggestion) : undefined });
      res.json({ ok: true, door, suggestion });
    }),
  );

  app.post(
    `${base}/child/artifacts/:aid/publish`,
    requireChild,
    wrap(async (req, res) => {
      const { child, klass } = req as CReq;
      const a = await store.getArtifact(Number(req.params.aid));
      if (!a || a.child_id !== child.id) return void res.status(404).json({ error: "Not found." });
      if (!a.approved) return void res.status(423).json({ error: "Waiting for your facilitator." });
      const publishIt = Boolean(req.body?.publish);
      await store.setArtifactPublished(a.id, publishIt);
      await store.audit(klass.id, "child", child.id, publishIt ? "artifact_published" : "artifact_unpublished", { artifactId: a.id });
      res.json({ ok: true });
    }),
  );

  /* ---------------- Robotics Lab build missions: step progress ----------------
   * A child works through their own robot's mission one step at a time. Hints
   * climb one rung at a time, and "show me" (the step's blocks) opens only after
   * the third hint. Facilitators watch it live on the roster.               */

  function stepMap(rows: store.RobotStepRow[]) {
    return Object.fromEntries(rows.map((r) => [r.step_id, { done: r.done, hints: r.hints, revealed: r.revealed, stuck: r.stuck, photoChecks: r.photo_checks, lastCheck: r.last_check }]));
  }

  async function ownRobot(req: Request, res: Response) {
    const { child } = req as CReq;
    const a = await store.getArtifact(Number(req.params.aid));
    const mission = a && a.kind === "robot" && a.child_id === child.id ? missionOf(a.content) : null;
    if (!a || !mission) {
      res.status(404).json({ error: "That robot isn't here." });
      return null;
    }
    return { a, mission };
  }

  /* ---------------- Saving a child's own block program / Code Lab workspace ----------------
   * A Code Blocks program is the child's: when they change it, the artifact changes (so it
   * survives a device switch and the Hub plays their version). A robot keeps the child's Code
   * Lab workspace inside its content under "lab". Both are whitelisted and screened. */
  async function saveLab(a: store.ArtifactRow, body: unknown): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
    const parsed = z.object({ program: z.unknown().optional(), state: z.unknown().optional() }).safeParse(body);
    if (!parsed.success) return { ok: false, status: 400, error: "Nothing to save." };
    if (a.kind === "blocks" && parsed.data.program !== undefined) {
      const current = (() => {
        try {
          return JSON.parse(a.content);
        } catch {
          return {};
        }
      })();
      const cleaned = cleanSnapProgram({ ...current, ...(parsed.data.program as object), levels: current.levels, challenge: current.challenge }, a.title);
      if (!cleaned) return { ok: false, status: 400, error: "That program has no blocks to run." };
      const screen = await screenInput(snapProgramText(cleaned));
      if (!screen.ok) return { ok: false, status: 400, error: screen.kidMessage };
      await store.updateArtifactContent(a.id, JSON.stringify(cleaned), cleaned.about || a.summary);
      return { ok: true };
    }
    if (a.kind === "robot" && parsed.data.state !== undefined) {
      const raw = JSON.stringify(parsed.data.state);
      if (raw.length > 120_000) return { ok: false, status: 413, error: "That program is too big to save." };
      let current: Record<string, unknown>;
      try {
        current = JSON.parse(a.content);
      } catch {
        return { ok: false, status: 400, error: "This robot can't be saved to." };
      }
      await store.updateArtifactContent(a.id, JSON.stringify({ ...current, lab: parsed.data.state }), a.summary);
      return { ok: true };
    }
    return { ok: false, status: 400, error: "Nothing to save here." };
  }

  app.put(
    `${base}/child/artifacts/:aid/lab`,
    requireChild,
    wrap(async (req, res) => {
      const { child } = req as CReq;
      if (!allow(`lab:${child.id}`, 60)) return void res.status(429).json({ error: "Saving a lot! Wait a moment." });
      const a = await store.getArtifact(Number(req.params.aid));
      if (!a || a.child_id !== child.id || (a.kind !== "blocks" && a.kind !== "robot")) return void res.status(404).json({ error: "That piece isn't yours." });
      const r = await saveLab(a, req.body);
      if (!r.ok) return void res.status(r.status).json({ error: r.error });
      res.json({ ok: true });
    }),
  );

  app.put(
    `${base}/hub/artifacts/:aid/lab`,
    requireRunClasses,
    wrap(async (req, res) => {
      const a = await hubVisible(req, Number(req.params.aid));
      if (!a || (a.kind !== "blocks" && a.kind !== "robot")) return void res.status(404).json({ error: "Not found." });
      const r = await saveLab(a, req.body);
      if (!r.ok) return void res.status(r.status).json({ error: r.error });
      res.json({ ok: true });
    }),
  );

  app.get(
    `${base}/child/robots/:aid/progress`,
    requireChild,
    wrap(async (req, res) => {
      const own = await ownRobot(req, res);
      if (!own) return;
      res.json({ steps: stepMap(await store.listRobotProgress(own.a.id)), total: missionStepIds(own.mission).length });
    }),
  );

  app.post(
    `${base}/child/robots/:aid/progress`,
    requireChild,
    wrap(async (req, res) => {
      const { child, klass } = req as CReq;
      if (!allow(`robotstep:${child.id}`, 60)) return void res.status(429).json({ error: "Whoa, fast fingers! Wait a moment." });
      const own = await ownRobot(req, res);
      if (!own) return;
      const body = z.object({ stepId: z.string().max(8), action: z.enum(["done", "undo", "hint", "reveal", "stuck"]) }).safeParse(req.body);
      if (!body.success || !missionStepIds(own.mission).includes(body.data.stepId)) return void res.status(400).json({ error: "Pick a step." });
      const { stepId, action } = body.data;
      const step = applyStepAction(await store.getRobotStep(own.a.id, stepId), stepId, action);
      if (!step.ok) return void res.status(400).json({ error: step.error });
      await store.saveRobotStep(own.a.id, child.id, stepId, step.next);
      await store.audit(klass.id, "child", child.id, "robot_step", { artifactId: own.a.id, stepId, action });
      const steps = stepMap(await store.listRobotProgress(own.a.id));
      const total = missionStepIds(own.mission).length;
      publish(klass.id, { type: "coach", robot: robotSummaryOf(child.id, own.a.id, own.a.title, steps, total) });
      res.json({ steps, total });
    }),
  );

  /* 📸 Check my build: one photo of one build step, screened like every
   * picture in the Studio, looked at once and never stored or logged. Only
   * the words of the verdict are kept, on the step. */
  app.post(
    `${base}/child/robots/:aid/check`,
    requireChild,
    wrap(async (req, res) => {
      const { child, klass } = req as CReq;
      if (!allow(`robotphoto:${child.id}`, 4)) return void res.status(429).json({ error: "One picture at a time! Wait a moment and try again." });
      const own = await ownRobot(req, res);
      if (!own) return;
      const stepId = String(req.body?.stepId ?? "");
      if (!/^b\d{1,2}$/.test(stepId) || !missionStepIds(own.mission).includes(stepId)) return void res.status(400).json({ error: "Pictures are for build steps." });
      const photo = String(req.body?.photo ?? "");
      const m = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(photo);
      if (!m || photo.length > 6_000_000) return void res.status(400).json({ error: "That picture didn't work. Try taking it again." });
      const prev = await store.getRobotStep(own.a.id, stepId);
      if ((prev?.photo_checks ?? 0) >= aikConfig.robotPhotoChecksPerStep) {
        return void res.status(429).json({ error: "That's a lot of pictures for one step! Ask your facilitator to take a look." });
      }
      if (isContentSafetyConfigured()) {
        const flags = await contentSafetyImage(m[2]).catch(() => [{ layer: "system" as const, category: "content_safety_unavailable" }]);
        if (flags.length) {
          await store.audit(klass.id, "child", child.id, "photo_blocked", { artifactId: own.a.id, stepId });
          return void res.json({ verdict: { looksRight: null, message: "That picture can't be used. Take one of just your robot." } });
        }
      } else if (aikConfig.contentSafety.required) {
        return void res.status(503).json({ error: "Picture checking isn't available right now. Check it with your eyes!" });
      }
      const step = await robotCoachStep({ child_id: child.id, class_id: klass.id }, { robotId: own.a.id, stepId });
      if (!step) return void res.status(404).json({ error: "That step isn't here." });
      const verdict = await checkBuildPhoto(step, photo);
      const next = { done: prev?.done ?? false, hints: prev?.hints ?? 0, revealed: prev?.revealed ?? false, stuck: prev?.stuck ?? false, photo_checks: (prev?.photo_checks ?? 0) + 1, last_check: verdict.message.slice(0, 200) };
      await store.saveRobotStep(own.a.id, child.id, stepId, next);
      await store.audit(klass.id, "child", child.id, "robot_photo_check", { artifactId: own.a.id, stepId, looksRight: verdict.looksRight });
      res.json({ verdict });
    }),
  );

  function robotSummaryOf(childId: number, artifactId: number, title: string, steps: ReturnType<typeof stepMap>, total: number): RobotSummary {
    const all = Object.values(steps);
    return {
      childId,
      artifactId,
      title,
      done: all.filter((s) => s.done).length,
      total,
      hints: all.reduce((n, s) => n + s.hints, 0),
      stuck: all.some((s) => s.stuck && !s.done),
      updatedAt: new Date().toISOString(),
    };
  }

  /** Each child's latest robot mission in a class, for the roster. */
  async function classRobotSummaries(classId: number): Promise<RobotSummary[]> {
    const out: RobotSummary[] = [];
    for (const r of await store.classRobotProgress(classId)) {
      const a = await store.getArtifact(r.artifact_id);
      const mission = a ? missionOf(a.content) : null;
      if (!mission) continue;
      out.push({ childId: r.child_id, artifactId: r.artifact_id, title: r.title, done: r.done, total: missionStepIds(mission).length, hints: r.hints, stuck: r.stuck, updatedAt: r.updated_at });
    }
    return out;
  }

  /** A facilitator (or staff) looking at one robot: where its maker is, step by step. */
  app.get(
    `${base}/facilitator/robots/:aid/progress`,
    requireFacilitator,
    wrap(async (req, res) => {
      const f = (req as FReq).facilitator;
      const a = await store.getArtifact(Number(req.params.aid));
      const klass = a ? await store.getClass(a.class_id) : null;
      const mission = a?.kind === "robot" ? missionOf(a.content) : null;
      if (!a || !klass || !mission || !(await store.canManageClass(f, klass))) return void res.status(404).json({ error: "Not found." });
      res.json({ steps: stepMap(await store.listRobotProgress(a.id)), total: missionStepIds(mission).length });
    }),
  );

  /* ---------------- Read aloud (ElevenLabs TTS of an approved text artifact) ---------------- */

  /** A voice from the request body, checked against the catalog. Unknown or missing = the house voice. */
  async function pickedVoice(v: any): Promise<{ provider: "elevenlabs" | "azure"; id: string; name: string } | null> {
    if (!v?.provider || !v?.id) return null;
    const found = await findVoice(String(v.provider), String(v.id));
    return found ? { provider: found.provider, id: found.id, name: found.name } : null;
  }

  /* ------------------------------------------------------------------ *
   * The Hero Guide: the child's own hero walks them through the Studio.
   * Every line is server-authored (guide.ts); the child's nickname and the
   * hero's name are the only words dropped in. See GuideBar on the client.
   * ------------------------------------------------------------------ */

  /** A media ref as something the browser can load: a data URI as is, a blob through the artifact media route. */
  function guideMedia(artifactId: number, ref: unknown): string | null {
    if (typeof ref !== "string") return null;
    if (ref.startsWith("data:")) return ref;
    const m = /^aik:\/\/(r\d+)\/([a-z0-9_-]+\.[a-z0-9]+)$/i.exec(ref);
    return m ? `${base}/artifacts/${artifactId}/media/${m[1]}/${m[2]}` : null;
  }

  /** The child's heroes (approved, latest version each), with portrait links and voices. */
  async function guideHeroes(childId: number) {
    const rows = (await store.listPortfolio(childId)).filter((a) => a.kind === "hero" && a.approved);
    const out: { artifactId: number; name: string; portrait: string | null; voice: { provider: "elevenlabs" | "azure"; id: string; name?: string } | null }[] = [];
    for (const r of rows.slice(0, 12)) {
      const a = await store.getArtifact(r.id);
      const h = a ? parseHero(a.content) : null;
      if (!h) continue;
      out.push({ artifactId: r.id, name: h.name, portrait: guideMedia(r.id, h.portrait), voice: usableVoice(h.voice ?? null) });
    }
    return out;
  }

  app.get(
    `${base}/child/guide`,
    requireChild,
    wrap(async (req, res) => {
      const { child, klass } = req as CReq;
      const heroes = await guideHeroes(child.id);
      const songs = (await store.listPortfolio(child.id)).filter((a) => a.kind === "audio" && a.approved && a.mime === "audio/mpeg");
      let tune: { artifactId: number; title: string; src: string } | null = null;
      for (const sRow of songs.slice(0, 3)) {
        const a = await store.getArtifact(sRow.id);
        const src = a ? guideMedia(a.id, a.content) : null;
        if (src) {
          tune = { artifactId: sRow.id, title: a!.title, src };
          break;
        }
      }
      const voices = isTtsConfigured() ? (await listVoices()).voices : [];
      res.json({
        steps: GUIDE_STEPS,
        heroes,
        tune,
        voices,
        ttsReady: isTtsConfigured(),
        micAllowed: klass.mic_enabled !== false,
      });
    }),
  );

  const guideLineSchema = z.union([
    z.object({ kind: z.literal("step"), id: z.enum(["hello", "remix", "changes", "hub", "front"]) }),
    z.object({ kind: z.literal("reply"), id: z.enum(["arcade", "lounge", "gallery", "unsure"]) }),
    z.object({ kind: z.literal("preview") }),
  ]);

  /** One spoken line, in the hero's voice or a picked one. Returns the words too, for the caption. */
  app.post(
    `${base}/child/guide/say`,
    requireChild,
    wrap(async (req, res) => {
      const { child } = req as CReq;
      const body = z
        .object({ line: guideLineSchema, heroId: z.number().int().positive().optional(), heroName: z.string().max(40).optional(), voice: z.any().optional() })
        .safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "That's not a line I know." });
      if (!allow(`guide:${child.id}`, 12)) return void res.status(429).json({ error: "Give your guide a second to catch its breath!" });

      // The hero's name comes from the hero itself when one is named; a plain name only for the Studio Buddy.
      let heroName = sayable(body.data.heroName ?? "", "Buddy");
      let heroVoice: { provider: "elevenlabs" | "azure"; id: string; name?: string } | null = null;
      if (body.data.heroId) {
        const a = await store.getArtifact(body.data.heroId);
        const h = a && a.child_id === child.id && a.approved ? parseHero(a.content) : null;
        if (!h) return void res.status(404).json({ error: "That hero isn't yours to borrow." });
        heroName = sayable(h.name, "Buddy");
        heroVoice = usableVoice(h.voice ?? null);
      }
      const text = lineText(body.data.line as GuideLine, child.nickname, heroName);
      if (!text) return void res.status(400).json({ error: "That's not a line I know." });
      if (!isTtsConfigured()) return void res.json({ text, audio: null, mime: null });

      const voice = (await pickedVoice(body.data.voice)) ?? heroVoice;
      const audio = await sayCached(text, voice);
      if (body.data.line.kind === "step" && body.data.line.id === "hello") {
        await store.audit(child.class_id, "child", child.id, "guide_started", { heroId: body.data.heroId ?? null, voice: voice?.id ?? "house" });
      }
      res.json({ text, audio: audio.base64, mime: audio.mime });
    }),
  );

  /** What the child said at the Hub front: which room did they ask for? */
  app.post(
    `${base}/child/guide/hear`,
    requireChild,
    wrap(async (req, res) => {
      const { child } = req as CReq;
      const text = String(req.body?.text ?? "").slice(0, 200);
      const room = hearRoom(text);
      await store.audit(child.class_id, "child", child.id, "guide_room", { room, heard: text.length > 0 });
      res.json({ room });
    }),
  );

  /** Voices a child can pick for "Read it to me". Names and descriptions only. */
  app.get(
    `${base}/child/voices`,
    requireChild,
    wrap(async (_req, res) => {
      if (!isTtsConfigured()) return void res.json({ voices: [] });
      const { voices } = await listVoices();
      res.json({ voices });
    }),
  );

  app.post(
    `${base}/child/artifacts/:aid/speak`,
    requireChild,
    wrap(async (req, res) => {
      const { child } = req as CReq;
      if (!isTtsConfigured()) return void res.status(503).json({ error: "Read-aloud isn't switched on for this class." });
      if (!allow(`tts:${child.id}`, 4)) return void res.status(429).json({ error: "Give the reader a moment to breathe!" });
      const a = await store.getArtifact(Number(req.params.aid));
      if (!a || a.child_id !== child.id || !a.approved) return void res.status(404).json({ error: "Not found." });
      let text = "";
      try {
        const j = JSON.parse(a.content);
        if (a.kind === "story") text = j.format === "book" ? bookNarrationText(j as Book) : [j.title, ...(j.panels ?? []).map((p: any) => `${p.narration} ${p.dialogue}`)].join(". ");
        else if (a.kind === "quest") text = [j.title, ...(j.items ?? []).map((i: any) => i.text)].join(". ");
        else if (a.kind === "lingo") text = [j.title, j.kidDefinition, ...(j.pages ?? []).map((p: any) => p.text)].join(". ");
        else if (a.kind === "robot") text = [j.name, j.job, ...(j.steps ?? [])].join(". ");
        else if (a.kind === "chat") text = (j.turns ?? []).slice(-1).map((t: any) => t.text).join(" ");
      } catch {
        text = a.summary ?? "";
      }
      if (!text) return void res.status(400).json({ error: "Nothing to read here." });
      const audio = await speak(text, await pickedVoice(req.body?.voice));
      await store.audit(a.class_id, "child", child.id, "read_aloud", { artifactId: a.id });
      res.json({ audio: audio.base64, mime: audio.mime });
    }),
  );


  /* ================================================================== *
   * The Hub — /aiforkids/hub
   *
   * One signed-in place where Humanity + AI staff do their own AI work and
   * see every project. It runs on the same screened pipeline as the kids'
   * Studio: a workspace is just a class row with no children, so Content
   * Safety, prompt shields, output screening and the audit log all apply.
   * What differs is the limits — no ticket meter, every module unlocked,
   * and media approved on arrival because the adult here is the approver.
   * ================================================================== */

  /** The facilitator's own workspace, created on first visit. */
  async function workspaceFor(req: Request): Promise<store.ClassRow> {
    const f = (req as FReq).facilitator;
    return store.ensureWorkspace(f.id, f.display_name);
  }

  app.get(
    `${base}/hub`,
    requireFacilitator,
    wrap(async (req, res) => {
      const f = (req as FReq).facilitator;
      const workspace = await workspaceFor(req);
      const [projects, recent, classes] = await Promise.all([
        store.listProjects(f.id),
        store.listWorkspaceArtifacts(workspace.id, null, 24),
        store.listClasses(f.id, f.is_admin),
      ]);
      res.json({
        facilitator: publicFacilitator(f),
        workspaceId: workspace.id,
        capabilities: capabilitySummary(),
        tools: publicModes(),
        projects,
        recent,
        classes: classes.map(toPublicClass),
      });
    }),
  );

  app.post(
    `${base}/hub/projects`,
    requireFacilitator,
    wrap(async (req, res) => {
      const f = (req as FReq).facilitator;
      const body = z
        .object({
          name: z.string().trim().min(1).max(80),
          summary: z.string().trim().max(400).optional(),
          kind: z.enum(["org", "program", "class"]).optional(),
          week: z.number().int().min(1).max(8).nullable().optional(),
        })
        .safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "Give the project a name." });
      const workspace = await workspaceFor(req);
      const project = await store.createProject({
        facilitatorId: f.id,
        classId: workspace.id,
        name: body.data.name,
        summary: body.data.summary ?? "",
        kind: body.data.kind ?? "org",
        week: body.data.week ?? null,
      });
      await store.audit(workspace.id, "facilitator", f.id, "project_created", { projectId: project.id, name: project.name });
      res.json({ project });
    }),
  );

  /** A project the signed-in facilitator owns. */
  async function ownedProject(req: Request, res: Response): Promise<store.ProjectRow | null> {
    const f = (req as FReq).facilitator;
    const id = Number(req.params.pid);
    const p = Number.isInteger(id) ? await store.getProject(id) : null;
    if (!p || (p.facilitator_id !== f.id && !f.is_admin)) {
      res.status(404).json({ error: "Project not found." });
      return null;
    }
    return p;
  }

  app.get(
    `${base}/hub/projects/:pid`,
    requireFacilitator,
    wrap(async (req, res) => {
      const p = await ownedProject(req, res);
      if (!p) return;
      const workspace = await workspaceFor(req);
      res.json({ project: p, artifacts: await store.listWorkspaceArtifacts(workspace.id, p.id, 100) });
    }),
  );

  app.patch(
    `${base}/hub/projects/:pid`,
    requireFacilitator,
    wrap(async (req, res) => {
      const p = await ownedProject(req, res);
      if (!p) return;
      const body = z
        .object({
          name: z.string().trim().min(1).max(80).optional(),
          summary: z.string().trim().max(400).optional(),
          archived: z.boolean().optional(),
        })
        .safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "That change didn't look right." });
      res.json({ project: await store.updateProject(p.id, body.data) });
    }),
  );

  app.delete(
    `${base}/hub/projects/:pid`,
    requireFacilitator,
    wrap(async (req, res) => {
      const f = (req as FReq).facilitator;
      const p = await ownedProject(req, res);
      if (!p) return;
      await store.deleteProject(p.id);
      await store.audit(p.class_id, "facilitator", f.id, "project_deleted", { projectId: p.id, name: p.name });
      res.json({ ok: true });
    }),
  );

  /** File a finished piece of work under a project (or clear it). */
  app.patch(
    `${base}/hub/artifacts/:aid/project`,
    requireFacilitator,
    wrap(async (req, res) => {
      const f = (req as FReq).facilitator;
      const workspace = await workspaceFor(req);
      const a = await store.getArtifact(Number(req.params.aid));
      if (!a || a.class_id !== workspace.id) return void res.status(404).json({ error: "Not found." });
      const projectId = req.body?.projectId === null ? null : Number(req.body?.projectId);
      if (projectId !== null) {
        const p = await store.getProject(projectId);
        if (!p || (p.facilitator_id !== f.id && !f.is_admin)) return void res.status(404).json({ error: "Project not found." });
      }
      await store.setArtifactProject(a.id, projectId);
      res.json({ ok: true });
    }),
  );

  /** Run any tool. Same pipeline, same screening, adult-sized limits. */
  app.post(
    `${base}/hub/requests`,
    requireFacilitator,
    wrap(async (req, res) => {
      const f = (req as FReq).facilitator;
      if (!allow(`hreq:${f.id}`, 30)) return void res.status(429).json({ error: "Slow down a moment and try again." });
      const body = z
        .object({
          mode: z.enum(["game", "blocks", "story", "prompt", "music", "quest", "video", "robot", "homework", "language", "lingo", "agent", "advanced"]),
          kind: z.enum(["create", "change", "chat"]),
          projectArtifactId: z.number().int().optional(),
          projectId: z.number().int().nullable().optional(),
          quality: z.enum(["fast", "studio"]).optional(),
          remixFrom: z.number().int().optional(),
          input: z.record(z.any()),
          // A picture the person is asking about, as a data URI. Screened here,
          // used once, never written anywhere. ~6MB of base64 is roughly a 4MB photo.
          photo: z.string().max(6_000_000).optional(),
        })
        .safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "That request didn't look right." });
      const mode = getMode(body.data.mode);
      if (!mode) return void res.status(400).json({ error: "Unknown tool." });

      const workspace = await workspaceFor(req);
      if (body.data.kind === "change" || (body.data.kind === "chat" && body.data.projectArtifactId)) {
        const a = body.data.projectArtifactId ? await store.getArtifact(body.data.projectArtifactId) : null;
        if (!a || a.class_id !== workspace.id) return void res.status(404).json({ error: "Pick one of your own pieces." });
      }

      const cap = aikConfig.staffFieldChars;
      const input: Record<string, string> = {};
      if (body.data.kind === "change") input.change = String(body.data.input.change ?? "").slice(0, cap);
      else if (body.data.kind === "chat") {
        input.message = String(body.data.input.message ?? "").slice(0, aikConfig.staffChatChars);
        // Code Blocks / Code Lab in the Hub: the blocks on screen go with the question, as in the Studio.
        if ((mode.id === "blocks" || mode.id === "robot") && typeof body.data.input.program === "string") input.program = body.data.input.program.slice(0, 6000);
      } else for (const fd of mode.createFields) if (body.data.input[fd.key] !== undefined) input[fd.key] = String(body.data.input[fd.key]).slice(0, cap);
      if (body.data.kind === "create" && body.data.remixFrom) {
        const src = await hubVisible(req, body.data.remixFrom);
        if (!src || !src.approved || src.kind === "chat") return void res.status(404).json({ error: "That piece isn't available to remix." });
        input[REMIX_FROM_KEY] = String(src.id);
      }
      if (body.data.projectId) {
        const p = await store.getProject(body.data.projectId);
        if (p && (p.facilitator_id === f.id || f.is_admin)) input[PROJECT_KEY] = String(p.id);
      }

      const request = await store.createRequest({
        classId: workspace.id,
        childId: null,
        mode: body.data.mode,
        kind: body.data.kind,
        projectArtifactId: body.data.projectArtifactId ?? null,
        input,
        // The Hub defaults to the full pipeline; a change request stays fast
        // so iterating on something you already have remains quick.
        quality: body.data.quality ?? (body.data.kind === "create" ? "studio" : "fast"),
      });
      await store.audit(workspace.id, "facilitator", f.id, "hub_request", { requestId: request.id, mode: body.data.mode, kind: body.data.kind });

      /*
       * A photo goes through the same image screening as anything the Studio
       * generates, before a model ever sees it, and is stashed in memory rather
       * than stored. If screening refuses it we stop here: the request is
       * finished as blocked, and nothing is generated from the picture.
       */
      if (body.data.photo) {
        const m = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(body.data.photo);
        if (!m) return void res.status(400).json({ error: "That photo didn't look like a picture we can read." });
        if (isContentSafetyConfigured()) {
          const imgFlags = await contentSafetyImage(m[2]).catch(() => [{ layer: "system" as const, category: "content_safety_unavailable" }]);
          if (imgFlags.length) {
            await store.finishRequest(request.id, { status: "blocked", message: KID_MESSAGES.unsafe, flags: imgFlags });
            await store.audit(workspace.id, "facilitator", f.id, "photo_blocked", { requestId: request.id });
            return void res.json({ request: toPublicRequest({ ...request, status: "blocked" }), projectId: body.data.projectId ?? null });
          }
        } else if (aikConfig.contentSafety.required) {
          return void res.status(503).json({ error: "Photo screening isn't available right now." });
        }
        stashPhoto(request.id, body.data.photo);
      }

      void runRequest(request.id);
      res.json({ request: toPublicRequest(request), projectId: body.data.projectId ?? null });
    }),
  );

  app.get(
    `${base}/hub/requests/:rid`,
    requireFacilitator,
    wrap(async (req, res) => {
      const workspace = await workspaceFor(req);
      const r = await store.getRequest(Number(req.params.rid));
      if (!r || r.class_id !== workspace.id) return void res.status(404).json({ error: "Not found." });
      res.json({ request: toPublicRequest(r) });
    }),
  );

  app.post(
    `${base}/hub/artifacts/:aid/speak`,
    requireFacilitator,
    wrap(async (req, res) => {
      if (!isTtsConfigured()) return void res.status(503).json({ error: "Read-aloud isn't configured." });
      const workspace = await workspaceFor(req);
      const a = await store.getArtifact(Number(req.params.aid));
      if (!a || a.class_id !== workspace.id) return void res.status(404).json({ error: "Not found." });
      const text = a.summary || a.title;
      const audio = await speak(text, await pickedVoice(req.body?.voice));
      res.json({ audio: audio.base64, mime: audio.mime });
    }),
  );

  /* ---------------- Remix workflow (Hub) ---------------- */

  /** An artifact the signed-in facilitator may open: their workspace or a class they run. */
  async function hubVisible(req: Request, id: number): Promise<store.ArtifactRow | null> {
    const f = (req as FReq).facilitator;
    const a = Number.isInteger(id) ? await store.getArtifact(id) : null;
    if (!a) return null;
    const klass = await store.getClass(a.class_id);
    return klass && (await store.canManageClass(f, klass)) ? a : null;
  }

  async function hubClassIds(req: Request): Promise<number[]> {
    const f = (req as FReq).facilitator;
    const workspace = await workspaceFor(req);
    const classes = await store.listClasses(f.id, false);
    return [workspace.id, ...classes.filter((c) => c.id !== workspace.id).map((c) => c.id)];
  }

  function libraryItem(a: store.LibraryRow) {
    return {
      id: a.id,
      classId: a.class_id,
      childId: a.child_id,
      kind: a.kind,
      title: a.title,
      summary: a.summary,
      approved: a.approved,
      published: a.published,
      version: a.version,
      projectId: a.project_id ?? null,
      projectName: a.project_name,
      remixOf: a.remix_of ?? null,
      remixTitle: a.remix_title,
      className: a.class_kind === "workspace" ? "My workspace" : a.class_name,
      maker: a.child_id ? `${a.avatar ?? ""} ${a.nickname ?? "a child"}`.trim() : "You",
      createdAt: a.created_at,
      hero: a.kind === "hero" ? parseHero(a.content) : null,
      files: a.approved ? filesOf(a) : [],
    };
  }

  /* Every file you can open, in one place. */
  app.get(
    `${base}/hub/library`,
    requireFacilitator,
    wrap(async (req, res) => {
      const pid = req.query.projectId ? Number(req.query.projectId) : null;
      const items = await store.listLibrary(await hubClassIds(req), { projectId: Number.isInteger(pid) ? pid : null, limit: 300 });
      res.setHeader("Cache-Control", "private, no-store");
      res.json({ items: items.map(libraryItem) });
    }),
  );

  app.get(
    `${base}/hub/voices`,
    requireFacilitator,
    wrap(async (_req, res) => {
      res.json({ ...(await listVoices()), styles: HERO_STYLES });
    }),
  );

  /* Create a hero, or a new version of one (new look, new voice). Runs in the
   * background like any tool; poll /hub/requests/:rid. */
  app.post(
    `${base}/hub/heroes`,
    requireFacilitator,
    wrap(async (req, res) => {
      const f = (req as FReq).facilitator;
      if (!allow(`hero:${f.id}`, 10)) return void res.status(429).json({ error: "Slow down a moment and try again." });
      const v = validateHero(req.body);
      if (!v.ok) return void res.status(400).json({ error: v.error });
      const workspace = await workspaceFor(req);
      let previous: store.ArtifactRow | null = null;
      if (req.body?.heroId) {
        previous = await hubVisible(req, Number(req.body.heroId));
        if (!previous || previous.kind !== "hero" || previous.class_id !== workspace.id) return void res.status(404).json({ error: "Hero not found." });
      }
      let voice = null;
      if (req.body?.voice?.provider && req.body?.voice?.id) {
        const found = await findVoice(String(req.body.voice.provider), String(req.body.voice.id));
        if (!found) return void res.status(400).json({ error: "That voice isn't available. Pick another one." });
        voice = { provider: found.provider, id: found.id, name: found.name };
      }
      let projectId: number | null = null;
      if (req.body?.projectId) {
        const p = await store.getProject(Number(req.body.projectId));
        if (p && (p.facilitator_id === f.id || f.is_admin)) projectId = p.id;
      }
      projectId = projectId ?? previous?.project_id ?? null;
      const request = await store.createRequest({
        classId: workspace.id,
        childId: null,
        mode: "prompt",
        kind: previous ? "change" : "create",
        projectArtifactId: previous?.id ?? null,
        // "what"/"where"/"mood" are Prompt Craft's fields, so the class feed shows the hero sensibly.
        input: previous
          ? { change: `Hero ${v.hero.name}: new look or voice${voice?.name ? ` (${voice.name})` : ""}` }
          : { what: `Hero: ${v.hero.name}, ${v.hero.look}`, mood: v.hero.personality, style: v.hero.style, voice: voice?.name ?? "" },
      });
      await store.audit(workspace.id, "facilitator", f.id, previous ? "hero_updated" : "hero_created", { requestId: request.id, name: v.hero.name });
      void runHeroJob({ requestId: request.id, classId: workspace.id, projectId, input: v.hero, voice, previous });
      res.json({ request: toPublicRequest(request) });
    }),
  );

  /* Fill another tool's form from a piece, ready to edit. */
  app.post(
    `${base}/hub/remix/suggest`,
    requireFacilitator,
    wrap(async (req, res) => {
      const f = (req as FReq).facilitator;
      if (!allow(`rsug:${f.id}`, 20)) return void res.status(429).json({ error: "Slow down a moment and try again." });
      const body = z.object({ artifactId: z.number().int(), mode: z.enum(["game", "blocks", "story", "language", "prompt", "music", "quest", "video", "robot", "lingo", "agent"]) }).safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "Pick a piece and a tool." });
      const src = await hubVisible(req, body.data.artifactId);
      if (!src || !src.approved) return void res.status(404).json({ error: "That piece isn't available to remix." });
      const mode = getMode(body.data.mode)!;
      const { values, ai } = await suggestValues(src, mode, { staff: true });
      res.json({ source: { id: src.id, title: src.title, kind: src.kind }, mode: mode.id, values, ai });
    }),
  );

  /* "Generate ideas": next things to make from a piece. */
  app.post(
    `${base}/hub/remix/ideas`,
    requireFacilitator,
    wrap(async (req, res) => {
      const f = (req as FReq).facilitator;
      if (!allow(`ridea:${f.id}`, 10)) return void res.status(429).json({ error: "Slow down a moment and try again." });
      const id = Number(req.body?.artifactId);
      const src = await hubVisible(req, id);
      if (!src || !src.approved) return void res.status(404).json({ error: "That piece isn't available." });
      const tools = REMIX_TOOLS.filter((t) => t !== (src.kind === "audio" ? "music" : src.kind === "image" ? "prompt" : src.kind === "video" ? "video" : src.kind));
      try {
        const ideas = await generateIdeas(src, tools);
        res.json({ source: { id: src.id, title: src.title, kind: src.kind }, ideas });
      } catch (err) {
        logger.warn({ err: String((err as Error)?.message ?? err).slice(0, 200) }, "[aik] ideas failed");
        res.status(503).json({ error: "Couldn't come up with ideas right now. Try again in a moment." });
      }
    }),
  );

  /* Save the project and send it: to the participant, copying the facilitator and the org. */
  app.post(
    `${base}/hub/projects/:pid/send`,
    requireFacilitator,
    wrap(async (req, res) => {
      const f = (req as FReq).facilitator;
      const project = await ownedProject(req, res);
      if (!project) return;
      if (!allow(`psend:${f.id}`, 5)) return void res.status(429).json({ error: "Slow down a moment and try again." });
      const body = z
        .object({
          participantName: z.string().trim().max(80).optional(),
          participantEmail: z.string().trim().email().max(200),
          note: z.string().trim().max(1000).optional(),
          send: z.boolean().optional(),
        })
        .safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "Enter the participant's email address." });
      const saved = await store.setProjectParticipant(project.id, { name: body.data.participantName || null, email: body.data.participantEmail, sent: false });
      if (body.data.send === false) return void res.json({ project: saved, sent: false, saved: true });

      const items = (await store.listLibrary(await hubClassIds(req), { projectId: project.id, limit: 100 })).filter((a) => a.approved);
      if (!items.length) return void res.status(400).json({ error: "This project has nothing in it yet. Make something first." });

      // Attach the real files, biggest last, within the size budget; list the rest.
      const pieces: ProjectPiece[] = [];
      const attachments: ProjectAttachment[] = [];
      let budget = aikConfig.projectAttachBytes;
      const safe = (t: string) => t.replace(/[^a-z0-9 _-]/gi, "").trim().slice(0, 50) || "piece";
      const byId = new Map(items.map((a) => [a.id, a.title]));
      for (const a of items) {
        const piece: ProjectPiece = { title: a.title, kind: kindName(a.kind), description: representation(a, 400).replace(/\n/g, " · "), madeFrom: a.remix_title ?? (a.remix_of ? byId.get(a.remix_of) ?? null : null), attached: [], tooBig: [] };
        const full = a.kind === "game" || a.kind === "site" ? await store.getArtifact(a.id) : a;
        const files: { name: string; bytes: Buffer; type: string } [] = [];
        try {
          if ((a.kind === "game" || a.kind === "site") && full) files.push({ name: `${safe(a.title)}.html`, bytes: Buffer.from(full.content), type: "text/html" });
          else if (a.kind === "story") {
            const book = JSON.parse(a.content);
            if (book?.format === "book") files.push({ name: `${safe(a.title)}.pdf`, bytes: Buffer.from(await renderBookPdf(book)), type: "application/pdf" });
          } else if (a.kind === "video") {
            const m = JSON.parse(a.content);
            const got = m?.movie ? await getMedia(m.movie) : null;
            if (got) files.push({ name: `${safe(a.title)}.mp4`, bytes: got.bytes, type: got.mime });
          } else if ((a.kind === "audio" || a.kind === "image") && a.content) {
            const got = await getMedia(a.content);
            if (got) files.push({ name: `${safe(a.title)}.${a.kind === "audio" ? "mp3" : got.mime.includes("jpeg") ? "jpg" : "png"}`, bytes: got.bytes, type: got.mime });
          } else if (a.kind === "hero") {
            const h = parseHero(a.content);
            const pic = h?.portrait ? await getMedia(h.portrait) : null;
            if (pic) files.push({ name: `${safe(a.title)}-portrait.${pic.mime.includes("jpeg") ? "jpg" : "png"}`, bytes: pic.bytes, type: pic.mime });
            const vox = h?.sample ? await getMedia(h.sample) : null;
            if (vox) files.push({ name: `${safe(a.title)}-voice.mp3`, bytes: vox.bytes, type: vox.mime });
          }
        } catch (err) {
          logger.warn({ err: String((err as Error)?.message ?? err).slice(0, 160), artifactId: a.id }, "[aik] project file could not be read");
        }
        if (a.kind !== "game" && a.kind !== "site") files.push({ name: `${safe(a.title)}-words.txt`, bytes: Buffer.from(representation(a)), type: "text/plain" });
        for (const file of files) {
          if (file.bytes.length <= budget) {
            attachments.push({ filename: file.name, content: file.bytes, contentType: file.type });
            budget -= file.bytes.length;
            piece.attached.push(file.name);
          } else piece.tooBig.push(file.name);
        }
        pieces.push(piece);
      }
      const to = body.data.participantEmail;
      const cc = Array.from(new Set([f.email, ...aikConfig.projectCc].map((x) => x.toLowerCase()))).filter((x) => x && x !== to.toLowerCase());
      const result = await sendProjectEmail({
        to,
        cc,
        replyTo: f.email,
        participantName: body.data.participantName || null,
        facilitatorName: f.display_name || "your facilitator",
        projectName: project.name,
        note: body.data.note ?? "",
        pieces,
        attachments,
        hubUrl: `${aikConfig.publicUrl}/aiforkids/hub`,
      });
      const after = result.sent ? await store.setProjectParticipant(project.id, { name: body.data.participantName || null, email: to, sent: true }) : saved;
      await store.audit(project.class_id ?? (await workspaceFor(req)).id, "facilitator", f.id, result.sent ? "project_sent" : "project_send_failed", { projectId: project.id, to, cc, files: attachments.length });
      res.json({ project: after, sent: result.sent, reason: result.reason ?? null, to, cc, attached: attachments.length, pieces: pieces.length });
    }),
  );

  /* ---------------- Artifact content (child in class, or owning facilitator) ---------------- */

  /**
   * Who may see an artifact: its own child, any child in the class once it
   * is approved and published, or the facilitator who runs the class. One
   * answer for the JSON, the media files and the PDF, so the three can never
   * disagree.
   */
  async function artifactAccess(req: Request, res: Response): Promise<store.ArtifactRow | null> {
    const a = await store.getArtifact(Number(req.params.aid));
    if (!a) {
      res.status(404).json({ error: "Not found." });
      return null;
    }
    let allowed = false;
    const cs = req.session.aikChild;
    if (cs && Date.now() - cs.at <= aikConfig.childSessionMinutes * 60_000 && cs.classId === a.class_id) {
      allowed = a.child_id === cs.id || (a.published && a.approved);
    }
    const fs = req.session.aikFacilitator;
    if (!allowed && fs) {
      const f = await store.getFacilitator(fs.id);
      const klass = await store.getClass(a.class_id);
      allowed = Boolean(f && klass && (await store.canManageClass(f, klass)));
    }
    if (!allowed) {
      res.status(404).json({ error: "Not found." });
      return null;
    }
    if (!a.approved && !fs) {
      res.status(423).json({ error: "Waiting for your facilitator." });
      return null;
    }
    return a;
  }

  /* Read one page of a choose-your-own-adventure aloud: the page, then its
   * choices. Same voice as the picture books and movies (speak(): the house
   * ElevenLabs voice, or the reader's chosen one), and the same rule as
   * opening it: its maker, a classmate once it is in the Hub, or staff. */
  app.post(
    `${base}/artifacts/:aid/speak-page`,
    wrap(async (req, res) => {
      const a = await artifactAccess(req, res);
      if (!a) return;
      if (a.kind !== "adventure") return void res.status(400).json({ error: "Nothing to read here." });
      if (!isTtsConfigured()) return void res.status(503).json({ error: "Read-aloud isn't switched on right now." });
      const childId = req.session.aikChild?.id;
      const reader = childId ? `c${childId}` : `f${req.session.aikFacilitator?.id}`;
      if (!allow(`ttspage:${reader}`, 10)) return void res.status(429).json({ error: "Give the reader a moment to breathe!" });
      const text = adventurePageScript(a.content, String(req.body?.pageId ?? ""));
      if (!text) return void res.status(400).json({ error: "Nothing to read here." });
      const audio = await speak(text, await pickedVoice(req.body?.voice));
      await store.audit(a.class_id, childId ? "child" : "facilitator", childId ?? req.session.aikFacilitator?.id ?? null, "read_aloud", { artifactId: a.id, page: String(req.body?.pageId ?? "").slice(0, 40) });
      res.json({ audio: audio.base64, mime: audio.mime });
    }),
  );

  /* A picture, clip or recording that belongs to an artifact. Served only when
   * the artifact itself references that exact file, so a guessed name finds
   * nothing even inside the same class. */
  app.get(
    `${base}/artifacts/:aid/media/:dir/:file`,
    wrap(async (req, res) => {
      const a = await artifactAccess(req, res);
      if (!a) return;
      const name = `${req.params.dir}/${req.params.file}`;
      if (!referencedNames(a.content, a.summary).has(name)) return void res.status(404).json({ error: "Not found." });
      const m = await getMedia(`aik://${name}`);
      if (!m) return void res.status(404).json({ error: "Not found." });
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.setHeader("Content-Type", m.mime);
      res.setHeader("Accept-Ranges", "bytes");
      // Browsers scrub through a movie with Range requests; honour a single range.
      const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
      if (range && (range[1] || range[2])) {
        const total = m.bytes.length;
        let start = range[1] ? Number(range[1]) : Math.max(0, total - Number(range[2]));
        let end = range[1] && range[2] ? Math.min(Number(range[2]), total - 1) : total - 1;
        if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
          res.setHeader("Content-Range", `bytes */${total}`);
          return void res.status(416).end();
        }
        res.status(206);
        res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
        res.setHeader("Content-Length", String(end - start + 1));
        return void res.end(m.bytes.subarray(start, end + 1));
      }
      res.setHeader("Content-Length", String(m.bytes.length));
      res.end(m.bytes);
    }),
  );

  /* The finished thing as a file: a song, a movie or a picture to keep. */
  app.get(
    `${base}/artifacts/:aid/download`,
    wrap(async (req, res) => {
      const a = await artifactAccess(req, res);
      if (!a) return;
      const safeName = a.title.replace(/[^a-z0-9 _-]/gi, "").trim().slice(0, 60) || "my-project";
      // A game or a website is its own file: one HTML document that runs anywhere.
      if (a.kind === "game" || a.kind === "site") {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="${safeName}.html"`);
        res.setHeader("Cache-Control", "private, no-store");
        return void res.end(a.content);
      }
      if (a.kind === "story") return void res.redirect(302, `${base}/artifacts/${a.id}/book.pdf`);
      if (a.kind === "quest" || a.kind === "robot" || a.kind === "hero" || a.kind === "adventure" || a.kind === "blocks" || a.kind === "lingo" || a.kind === "agent") {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="${safeName}.json"`);
        res.setHeader("Cache-Control", "private, no-store");
        return void res.end(a.content);
      }
      let ref = a.content;
      let ext = a.mime.includes("mpeg") ? "mp3" : a.mime.includes("mp4") ? "mp4" : a.mime.includes("png") || a.mime.includes("jpeg") ? (a.mime.includes("jpeg") ? "jpg" : "png") : "bin";
      if (a.kind === "video" && a.mime === "application/json") {
        try {
          const j = JSON.parse(a.content);
          ref = j.movie || j.shots?.find((s: any) => s.clip)?.clip || "";
          ext = "mp4";
        } catch {
          ref = "";
        }
      }
      if (!ref || (!ref.startsWith("aik://") && !ref.startsWith("data:"))) return void res.status(404).json({ error: "Nothing to download yet." });
      const m = await getMedia(ref);
      if (!m) return void res.status(404).json({ error: "Not found." });
      res.setHeader("Content-Type", m.mime);
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}.${ext}"`);
      res.setHeader("Cache-Control", "private, no-store");
      res.end(m.bytes);
    }),
  );

  /* One file to keep, for any kind of piece: the game, the book as a PDF, the
   * movie, the song, the picture, a printable sheet, a transcript (export.ts). */
  app.get(
    `${base}/artifacts/:aid/export`,
    wrap(async (req, res) => {
      const a = await artifactAccess(req, res);
      if (!a) return;
      const f = await exportArtifact(a, req.session.aikFacilitator ? "staff" : "kid");
      await store.audit(a.class_id, req.session.aikFacilitator ? "facilitator" : "child", req.session.aikFacilitator?.id ?? req.session.aikChild?.id ?? null, "artifact_exported", { artifactId: a.id, kind: a.kind, file: f.name }).catch(() => {});
      res.setHeader("Content-Type", f.mime);
      res.setHeader("Content-Disposition", `attachment; filename="${f.name.replace(/"/g, "")}"`);
      res.setHeader("Cache-Control", "private, no-store");
      res.end(f.bytes);
    }),
  );

  /* Everything a child made, as one ZIP: every piece as a file, plus an index. */
  app.get(
    `${base}/child/export.zip`,
    requireChild,
    wrap(async (req, res) => {
      const childId = req.session.aikChild!.id;
      const child = await store.getChild(childId);
      const metas = (await store.listPortfolio(childId)).filter((a) => a.approved);
      const full = (await Promise.all(metas.map((m) => store.getArtifact(m.id)))).filter((a): a is store.ArtifactRow => Boolean(a));
      const zip = await exportBundle(full);
      await store.audit(child?.class_id ?? null, "child", childId, "portfolio_exported", { pieces: full.length }).catch(() => {});
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="${safeFileName(child?.nickname ?? "my", "my")} - studio work.zip"`);
      res.setHeader("Cache-Control", "private, no-store");
      res.end(zip);
    }),
  );

  /* Everything a class made, as one ZIP, one folder per child. */
  app.get(
    `${base}/facilitator/classes/:id/export.zip`,
    requireRunClasses,
    wrap(async (req, res) => {
      const klass = await ownedClass(req, res);
      if (!klass) return;
      const data = await store.exportClass(klass.id);
      const children: { id: number; nickname?: string }[] = data.children ?? [];
      const names = new Map(children.map((c) => [c.id, c.nickname ?? `child-${c.id}`]));
      const zip = await exportBundle(data.artifacts as store.ArtifactRow[], (a) => (a.child_id ? names.get(a.child_id) ?? `child-${a.child_id}` : "facilitator"), "staff");
      await store.audit(klass.id, "facilitator", (req as FReq).facilitator.id, "class_work_exported", { pieces: data.artifacts?.length ?? 0 }).catch(() => {});
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="${safeFileName(klass.name, `class-${klass.id}`)} - studio work.zip"`);
      res.setHeader("Cache-Control", "private, no-store");
      res.end(zip);
    }),
  );

  /* Everything in the facilitator's own Hub workspace, as one ZIP. */
  app.get(
    `${base}/hub/export.zip`,
    requireFacilitator,
    wrap(async (req, res) => {
      const ws = await workspaceFor(req);
      const metas = await store.listWorkspaceArtifacts(ws.id, null, 500);
      const full = (await Promise.all(metas.map((m) => store.getArtifact(m.id)))).filter((a): a is store.ArtifactRow => Boolean(a));
      const zip = await exportBundle(full, undefined, "staff");
      await store.audit(ws.id, "facilitator", (req as FReq).facilitator.id, "hub_exported", { pieces: full.length }).catch(() => {});
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="hub work.zip"`);
      res.setHeader("Cache-Control", "private, no-store");
      res.end(zip);
    }),
  );

  /* The words of any piece, as plain text: the representation that travels between tools. */
  app.get(
    `${base}/artifacts/:aid/words.txt`,
    wrap(async (req, res) => {
      const a = await artifactAccess(req, res);
      if (!a) return;
      const safeName = a.title.replace(/[^a-z0-9 _-]/gi, "").trim().slice(0, 60) || "my-project";
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Disposition", `inline; filename="${safeName}.txt"`);
      res.setHeader("Cache-Control", "private, no-store");
      res.end(representation(a, 20_000));
    }),
  );

  /* A Code Blocks program as a real Scratch 3 project, to open in the Scratch editor (File → Load from your computer). */
  app.get(
    `${base}/artifacts/:aid/scratch.sb3`,
    wrap(async (req, res) => {
      const a = await artifactAccess(req, res);
      if (!a) return;
      if (a.kind !== "blocks") return void res.status(404).json({ error: "Only a Code Blocks program can open in Scratch." });
      let raw: unknown = null;
      try {
        raw = JSON.parse(a.content);
      } catch {
        raw = null;
      }
      const p = cleanSnapProgram(raw, a.title);
      if (!p) return void res.status(422).json({ error: "This program could not be read." });
      const safeName = a.title.replace(/[^a-z0-9 _-]/gi, "").trim().slice(0, 60) || "my-program";
      await store.audit(a.class_id, req.session.aikFacilitator ? "facilitator" : "child", req.session.aikFacilitator?.id ?? req.session.aikChild?.id ?? null, "artifact_exported", { artifactId: a.id, kind: a.kind, file: `${safeName}.sb3` }).catch(() => {});
      res.setHeader("Content-Type", "application/x.scratch.sb3");
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}.sb3"`);
      res.setHeader("Cache-Control", "private, no-store");
      res.end(snapToSb3(p));
    }),
  );

  /* Every file of one piece. */
  app.get(
    `${base}/artifacts/:aid/files`,
    wrap(async (req, res) => {
      const a = await artifactAccess(req, res);
      if (!a) return;
      res.setHeader("Cache-Control", "private, no-store");
      res.json({ files: filesOf(a) });
    }),
  );

  /* A storybook as a PDF, built from the approved pictures on request. */
  app.get(
    `${base}/artifacts/:aid/book.pdf`,
    wrap(async (req, res) => {
      const a = await artifactAccess(req, res);
      if (!a) return;
      let book: Book | null = null;
      try {
        const j = JSON.parse(a.content);
        if (j?.format === "book") book = j;
        // A Lingo lesson carries its picture book inside it.
        else if (j?.book?.format === "book") book = j.book;
      } catch {
        /* not a book */
      }
      if (!book) return void res.status(404).json({ error: "This isn't a picture book." });
      const bytes = await renderBookPdf(book);
      const safeName = book.title.replace(/[^a-z0-9 _-]/gi, "").trim().slice(0, 60) || "my-book";
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="${safeName}.pdf"`);
      res.setHeader("Cache-Control", "private, no-store");
      res.end(Buffer.from(bytes));
    }),
  );

  app.get(
    `${base}/artifacts/:aid`,
    wrap(async (req, res) => {
      const a = await artifactAccess(req, res);
      if (!a) return;

      const { content, ...meta } = a;
      // Games are always delivered as text inside JSON for the sandboxed srcdoc iframe — never as a top-level page.
      res.setHeader("Cache-Control", "private, no-store");
      res.json({ artifact: { ...meta, content } });
    }),
  );
}

/* ------------------------------------------------------------------ *
 * Public shapes
 * ------------------------------------------------------------------ */

/** What the reader says for one adventure page: the page, then the choices (or "The End"). */
export function adventurePageScript(content: string, pageId: string): string | null {
  let story: { start?: string; pages?: { id: string; text: string; choices?: { text: string }[] }[] };
  try {
    story = JSON.parse(content);
  } catch {
    return null;
  }
  const pages = Array.isArray(story.pages) ? story.pages : [];
  const page = pages.find((p) => p.id === (pageId || story.start)) ?? (pageId ? null : pages[0]);
  if (!page?.text) return null;
  const choices = Array.isArray(page.choices) ? page.choices : [];
  if (!choices.length) return `${page.text} The End.`;
  const options = choices.map((c, i) => `${choices.length > 1 ? `Choice ${i + 1}: ` : ""}${c.text}.`).join(" ");
  return `${page.text} What do you do? ${options}`.slice(0, 2400);
}

function publicClassFacilitator(f: store.ClassFacilitator) {
  return { id: f.id, email: f.email, displayName: f.display_name, owner: f.owner };
}

function publicFacilitator(f: store.Facilitator) {
  return {
    id: f.id,
    email: f.email,
    displayName: f.display_name,
    isAdmin: store.isAdminRole(f),
    role: f.role,
    emailVerified: f.email_verified,
    canRunClasses: store.canRunClasses(f),
    hasPassword: Boolean(f.password_hash),
    usesGoogle: Boolean(f.google_sub),
    createdAt: f.created_at,
  };
}

function publicChild(c: store.ChildRow, ticketsUsed: number, chatTurnsUsed = 0) {
  return {
    id: c.id,
    nickname: c.nickname,
    avatar: c.avatar,
    consentRecorded: c.consent_recorded,
    consentRecordedAt: c.consent_recorded_at,
    muted: c.muted,
    pinLocked: c.pin_locked,
    ticketsUsed,
    chatTurnsUsed,
    createdAt: c.created_at,
  };
}
