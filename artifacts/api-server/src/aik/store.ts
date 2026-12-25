/**
 * Kids AI Studio — storage layer.
 *
 * Follows the same lazy, additive DDL pattern as aiforkids.ts and
 * newsletter.ts: tables are created on first use with CREATE TABLE IF NOT
 * EXISTS. Nothing here ever drops or alters an existing table.
 *
 * PRIVACY: child rows are pseudonymous by construction. A child is a
 * nickname, an avatar id and a PIN hash inside a class. There is no column
 * for a legal name, email, birth date, photo or address, and none may be
 * added. Consent is a boolean plus the date and the facilitator who recorded
 * it; the signed form itself lives outside this system.
 */
import crypto from "crypto";
import { sql } from "drizzle-orm";
import { db } from "../db";

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

export type ModeId = "game" | "blocks" | "story" | "prompt" | "music" | "quest" | "video" | "robot" | "homework" | "language" | "lingo" | "agent" | "advanced";
export const ALL_MODES: ModeId[] = ["game", "blocks", "story", "prompt", "music", "quest", "video", "robot", "homework", "language", "lingo", "agent"];
/** Advanced Special Training is opt-in per class (advanced_enabled), so it is never in ALL_MODES. */
export const ADVANCED_MODE: ModeId = "advanced";

/**
 * Accounts.
 *
 * `member`      — anyone who signs up. Gets their own Hub workspace and
 *                 projects and nothing else: no class, no child, no other
 *                 person's work is reachable. This is the default, on purpose:
 *                 the platform holds children's records, so nobody touches
 *                 them by merely registering.
 * `facilitator` — may create classes, add children and record consent.
 *                 Granted by an admin to someone trained and cleared.
 * `admin`       — the above, plus managing people.
 */
export type Role = "member" | "facilitator" | "admin";

export type Facilitator = {
  id: number;
  email: string;
  /** Empty string for accounts that only sign in with Google. */
  password_hash: string;
  display_name: string;
  is_admin: boolean;
  role: Role;
  email_verified: boolean;
  /** Google's stable subject id, set once an account signs in with Google. */
  google_sub: string | null;
  created_at: string;
};

export type TokenKind = "verify" | "reset";

export function canRunClasses(f: Facilitator): boolean {
  return f.role === "facilitator" || f.role === "admin" || f.is_admin;
}

export function isAdminRole(f: Facilitator): boolean {
  return f.role === "admin" || f.is_admin;
}

export type ClassKind = "class" | "workspace";

export type RobotKit = "spike_prime" | "spike_essential";
export const ROBOT_KITS: RobotKit[] = ["spike_prime", "spike_essential"];

export type ProjectKind = "org" | "program" | "class";

export type ProjectRow = {
  id: number;
  facilitator_id: number;
  class_id: number | null;
  name: string;
  summary: string;
  kind: ProjectKind;
  week: number | null;
  archived: boolean;
  participant_name?: string | null;
  participant_email?: string | null;
  sent_at?: string | null;
  created_at: string;
  updated_at: string;
};

export type ClassRow = {
  id: number;
  /** 'class' = children; 'workspace' = one facilitator's own Hub space. */
  kind: ClassKind;
  facilitator_id: number;
  name: string;
  code: string;
  modes: string; // comma-separated ModeId list
  ticket_limit: number;
  chat_turn_limit: number;
  paused: boolean;
  locked: boolean;
  sound_enabled: boolean;
  /** Advanced Special Training (website builder, choose-your-own-adventure) is open to this class. */
  advanced_enabled: boolean;
  /** The class Hub also shows approved, shared work from the facilitator's other classes. */
  hub_all_classes: boolean;
  /** Microphone buttons in the Studio (browser speech-to-text; nothing is recorded). */
  mic_enabled: boolean;
  /** The LEGO SPIKE set this class builds with in Robotics Lab. */
  robot_kit: RobotKit;
  session_started_at: string;
  created_at: string;
};

export type ChildRow = {
  id: number;
  class_id: number;
  nickname: string;
  avatar: string;
  pin_hash: string;
  consent_recorded: boolean;
  consent_recorded_at: string | null;
  consent_recorded_by: number | null;
  muted: boolean;
  pin_attempts: number;
  pin_locked: boolean;
  created_at: string;
};

/**
 * `held` is a screening result that is a judgment call (Content Safety, the
 * video model's own filter, output screening): the request waits for the
 * facilitator to walk over and decide, instead of telling the child no.
 */
export type RequestStatus = "queued" | "working" | "done" | "blocked" | "failed" | "held";

/**
 * "fast" is one model call — right for a child with two tickets and a
 * twenty-five minute Make block. "studio" runs the full pipeline in forge.ts.
 */
export type Quality = "fast" | "studio";

export type RequestRow = {
  id: number;
  class_id: number;
  child_id: number | null; // null = facilitator projector mode
  mode: ModeId;
  kind: "create" | "change" | "chat";
  project_artifact_id: number | null;
  input: any;
  status: RequestStatus;
  message: string | null; // kid-facing message (blocked / failed reason)
  flags: any; // array of {layer, category, detail}
  result_artifact_id: number | null;
  quality: Quality;
  /** Live step-by-step state while the studio pipeline runs. */
  progress: any[];
  created_at: string;
  completed_at: string | null;
};

export type ArtifactKind = "game" | "blocks" | "story" | "image" | "quest" | "video" | "robot" | "chat" | "audio" | "hero" | "site" | "adventure" | "lingo" | "agent";

/** Where a shared piece shows in the Hub: a game or a block program is played, everything else is Gallery. */
export function hubShelf(kind: ArtifactKind | string): "arcade" | "gallery" {
  return kind === "game" || kind === "blocks" ? "arcade" : "gallery";
}

export type ArtifactRow = {
  id: number;
  class_id: number;
  child_id: number | null;
  kind: ArtifactKind;
  title: string;
  content: string; // HTML for games, markdown/text for stories, base64 for images
  mime: string;
  summary: string | null;
  approved: boolean; // images only: facilitator approval gate
  published: boolean; // put in the Hub (Arcade for games, Gallery for everything else)
  version: number;
  parent_artifact_id: number | null;
  project_id?: number | null;
  /** The piece this one was remixed from (another tool's output, or a hero). */
  remix_of?: number | null;
  created_at: string;
};

/* ------------------------------------------------------------------ *
 * DDL
 * ------------------------------------------------------------------ */

let ready: Promise<void> | null = null;

export function ensureTables(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS aik_facilitators (
          id serial PRIMARY KEY,
          email text NOT NULL UNIQUE,
          password_hash text NOT NULL,
          display_name text NOT NULL,
          is_admin boolean NOT NULL DEFAULT false,
          created_at timestamptz NOT NULL DEFAULT now()
        )`);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS aik_classes (
          id serial PRIMARY KEY,
          facilitator_id integer NOT NULL REFERENCES aik_facilitators(id),
          name text NOT NULL,
          code text NOT NULL UNIQUE,
          modes text NOT NULL DEFAULT '',
          ticket_limit integer NOT NULL DEFAULT 2,
          paused boolean NOT NULL DEFAULT false,
          locked boolean NOT NULL DEFAULT false,
          sound_enabled boolean NOT NULL DEFAULT false,
          session_started_at timestamptz NOT NULL DEFAULT now(),
          created_at timestamptz NOT NULL DEFAULT now()
        )`);
      await db.execute(sql`
        ALTER TABLE aik_classes ADD COLUMN IF NOT EXISTS chat_turn_limit integer NOT NULL DEFAULT 15`);
      // Orders per session went from 2 to 12 so a class can walk the whole Remix
      // cycle. Classes still on the old default move up once; a limit a
      // facilitator set by hand afterwards is left alone.
      await db.execute(sql`
        ALTER TABLE aik_classes ADD COLUMN IF NOT EXISTS limits_v integer NOT NULL DEFAULT 0`);
      // Speak-instead-of-type (Nov 2026 club feedback). On by default; a
      // facilitator turns it off per class.
      await db.execute(sql`
        ALTER TABLE aik_classes ADD COLUMN IF NOT EXISTS mic_enabled boolean NOT NULL DEFAULT true`);
      await db.execute(sql`
        UPDATE aik_classes SET ticket_limit = 12, limits_v = 1 WHERE limits_v = 0 AND ticket_limit < 12`);
      await db.execute(sql`
        UPDATE aik_classes SET limits_v = 1 WHERE limits_v = 0`);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS aik_children (
          id serial PRIMARY KEY,
          class_id integer NOT NULL REFERENCES aik_classes(id) ON DELETE CASCADE,
          nickname text NOT NULL,
          avatar text NOT NULL,
          pin_hash text NOT NULL,
          consent_recorded boolean NOT NULL DEFAULT false,
          consent_recorded_at timestamptz,
          consent_recorded_by integer,
          muted boolean NOT NULL DEFAULT false,
          pin_attempts integer NOT NULL DEFAULT 0,
          pin_locked boolean NOT NULL DEFAULT false,
          created_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE (class_id, nickname)
        )`);
      // Emoji Playground avatars: one row per picture a child made, claimed by
      // the child who joins with it. See avatars.ts.
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS aik_avatars (
          id serial PRIMARY KEY,
          class_id integer NOT NULL REFERENCES aik_classes(id) ON DELETE CASCADE,
          child_id integer REFERENCES aik_children(id) ON DELETE SET NULL,
          token text NOT NULL,
          media_ref text NOT NULL DEFAULT '',
          prompt text NOT NULL DEFAULT '',
          created_at timestamptz NOT NULL DEFAULT now()
        )`);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS aik_artifacts (
          id serial PRIMARY KEY,
          class_id integer NOT NULL REFERENCES aik_classes(id) ON DELETE CASCADE,
          child_id integer REFERENCES aik_children(id) ON DELETE CASCADE,
          kind text NOT NULL,
          title text NOT NULL,
          content text NOT NULL,
          mime text NOT NULL,
          summary text,
          approved boolean NOT NULL DEFAULT true,
          published boolean NOT NULL DEFAULT false,
          version integer NOT NULL DEFAULT 1,
          parent_artifact_id integer,
          created_at timestamptz NOT NULL DEFAULT now()
        )`);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS aik_requests (
          id serial PRIMARY KEY,
          class_id integer NOT NULL REFERENCES aik_classes(id) ON DELETE CASCADE,
          child_id integer REFERENCES aik_children(id) ON DELETE CASCADE,
          mode text NOT NULL,
          kind text NOT NULL,
          project_artifact_id integer,
          input jsonb NOT NULL,
          status text NOT NULL DEFAULT 'queued',
          message text,
          flags jsonb NOT NULL DEFAULT '[]'::jsonb,
          result_artifact_id integer,
          created_at timestamptz NOT NULL DEFAULT now(),
          completed_at timestamptz
        )`);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS aik_requests_class_idx ON aik_requests (class_id, id)`);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS aik_requests_child_idx ON aik_requests (child_id, created_at)`);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS aik_audit (
          id serial PRIMARY KEY,
          class_id integer,
          actor_type text NOT NULL,
          actor_id integer,
          action text NOT NULL,
          detail jsonb,
          created_at timestamptz NOT NULL DEFAULT now()
        )`);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS aik_audit_class_idx ON aik_audit (class_id, id)`);

      /* ---- Accounts: roles, email verification, Google, tokens ---------- *
       * Additive only. Existing rows were all hand-created admins, so they
       * are backfilled to role 'admin' and treated as verified.             */
      await db.execute(sql`
        ALTER TABLE aik_facilitators ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'member'`);
      await db.execute(sql`
        ALTER TABLE aik_facilitators ADD COLUMN IF NOT EXISTS email_verified boolean NOT NULL DEFAULT false`);
      await db.execute(sql`
        ALTER TABLE aik_facilitators ADD COLUMN IF NOT EXISTS google_sub text`);
      await db.execute(sql`
        CREATE UNIQUE INDEX IF NOT EXISTS aik_facilitators_google_idx ON aik_facilitators (google_sub) WHERE google_sub IS NOT NULL`);
      // Backfill: anyone who existed before roles did was an admin.
      await db.execute(sql`
        UPDATE aik_facilitators SET role = 'admin', email_verified = true
         WHERE is_admin = true AND role = 'member'`);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS aik_tokens (
          id serial PRIMARY KEY,
          facilitator_id integer NOT NULL REFERENCES aik_facilitators(id) ON DELETE CASCADE,
          kind text NOT NULL,
          token_hash text NOT NULL,
          expires_at timestamptz NOT NULL,
          used_at timestamptz,
          created_at timestamptz NOT NULL DEFAULT now()
        )`);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS aik_tokens_hash_idx ON aik_tokens (token_hash)`);

      /* ---- Studio pipeline: quality profile and live step progress ----- */
      await db.execute(sql`
        ALTER TABLE aik_requests ADD COLUMN IF NOT EXISTS quality text NOT NULL DEFAULT 'fast'`);
      await db.execute(sql`
        ALTER TABLE aik_requests ADD COLUMN IF NOT EXISTS progress jsonb NOT NULL DEFAULT '[]'::jsonb`);

      /* ---- Hub: staff workspaces and projects -------------------------- *
       * A workspace is a class row with kind = 'workspace': one per
       * facilitator, no children, no class code in use. Staff work runs
       * through exactly the same screened pipeline as a child's, so nothing
       * bypasses Content Safety. Projects group artifacts in the Hub.       */
      await db.execute(sql`
        ALTER TABLE aik_classes ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'class'`);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS aik_projects (
          id serial PRIMARY KEY,
          facilitator_id integer NOT NULL REFERENCES aik_facilitators(id) ON DELETE CASCADE,
          class_id integer REFERENCES aik_classes(id) ON DELETE CASCADE,
          name text NOT NULL,
          summary text NOT NULL DEFAULT '',
          kind text NOT NULL DEFAULT 'org',
          week integer,
          archived boolean NOT NULL DEFAULT false,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        )`);
      await db.execute(sql`
        ALTER TABLE aik_artifacts ADD COLUMN IF NOT EXISTS project_id integer`);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS aik_artifacts_project_idx ON aik_artifacts (project_id, created_at)`);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS aik_projects_facilitator_idx ON aik_projects (facilitator_id, archived)`);
      /* ---- Remix workflow --------------------------------------------- *
       * remix_of links a piece to the one it was made from, so a hero's
       * storybook, movie and game can be traced back to the hero. A project
       * remembers who it is sent to.                                        */
      await db.execute(sql`
        ALTER TABLE aik_artifacts ADD COLUMN IF NOT EXISTS remix_of integer`);
      await db.execute(sql`
        ALTER TABLE aik_projects ADD COLUMN IF NOT EXISTS participant_name text`);
      await db.execute(sql`
        ALTER TABLE aik_projects ADD COLUMN IF NOT EXISTS participant_email text`);
      await db.execute(sql`
        ALTER TABLE aik_projects ADD COLUMN IF NOT EXISTS sent_at timestamptz`);
      /* Hub hierarchy and guardrail doors (roadmap 4 and 6): both switches
       * are per class and off by default. */
      await db.execute(sql`
        ALTER TABLE aik_classes ADD COLUMN IF NOT EXISTS advanced_enabled boolean NOT NULL DEFAULT false`);
      await db.execute(sql`
        ALTER TABLE aik_classes ADD COLUMN IF NOT EXISTS hub_all_classes boolean NOT NULL DEFAULT false`);
      await db.execute(sql`
        ALTER TABLE aik_classes ADD COLUMN IF NOT EXISTS robot_kit text NOT NULL DEFAULT 'spike_prime'`);
      /* The Screen Time Lounge: videos a facilitator picked for a class.
       * A null class_id is a video for every class of that facilitator. */
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS aik_lounge (
          id serial PRIMARY KEY,
          facilitator_id integer NOT NULL REFERENCES aik_facilitators(id) ON DELETE CASCADE,
          class_id integer REFERENCES aik_classes(id) ON DELETE CASCADE,
          title text NOT NULL,
          url text NOT NULL,
          source text NOT NULL DEFAULT '',
          note text NOT NULL DEFAULT '',
          created_at timestamptz NOT NULL DEFAULT now()
        )`);
      /* Co-facilitators: more adults who may run a class besides the one
       * who created it (aik_classes.facilitator_id stays the owner). */
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS aik_class_facilitators (
          class_id integer NOT NULL REFERENCES aik_classes(id) ON DELETE CASCADE,
          facilitator_id integer NOT NULL REFERENCES aik_facilitators(id) ON DELETE CASCADE,
          added_by integer REFERENCES aik_facilitators(id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (class_id, facilitator_id)
        )`);
      /* Robotics Lab build missions: one row per step a child has touched.
       * Words only (never a photo); the mission itself lives in the robot artifact. */
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS aik_robot_progress (
          artifact_id integer NOT NULL REFERENCES aik_artifacts(id) ON DELETE CASCADE,
          child_id integer REFERENCES aik_children(id) ON DELETE CASCADE,
          step_id text NOT NULL,
          done boolean NOT NULL DEFAULT false,
          hints integer NOT NULL DEFAULT 0,
          revealed boolean NOT NULL DEFAULT false,
          stuck boolean NOT NULL DEFAULT false,
          photo_checks integer NOT NULL DEFAULT 0,
          last_check text NOT NULL DEFAULT '',
          updated_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (artifact_id, step_id)
        )`);
    })().catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

function rows<T>(result: any): T[] {
  return (result?.rows ?? result ?? []) as T[];
}
function one<T>(result: any): T | null {
  const r = rows<T>(result);
  return r.length ? r[0] : null;
}

/* ------------------------------------------------------------------ *
 * Codes and hashing (PINs use the same scrypt scheme as site passwords)
 * ------------------------------------------------------------------ */

export function newClassCode(): string {
  // 6 chars, no ambiguous glyphs, easy to read off a projector.
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(6);
  let out = "";
  for (let i = 0; i < 6; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

export function normalizeCode(code: string): string {
  return String(code || "")
    .toUpperCase()
    .replace(/[^A-Z2-9]/g, "")
    .slice(0, 6);
}

/* ------------------------------------------------------------------ *
 * Facilitators
 * ------------------------------------------------------------------ */

export async function countFacilitators(): Promise<number> {
  await ensureTables();
  const r = one<{ n: string }>(await db.execute(sql`SELECT count(*)::text AS n FROM aik_facilitators`));
  return Number(r?.n ?? 0);
}

export async function createFacilitator(
  email: string,
  passwordHash: string,
  displayName: string,
  isAdmin: boolean,
  opts?: { role?: Role; emailVerified?: boolean; googleSub?: string | null },
): Promise<Facilitator> {
  await ensureTables();
  const role: Role = opts?.role ?? (isAdmin ? "admin" : "member");
  const r = one<Facilitator>(
    await db.execute(sql`
      INSERT INTO aik_facilitators (email, password_hash, display_name, is_admin, role, email_verified, google_sub)
      VALUES (${email.toLowerCase().trim()}, ${passwordHash}, ${displayName}, ${isAdmin}, ${role},
              ${opts?.emailVerified ?? isAdmin}, ${opts?.googleSub ?? null})
      RETURNING *`),
  );
  return r!;
}

export async function getFacilitatorByGoogleSub(sub: string): Promise<Facilitator | null> {
  await ensureTables();
  return one<Facilitator>(await db.execute(sql`SELECT * FROM aik_facilitators WHERE google_sub = ${sub} LIMIT 1`));
}

export async function linkGoogleSub(id: number, sub: string): Promise<void> {
  await ensureTables();
  await db.execute(sql`UPDATE aik_facilitators SET google_sub = ${sub}, email_verified = true WHERE id = ${id}`);
}

export async function markEmailVerified(id: number): Promise<void> {
  await ensureTables();
  await db.execute(sql`UPDATE aik_facilitators SET email_verified = true WHERE id = ${id}`);
}

export async function setRole(id: number, role: Role): Promise<Facilitator | null> {
  await ensureTables();
  return one<Facilitator>(
    await db.execute(sql`
      UPDATE aik_facilitators SET role = ${role}, is_admin = ${role === "admin"} WHERE id = ${id} RETURNING *`),
  );
}

export async function listAccounts(): Promise<Facilitator[]> {
  await ensureTables();
  return rows<Facilitator>(await db.execute(sql`SELECT * FROM aik_facilitators ORDER BY created_at DESC LIMIT 500`));
}

/* ------------------------------------------------------------------ *
 * One-time tokens (email verification, password reset)
 *
 * Only the SHA-256 of the token is stored, so a database leak does not
 * hand over working reset links. Single use, and short-lived.
 * ------------------------------------------------------------------ */

export async function createToken(facilitatorId: number, kind: TokenKind, tokenHash: string, ttlMinutes: number): Promise<void> {
  await ensureTables();
  // A new token of a kind retires any earlier unused one.
  await db.execute(sql`
    UPDATE aik_tokens SET used_at = now()
     WHERE facilitator_id = ${facilitatorId} AND kind = ${kind} AND used_at IS NULL`);
  await db.execute(sql`
    INSERT INTO aik_tokens (facilitator_id, kind, token_hash, expires_at)
    VALUES (${facilitatorId}, ${kind}, ${tokenHash}, now() + (${ttlMinutes} * interval '1 minute'))`);
}

/** Returns the account if the token is valid, and burns the token. */
export async function consumeToken(kind: TokenKind, tokenHash: string): Promise<Facilitator | null> {
  await ensureTables();
  const row = one<{ id: number; facilitator_id: number }>(
    await db.execute(sql`
      SELECT id, facilitator_id FROM aik_tokens
       WHERE kind = ${kind} AND token_hash = ${tokenHash} AND used_at IS NULL AND expires_at > now()
       LIMIT 1`),
  );
  if (!row) return null;
  await db.execute(sql`UPDATE aik_tokens SET used_at = now() WHERE id = ${row.id}`);
  return getFacilitator(row.facilitator_id);
}

export async function getFacilitatorByEmail(email: string): Promise<Facilitator | null> {
  await ensureTables();
  return one<Facilitator>(await db.execute(sql`SELECT * FROM aik_facilitators WHERE email = ${email.toLowerCase().trim()} LIMIT 1`));
}

export async function getFacilitator(id: number): Promise<Facilitator | null> {
  await ensureTables();
  return one<Facilitator>(await db.execute(sql`SELECT * FROM aik_facilitators WHERE id = ${id} LIMIT 1`));
}

export async function updateFacilitatorPassword(id: number, passwordHash: string): Promise<void> {
  await ensureTables();
  await db.execute(sql`UPDATE aik_facilitators SET password_hash = ${passwordHash} WHERE id = ${id}`);
}

/* ------------------------------------------------------------------ *
 * Classes
 * ------------------------------------------------------------------ */

export async function createClass(facilitatorId: number, name: string, ticketLimit: number): Promise<ClassRow> {
  await ensureTables();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newClassCode();
    try {
      const r = one<ClassRow>(
        await db.execute(sql`
          INSERT INTO aik_classes (facilitator_id, name, code, ticket_limit)
          VALUES (${facilitatorId}, ${name}, ${code}, ${ticketLimit})
          RETURNING *`),
      );
      return r!;
    } catch (err: any) {
      if (!String(err?.message).includes("unique")) throw err;
    }
  }
  throw new Error("Could not allocate a unique class code");
}

export async function listClasses(facilitatorId: number, isAdmin: boolean): Promise<ClassRow[]> {
  await ensureTables();
  if (isAdmin) return rows<ClassRow>(await db.execute(sql`SELECT * FROM aik_classes WHERE kind = 'class' ORDER BY created_at DESC`));
  return rows<ClassRow>(
    await db.execute(sql`
      SELECT * FROM aik_classes
       WHERE kind = 'class'
         AND (facilitator_id = ${facilitatorId}
              OR id IN (SELECT class_id FROM aik_class_facilitators WHERE facilitator_id = ${facilitatorId}))
       ORDER BY created_at DESC`),
  );
}

/** Owner, co-facilitator or admin: the adults who may run this class. */
export async function canManageClass(f: Facilitator, klass: ClassRow): Promise<boolean> {
  if (klass.facilitator_id === f.id || isAdminRole(f)) return true;
  await ensureTables();
  const r = one<{ n: string }>(
    await db.execute(sql`SELECT count(*)::text AS n FROM aik_class_facilitators WHERE class_id = ${klass.id} AND facilitator_id = ${f.id}`),
  );
  return Number(r?.n ?? 0) > 0;
}

export type ClassFacilitator = { id: number; email: string; display_name: string; owner: boolean };

/** The owner first, then co-facilitators in the order they were added. */
export async function listClassFacilitators(klass: ClassRow): Promise<ClassFacilitator[]> {
  await ensureTables();
  return rows<ClassFacilitator>(
    await db.execute(sql`
      SELECT id, email, display_name, owner FROM (
        SELECT f.id, f.email, f.display_name, true AS owner, NULL::timestamptz AS added_at
          FROM aik_facilitators f WHERE f.id = ${klass.facilitator_id}
        UNION ALL
        SELECT f.id, f.email, f.display_name, false AS owner, cf.created_at AS added_at
          FROM aik_class_facilitators cf JOIN aik_facilitators f ON f.id = cf.facilitator_id
         WHERE cf.class_id = ${klass.id}
      ) t
      ORDER BY owner DESC, added_at`),
  );
}

/* ------------------------------------------------------------------ *
 * Robotics Lab build missions: per-step progress
 * ------------------------------------------------------------------ */

export type RobotStepRow = {
  artifact_id: number;
  child_id: number | null;
  step_id: string;
  done: boolean;
  hints: number;
  revealed: boolean;
  stuck: boolean;
  photo_checks: number;
  last_check: string;
  updated_at: string;
};

export async function listRobotProgress(artifactId: number): Promise<RobotStepRow[]> {
  await ensureTables();
  return rows<RobotStepRow>(await db.execute(sql`SELECT * FROM aik_robot_progress WHERE artifact_id = ${artifactId}`));
}

export async function getRobotStep(artifactId: number, stepId: string): Promise<RobotStepRow | null> {
  await ensureTables();
  return one<RobotStepRow>(await db.execute(sql`SELECT * FROM aik_robot_progress WHERE artifact_id = ${artifactId} AND step_id = ${stepId} LIMIT 1`));
}

export async function saveRobotStep(
  artifactId: number,
  childId: number | null,
  stepId: string,
  s: Pick<RobotStepRow, "done" | "hints" | "revealed" | "stuck" | "photo_checks" | "last_check">,
): Promise<RobotStepRow | null> {
  await ensureTables();
  return one<RobotStepRow>(
    await db.execute(sql`
      INSERT INTO aik_robot_progress (artifact_id, child_id, step_id, done, hints, revealed, stuck, photo_checks, last_check, updated_at)
      VALUES (${artifactId}, ${childId}, ${stepId}, ${s.done}, ${s.hints}, ${s.revealed}, ${s.stuck}, ${s.photo_checks}, ${s.last_check}, now())
      ON CONFLICT (artifact_id, step_id) DO UPDATE SET
        done = EXCLUDED.done, hints = EXCLUDED.hints, revealed = EXCLUDED.revealed, stuck = EXCLUDED.stuck,
        photo_checks = EXCLUDED.photo_checks, last_check = EXCLUDED.last_check, updated_at = now()
      RETURNING *`),
  );
}

export type RobotProgressSummary = {
  artifact_id: number;
  child_id: number;
  title: string;
  done: number;
  hints: number;
  stuck: boolean;
  updated_at: string;
};

/** Each child's most recently worked-on robot in a class, with its tallies. */
export async function classRobotProgress(classId: number): Promise<RobotProgressSummary[]> {
  await ensureTables();
  return rows<RobotProgressSummary>(
    await db.execute(sql`
      SELECT DISTINCT ON (a.child_id) p.artifact_id, a.child_id, a.title,
             p.done::int AS done, p.hints::int AS hints, p.stuck, p.updated_at
        FROM (
          SELECT artifact_id, count(*) FILTER (WHERE done) AS done, coalesce(sum(hints), 0) AS hints,
                 bool_or(stuck AND NOT done) AS stuck, max(updated_at) AS updated_at
            FROM aik_robot_progress GROUP BY artifact_id
        ) p
        JOIN aik_artifacts a ON a.id = p.artifact_id
       WHERE a.class_id = ${classId} AND a.child_id IS NOT NULL
       ORDER BY a.child_id, p.updated_at DESC`),
  );
}

export async function addClassFacilitator(classId: number, facilitatorId: number, addedBy: number): Promise<void> {
  await ensureTables();
  await db.execute(sql`
    INSERT INTO aik_class_facilitators (class_id, facilitator_id, added_by)
    VALUES (${classId}, ${facilitatorId}, ${addedBy})
    ON CONFLICT (class_id, facilitator_id) DO NOTHING`);
}

export async function removeClassFacilitator(classId: number, facilitatorId: number): Promise<boolean> {
  await ensureTables();
  const r = rows(await db.execute(sql`DELETE FROM aik_class_facilitators WHERE class_id = ${classId} AND facilitator_id = ${facilitatorId} RETURNING class_id`));
  return r.length > 0;
}

export async function getClass(id: number): Promise<ClassRow | null> {
  await ensureTables();
  return one<ClassRow>(await db.execute(sql`SELECT * FROM aik_classes WHERE id = ${id} LIMIT 1`));
}

export async function getClassByCode(code: string): Promise<ClassRow | null> {
  await ensureTables();
  return one<ClassRow>(await db.execute(sql`SELECT * FROM aik_classes WHERE code = ${normalizeCode(code)} LIMIT 1`));
}

export async function updateClass(
  id: number,
  patch: Partial<Pick<ClassRow, "name" | "modes" | "ticket_limit" | "chat_turn_limit" | "paused" | "locked" | "sound_enabled" | "advanced_enabled" | "hub_all_classes" | "mic_enabled" | "robot_kit">>,
): Promise<ClassRow | null> {
  await ensureTables();
  const current = await getClass(id);
  if (!current) return null;
  const next = { ...current, ...patch };
  return one<ClassRow>(
    await db.execute(sql`
      UPDATE aik_classes SET
        name = ${next.name},
        modes = ${next.modes},
        ticket_limit = ${next.ticket_limit},
        chat_turn_limit = ${next.chat_turn_limit},
        paused = ${next.paused},
        locked = ${next.locked},
        sound_enabled = ${next.sound_enabled},
        advanced_enabled = ${next.advanced_enabled},
        hub_all_classes = ${next.hub_all_classes},
        mic_enabled = ${next.mic_enabled},
        robot_kit = ${next.robot_kit}
      WHERE id = ${id}
      RETURNING *`),
  );
}

export async function rotateClassCode(id: number): Promise<ClassRow | null> {
  await ensureTables();
  return one<ClassRow>(await db.execute(sql`UPDATE aik_classes SET code = ${newClassCode()} WHERE id = ${id} RETURNING *`));
}

export async function startNewSession(id: number): Promise<ClassRow | null> {
  await ensureTables();
  return one<ClassRow>(await db.execute(sql`UPDATE aik_classes SET session_started_at = now() WHERE id = ${id} RETURNING *`));
}

/** Permanently removes a class and, via cascades, its children, requests and artifacts. */
export async function deleteClass(id: number): Promise<void> {
  await ensureTables();
  await db.execute(sql`DELETE FROM aik_classes WHERE id = ${id}`);
  await db.execute(sql`DELETE FROM aik_audit WHERE class_id = ${id}`);
}

export function parseModes(modes: string): ModeId[] {
  return modes
    .split(",")
    .map((m) => m.trim())
    .filter((m): m is ModeId => (ALL_MODES as string[]).includes(m));
}

/* ------------------------------------------------------------------ *
 * Children
 * ------------------------------------------------------------------ */

export async function listChildren(classId: number): Promise<ChildRow[]> {
  await ensureTables();
  return rows<ChildRow>(await db.execute(sql`SELECT * FROM aik_children WHERE class_id = ${classId} ORDER BY nickname`));
}

export async function getChild(id: number): Promise<ChildRow | null> {
  await ensureTables();
  return one<ChildRow>(await db.execute(sql`SELECT * FROM aik_children WHERE id = ${id} LIMIT 1`));
}

export async function createChild(classId: number, nickname: string, avatar: string, pinHash: string): Promise<ChildRow> {
  await ensureTables();
  const r = one<ChildRow>(
    await db.execute(sql`
      INSERT INTO aik_children (class_id, nickname, avatar, pin_hash)
      VALUES (${classId}, ${nickname}, ${avatar}, ${pinHash})
      RETURNING *`),
  );
  return r!;
}

export async function updateChild(
  id: number,
  patch: Partial<Pick<ChildRow, "nickname" | "avatar" | "pin_hash" | "consent_recorded" | "consent_recorded_by" | "muted" | "pin_attempts" | "pin_locked">>,
): Promise<ChildRow | null> {
  await ensureTables();
  const current = await getChild(id);
  if (!current) return null;
  const next = { ...current, ...patch };
  const consentAt =
    patch.consent_recorded === true && !current.consent_recorded
      ? sql`now()`
      : patch.consent_recorded === false
        ? sql`NULL`
        : sql`consent_recorded_at`;
  return one<ChildRow>(
    await db.execute(sql`
      UPDATE aik_children SET
        nickname = ${next.nickname},
        avatar = ${next.avatar},
        pin_hash = ${next.pin_hash},
        consent_recorded = ${next.consent_recorded},
        consent_recorded_at = ${consentAt},
        consent_recorded_by = ${next.consent_recorded_by},
        muted = ${next.muted},
        pin_attempts = ${next.pin_attempts},
        pin_locked = ${next.pin_locked}
      WHERE id = ${id}
      RETURNING *`),
  );
}

export async function deleteChild(id: number): Promise<void> {
  await ensureTables();
  await db.execute(sql`DELETE FROM aik_children WHERE id = ${id}`);
}

/* ------------------------------------------------------------------ *
 * Requests
 * ------------------------------------------------------------------ */

export async function createRequest(input: {
  classId: number;
  childId: number | null;
  mode: ModeId;
  kind: "create" | "change" | "chat";
  projectArtifactId: number | null;
  input: any;
  quality?: Quality;
}): Promise<RequestRow> {
  await ensureTables();
  const r = one<RequestRow>(
    await db.execute(sql`
      INSERT INTO aik_requests (class_id, child_id, mode, kind, project_artifact_id, input, quality)
      VALUES (${input.classId}, ${input.childId}, ${input.mode}, ${input.kind}, ${input.projectArtifactId},
              ${JSON.stringify(input.input)}::jsonb, ${input.quality ?? "fast"})
      RETURNING *`),
  );
  return r!;
}

/** Live progress while a studio build runs. Cheap, frequent, and lossy by design. */
export async function setProgress(id: number, steps: any[]): Promise<void> {
  await ensureTables();
  await db.execute(sql`UPDATE aik_requests SET progress = ${JSON.stringify(steps)}::jsonb WHERE id = ${id}`);
}

export async function getRequest(id: number): Promise<RequestRow | null> {
  await ensureTables();
  return one<RequestRow>(await db.execute(sql`SELECT * FROM aik_requests WHERE id = ${id} LIMIT 1`));
}

export async function finishRequest(
  id: number,
  patch: { status: RequestStatus; message?: string | null; flags?: any[]; resultArtifactId?: number | null },
): Promise<RequestRow | null> {
  await ensureTables();
  return one<RequestRow>(
    await db.execute(sql`
      UPDATE aik_requests SET
        status = ${patch.status},
        message = ${patch.message ?? null},
        flags = ${JSON.stringify(patch.flags ?? [])}::jsonb,
        result_artifact_id = ${patch.resultArtifactId ?? null},
        completed_at = CASE WHEN ${patch.status} IN ('done','blocked','failed') THEN now() ELSE completed_at END
      WHERE id = ${id}
      RETURNING *`),
  );
}

/**
 * A facilitator lets a held (or blocked) order run again, with the child's
 * words or with words they edited. The request keeps its id and ticket; the
 * flags are replaced by the facilitator's decision so the run reads them.
 */
export async function requeueRequest(id: number, input: any, flags: any[]): Promise<RequestRow | null> {
  await ensureTables();
  return one<RequestRow>(
    await db.execute(sql`
      UPDATE aik_requests SET
        status = 'queued',
        input = ${JSON.stringify(input)}::jsonb,
        flags = ${JSON.stringify(flags)}::jsonb,
        message = NULL,
        result_artifact_id = NULL,
        progress = '[]'::jsonb,
        completed_at = NULL
      WHERE id = ${id}
      RETURNING *`),
  );
}

export async function markWorking(id: number): Promise<void> {
  await ensureTables();
  await db.execute(sql`UPDATE aik_requests SET status = 'working' WHERE id = ${id}`);
}

export async function countTicketsThisSession(childId: number, classId: number): Promise<number> {
  await ensureTables();
  const r = one<{ n: string }>(
    await db.execute(sql`
      SELECT count(*)::text AS n
        FROM aik_requests r
        JOIN aik_classes c ON c.id = r.class_id
       WHERE r.child_id = ${childId} AND r.class_id = ${classId}
         AND r.created_at >= c.session_started_at
         AND r.kind <> 'chat'
         AND r.status <> 'blocked'`),
  );
  return Number(r?.n ?? 0);
}

export async function countChatTurnsThisSession(childId: number, classId: number): Promise<number> {
  await ensureTables();
  const r = one<{ n: string }>(
    await db.execute(sql`
      SELECT (count(*) FILTER (WHERE r.mode <> 'homework') + ceil(count(*) FILTER (WHERE r.mode = 'homework') / 2.0))::text AS n
        FROM aik_requests r
        JOIN aik_classes c ON c.id = r.class_id
       WHERE r.child_id = ${childId} AND r.class_id = ${classId}
         AND r.created_at >= c.session_started_at
         AND r.kind = 'chat'
         AND r.status <> 'blocked'`),
  );
  // A Study Desk lesson is a conversation, not a question: its turns count half,
  // so a child working through a problem step by step is not cut off mid-way.
  return Number(r?.n ?? 0);
}

/** The child's existing transcript for a module, if any (Projector mode: child_id IS NULL). */
export async function findChatArtifact(classId: number, childId: number | null, title: string): Promise<ArtifactRow | null> {
  await ensureTables();
  const childCond = childId === null ? sql`child_id IS NULL` : sql`child_id = ${childId}`;
  return one<ArtifactRow>(
    await db.execute(sql`SELECT * FROM aik_artifacts WHERE class_id = ${classId} AND ${childCond} AND kind = 'chat' AND title = ${title} ORDER BY id DESC LIMIT 1`),
  );
}

/** Replace the content of an artifact in place (used for chat transcripts). */
export async function updateArtifactContent(id: number, content: string, summary: string | null, title?: string): Promise<void> {
  if (title !== undefined) {
    await db.execute(sql`UPDATE aik_artifacts SET content = ${content}, summary = ${summary}, title = ${title} WHERE id = ${id}`);
    return;
  }
  await ensureTables();
  await db.execute(sql`UPDATE aik_artifacts SET content = ${content}, summary = ${summary} WHERE id = ${id}`);
}

export async function listRequestsForClass(classId: number, afterId: number, limit = 100): Promise<RequestRow[]> {
  await ensureTables();
  return rows<RequestRow>(
    await db.execute(sql`
      SELECT * FROM aik_requests
       WHERE class_id = ${classId} AND id > ${afterId}
       ORDER BY id ASC LIMIT ${limit}`),
  );
}

export async function listRecentRequestsForClass(classId: number, limit = 60): Promise<RequestRow[]> {
  await ensureTables();
  return rows<RequestRow>(
    await db.execute(sql`
      SELECT * FROM (
        SELECT * FROM aik_requests WHERE class_id = ${classId} ORDER BY id DESC LIMIT ${limit}
      ) t ORDER BY id ASC`),
  );
}

export async function listRequestsForChild(childId: number, limit = 40): Promise<RequestRow[]> {
  await ensureTables();
  return rows<RequestRow>(
    await db.execute(sql`SELECT * FROM aik_requests WHERE child_id = ${childId} ORDER BY id DESC LIMIT ${limit}`),
  );
}

/* ------------------------------------------------------------------ *
 * Artifacts
 * ------------------------------------------------------------------ */

export async function createArtifact(input: {
  classId: number;
  childId: number | null;
  kind: ArtifactKind;
  title: string;
  content: string;
  mime: string;
  summary: string | null;
  approved: boolean;
  parentArtifactId: number | null;
  remixOf?: number | null;
  projectId?: number | null;
}): Promise<ArtifactRow> {
  await ensureTables();
  let version = 1;
  let projectId = input.projectId ?? null;
  let remixOf = input.remixOf ?? null;
  if (input.parentArtifactId) {
    const parent = await getArtifact(input.parentArtifactId);
    if (parent) {
      version = parent.version + 1;
      // A new version stays in the same project and keeps its lineage.
      projectId = projectId ?? parent.project_id ?? null;
      remixOf = remixOf ?? parent.remix_of ?? null;
    }
  }
  const r = one<ArtifactRow>(
    await db.execute(sql`
      INSERT INTO aik_artifacts (class_id, child_id, kind, title, content, mime, summary, approved, version, parent_artifact_id, remix_of, project_id)
      VALUES (${input.classId}, ${input.childId}, ${input.kind}, ${input.title}, ${input.content}, ${input.mime},
              ${input.summary}, ${input.approved}, ${version}, ${input.parentArtifactId}, ${remixOf}, ${projectId})
      RETURNING *`),
  );
  return r!;
}

export async function getArtifact(id: number): Promise<ArtifactRow | null> {
  await ensureTables();
  return one<ArtifactRow>(await db.execute(sql`SELECT * FROM aik_artifacts WHERE id = ${id} LIMIT 1`));
}

/** Portfolio: latest version of each project chain for a child. */
export async function listPortfolio(childId: number): Promise<Omit<ArtifactRow, "content">[]> {
  await ensureTables();
  return rows<Omit<ArtifactRow, "content">>(
    await db.execute(sql`
      SELECT a.id, a.class_id, a.child_id, a.kind, a.title, a.mime, a.summary, a.approved, a.published, a.version, a.parent_artifact_id, a.created_at
        FROM aik_artifacts a
       WHERE a.child_id = ${childId}
         AND NOT EXISTS (SELECT 1 FROM aik_artifacts b WHERE b.parent_artifact_id = a.id)
       ORDER BY a.created_at DESC`),
  );
}

export async function listArcade(classId: number): Promise<(Omit<ArtifactRow, "content"> & { nickname: string | null; avatar: string | null })[]> {
  await ensureTables();
  return rows(
    await db.execute(sql`
      SELECT a.id, a.class_id, a.child_id, a.kind, a.title, a.mime, a.summary, a.approved, a.published, a.version, a.parent_artifact_id, a.created_at,
             c.nickname, c.avatar
        FROM aik_artifacts a
        LEFT JOIN aik_children c ON c.id = a.child_id
       WHERE a.class_id = ${classId} AND a.published = true AND a.approved = true
       ORDER BY a.created_at DESC`),
  );
}

/** The class ids whose shared work a child in this class may see in the Hub. */
export async function hubClassIds(klass: ClassRow): Promise<number[]> {
  if (!klass.hub_all_classes) return [klass.id];
  await ensureTables();
  const r = rows<{ id: number }>(await db.execute(sql`SELECT id FROM aik_classes WHERE facilitator_id = ${klass.facilitator_id} AND kind = 'class'`));
  const ids = r.map((x) => Number(x.id));
  return ids.includes(klass.id) ? ids : [klass.id, ...ids];
}

export type HubItem = Omit<ArtifactRow, "content"> & { nickname: string | null; avatar: string | null; class_name: string };

/** Everything put in the Hub and approved, across the given classes, newest first. */
export async function listHub(classIds: number[]): Promise<HubItem[]> {
  if (!classIds.length) return [];
  await ensureTables();
  return rows(
    await db.execute(sql`
      SELECT a.id, a.class_id, a.child_id, a.kind, a.title, a.mime, a.summary, a.approved, a.published, a.version, a.parent_artifact_id, a.created_at,
             c.nickname, c.avatar, k.name AS class_name
        FROM aik_artifacts a
        JOIN aik_classes k ON k.id = a.class_id
        LEFT JOIN aik_children c ON c.id = a.child_id
       WHERE a.class_id IN (${sql.join(classIds.map((id) => sql`${id}`), sql`, `)}) AND a.published = true AND a.approved = true
       ORDER BY a.created_at DESC`),
  );
}

/** Which guardrail doors the class took this session, for tuning the themes. */
export async function countDoors(classId: number, since: string): Promise<Record<string, number>> {
  await ensureTables();
  const r = rows<{ door: string; n: number | string }>(
    await db.execute(sql`
      SELECT detail->>'door' AS door, count(*) AS n
        FROM aik_audit
       WHERE class_id = ${classId} AND action = 'door_taken' AND created_at >= ${since}::timestamptz
       GROUP BY 1`),
  );
  const out: Record<string, number> = {};
  for (const x of r) if (x.door) out[x.door] = Number(x.n);
  return out;
}

export async function setArtifactPublished(id: number, published: boolean): Promise<void> {
  await ensureTables();
  await db.execute(sql`UPDATE aik_artifacts SET published = ${published} WHERE id = ${id}`);
}

export async function setArtifactApproved(id: number, approved: boolean): Promise<void> {
  await ensureTables();
  await db.execute(sql`UPDATE aik_artifacts SET approved = ${approved} WHERE id = ${id}`);
}

export async function listPendingApprovals(classId: number): Promise<Omit<ArtifactRow, "content">[]> {
  await ensureTables();
  return rows(
    await db.execute(sql`
      SELECT id, class_id, child_id, kind, title, mime, summary, approved, published, version, parent_artifact_id, created_at
        FROM aik_artifacts WHERE class_id = ${classId} AND approved = false ORDER BY created_at ASC`),
  );
}

/* ------------------------------------------------------------------ *
 * Audit
 * ------------------------------------------------------------------ */

export async function audit(
  classId: number | null,
  actorType: "facilitator" | "child" | "system",
  actorId: number | null,
  action: string,
  detail?: any,
): Promise<void> {
  await ensureTables();
  await db.execute(sql`
    INSERT INTO aik_audit (class_id, actor_type, actor_id, action, detail)
    VALUES (${classId}, ${actorType}, ${actorId}, ${action}, ${detail === undefined ? null : JSON.stringify(detail)}::jsonb)`);
}

/* ------------------------------------------------------------------ *
 * Hub: the staff workspace
 *
 * Every facilitator has exactly one workspace. It is an ordinary class row
 * with kind = 'workspace' and no children, which means staff requests reuse
 * the whole screened pipeline — Content Safety, prompt shields, output
 * screening and the audit log all apply to adult work exactly as they do to
 * a child's. The difference is only in the limits: no ticket meter, all
 * modules unlocked, media approved on arrival.
 * ------------------------------------------------------------------ */

export async function ensureWorkspace(facilitatorId: number, displayName: string): Promise<ClassRow> {
  await ensureTables();
  const existing = one<ClassRow>(
    await db.execute(sql`SELECT * FROM aik_classes WHERE kind = 'workspace' AND facilitator_id = ${facilitatorId} LIMIT 1`),
  );
  if (existing) return existing;
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newClassCode();
    try {
      const r = one<ClassRow>(
        await db.execute(sql`
          INSERT INTO aik_classes (facilitator_id, name, code, kind, modes, ticket_limit, chat_turn_limit, sound_enabled)
          VALUES (${facilitatorId}, ${`${displayName}'s workspace`}, ${code}, 'workspace', ${ALL_MODES.join(",")}, 9999, 9999, true)
          RETURNING *`),
      );
      return r!;
    } catch (err: any) {
      if (!String(err?.message).includes("unique")) throw err;
    }
  }
  throw new Error("Could not create a workspace");
}

/* ------------------------------------------------------------------ *
 * Hub: projects
 * ------------------------------------------------------------------ */

export async function listProjects(facilitatorId: number, includeArchived = false): Promise<(ProjectRow & { artifacts: number })[]> {
  await ensureTables();
  return rows(
    await db.execute(sql`
      SELECT p.*, (SELECT count(*) FROM aik_artifacts a WHERE a.project_id = p.id)::int AS artifacts
        FROM aik_projects p
       WHERE p.facilitator_id = ${facilitatorId}
         AND (${includeArchived} OR p.archived = false)
       ORDER BY p.kind, p.week NULLS LAST, p.updated_at DESC`),
  );
}

export async function getProject(id: number): Promise<ProjectRow | null> {
  await ensureTables();
  return one<ProjectRow>(await db.execute(sql`SELECT * FROM aik_projects WHERE id = ${id} LIMIT 1`));
}

export async function createProject(input: {
  facilitatorId: number;
  classId: number | null;
  name: string;
  summary: string;
  kind: ProjectKind;
  week: number | null;
}): Promise<ProjectRow> {
  await ensureTables();
  return one<ProjectRow>(
    await db.execute(sql`
      INSERT INTO aik_projects (facilitator_id, class_id, name, summary, kind, week)
      VALUES (${input.facilitatorId}, ${input.classId}, ${input.name}, ${input.summary}, ${input.kind}, ${input.week})
      RETURNING *`),
  )!;
}

export async function updateProject(
  id: number,
  patch: { name?: string; summary?: string; archived?: boolean },
): Promise<ProjectRow | null> {
  await ensureTables();
  return one<ProjectRow>(
    await db.execute(sql`
      UPDATE aik_projects SET
        name = COALESCE(${patch.name ?? null}, name),
        summary = COALESCE(${patch.summary ?? null}, summary),
        archived = COALESCE(${patch.archived ?? null}, archived),
        updated_at = now()
      WHERE id = ${id}
      RETURNING *`),
  );
}

/** Who a project is sent to, and when it last went. */
export async function setProjectParticipant(id: number, v: { name: string | null; email: string | null; sent?: boolean }): Promise<ProjectRow | null> {
  await ensureTables();
  return one<ProjectRow>(
    await db.execute(sql`
      UPDATE aik_projects SET participant_name = ${v.name}, participant_email = ${v.email},
             sent_at = CASE WHEN ${Boolean(v.sent)} THEN now() ELSE sent_at END, updated_at = now()
       WHERE id = ${id}
      RETURNING *`),
  );
}

export type LibraryRow = ArtifactRow & { class_name: string; class_kind: ClassKind; nickname: string | null; avatar: string | null; remix_title: string | null; project_name: string | null };

/**
 * Everything a facilitator can open, newest first: their own workspace and
 * the children's work in the classes they run. Latest version of each chain
 * only. Game HTML is left out (it can be megabytes of painted art); a game's
 * only file is its own download, which needs no parsing.
 */
export async function listLibrary(classIds: number[], opts: { projectId?: number | null; limit?: number } = {}): Promise<LibraryRow[]> {
  await ensureTables();
  if (!classIds.length) return [];
  const limit = Math.min(opts.limit ?? 200, 500);
  const projectId = opts.projectId ?? null;
  return rows<LibraryRow>(
    await db.execute(sql`
      SELECT a.id, a.class_id, a.child_id, a.kind, a.title, a.mime, a.summary, a.approved, a.published, a.version,
             a.parent_artifact_id, a.project_id, a.remix_of, a.created_at,
             CASE WHEN a.kind = 'game' THEN '' ELSE a.content END AS content,
             k.name AS class_name, k.kind AS class_kind, c.nickname, c.avatar,
             s.title AS remix_title, p.name AS project_name
        FROM aik_artifacts a
        JOIN aik_classes k ON k.id = a.class_id
        LEFT JOIN aik_children c ON c.id = a.child_id
        LEFT JOIN aik_artifacts s ON s.id = a.remix_of
        LEFT JOIN aik_projects p ON p.id = a.project_id
       WHERE a.class_id IN (${sql.join(classIds.map((id) => sql`${id}`), sql`, `)})
         AND a.kind <> 'chat'
         AND (${projectId === null} OR a.project_id = ${projectId})
         AND NOT EXISTS (SELECT 1 FROM aik_artifacts b WHERE b.parent_artifact_id = a.id)
       ORDER BY a.created_at DESC
       LIMIT ${limit}`),
  );
}

export async function deleteProject(id: number): Promise<void> {
  await ensureTables();
  await db.execute(sql`UPDATE aik_artifacts SET project_id = NULL WHERE project_id = ${id}`);
  await db.execute(sql`DELETE FROM aik_projects WHERE id = ${id}`);
}

export async function setArtifactProject(artifactId: number, projectId: number | null): Promise<void> {
  await ensureTables();
  await db.execute(sql`UPDATE aik_artifacts SET project_id = ${projectId} WHERE id = ${artifactId}`);
  if (projectId !== null) await db.execute(sql`UPDATE aik_projects SET updated_at = now() WHERE id = ${projectId}`);
}

/** Latest version of each artifact chain in a workspace, newest first. */
export async function listWorkspaceArtifacts(
  classId: number,
  projectId: number | null,
  limit = 100,
): Promise<Omit<ArtifactRow, "content">[]> {
  await ensureTables();
  return rows<Omit<ArtifactRow, "content">>(
    await db.execute(sql`
      SELECT a.id, a.class_id, a.child_id, a.kind, a.title, a.mime, a.summary, a.approved, a.published,
             a.version, a.parent_artifact_id, a.project_id, a.remix_of, a.created_at
        FROM aik_artifacts a
       WHERE a.class_id = ${classId}
         AND a.child_id IS NULL
         AND (${projectId === null} OR a.project_id = ${projectId})
         AND NOT EXISTS (SELECT 1 FROM aik_artifacts b WHERE b.parent_artifact_id = a.id)
       ORDER BY a.created_at DESC
       LIMIT ${limit}`),
  );
}

export async function exportClass(classId: number): Promise<any> {
  await ensureTables();
  const klass = await getClass(classId);
  const children = (await listChildren(classId)).map(({ pin_hash, ...c }) => c);
  const requests = rows<RequestRow>(await db.execute(sql`SELECT * FROM aik_requests WHERE class_id = ${classId} ORDER BY id`));
  const artifacts = rows<ArtifactRow>(await db.execute(sql`SELECT * FROM aik_artifacts WHERE class_id = ${classId} ORDER BY id`));
  const auditRows = rows(await db.execute(sql`SELECT * FROM aik_audit WHERE class_id = ${classId} ORDER BY id`));
  return { exportedAt: new Date().toISOString(), class: klass, children, requests, artifacts, audit: auditRows };
}

/* ------------------------------------------------------------------ *
 * Review queue and audit trail
 *
 * Two things the product promised and did not have a surface for.
 *
 * Media that needs a grown-up's eyes is written with approved = false, and the
 * approve endpoint has existed all along -- but nothing ever listed what was
 * waiting, so a song held for a facilitator to hear was held forever. A gate
 * nobody can open is not a safeguard; it is a leak that happens to be stuck.
 *
 * The audit table has been filling up since the first request. Nothing read it.
 * "An audit line for every request" is only true if someone can read the lines.
 * ------------------------------------------------------------------ */

/** Everything across a facilitator's classes and workspace that is waiting to be approved. */
export async function listPendingApproval(
  facilitatorId: number,
  limit = 100,
): Promise<(Omit<ArtifactRow, "content"> & { class_name: string | null; nickname: string | null })[]> {
  await ensureTables();
  return rows(
    await db.execute(sql`
      SELECT a.id, a.class_id, a.child_id, a.kind, a.title, a.mime, a.summary, a.approved, a.published,
             a.version, a.parent_artifact_id, a.created_at,
             k.name AS class_name, c.nickname
        FROM aik_artifacts a
        JOIN aik_classes k ON k.id = a.class_id
        LEFT JOIN aik_children c ON c.id = a.child_id
       WHERE k.facilitator_id = ${facilitatorId}
         AND a.approved = false
         AND NOT EXISTS (SELECT 1 FROM aik_artifacts b WHERE b.parent_artifact_id = a.id)
       ORDER BY a.created_at ASC
       LIMIT ${limit}`),
  );
}

export type AuditRow = {
  id: number;
  class_id: number | null;
  actor_type: string;
  actor_id: number | null;
  action: string;
  detail: any;
  created_at: string;
  class_name: string | null;
};

/** The audit trail for everything a facilitator is responsible for, newest first. */
export async function listAudit(facilitatorId: number, limit = 200): Promise<AuditRow[]> {
  await ensureTables();
  return rows<AuditRow>(
    await db.execute(sql`
      SELECT t.id, t.class_id, t.actor_type, t.actor_id, t.action, t.detail, t.created_at, k.name AS class_name
        FROM aik_audit t
        JOIN aik_classes k ON k.id = t.class_id
       WHERE k.facilitator_id = ${facilitatorId}
       ORDER BY t.id DESC
       LIMIT ${limit}`),
  );
}

/* ------------------------------------------------------------------ *
 * Screen Time Lounge
 * ------------------------------------------------------------------ */

export type LoungeRow = { id: number; facilitator_id: number; class_id: number | null; title: string; url: string; source: string; note: string; created_at: string };

export async function listLounge(classId: number, facilitatorId: number): Promise<LoungeRow[]> {
  await ensureTables();
  return rows(
    await db.execute(sql`
      SELECT * FROM aik_lounge
       WHERE (facilitator_id = ${facilitatorId} AND class_id IS NULL) OR class_id = ${classId}
       ORDER BY created_at DESC`),
  );
}

export async function listLoungeForFacilitator(facilitatorId: number): Promise<LoungeRow[]> {
  await ensureTables();
  return rows(await db.execute(sql`SELECT * FROM aik_lounge WHERE facilitator_id = ${facilitatorId} ORDER BY created_at DESC`));
}

export async function addLounge(v: { facilitatorId: number; classId: number | null; title: string; url: string; source: string; note: string }): Promise<LoungeRow> {
  await ensureTables();
  return one<LoungeRow>(
    await db.execute(sql`
      INSERT INTO aik_lounge (facilitator_id, class_id, title, url, source, note)
      VALUES (${v.facilitatorId}, ${v.classId}, ${v.title}, ${v.url}, ${v.source}, ${v.note}) RETURNING *`),
  )!;
}

export async function removeLounge(id: number, facilitatorId: number): Promise<boolean> {
  await ensureTables();
  const r = rows(await db.execute(sql`DELETE FROM aik_lounge WHERE id = ${id} AND facilitator_id = ${facilitatorId} RETURNING id`));
  return r.length > 0;
}

/* ------------------------------------------------------------------ *
 * Emoji Playground avatars (avatars.ts)
 * ------------------------------------------------------------------ */
export type AvatarRow = { id: number; class_id: number; child_id: number | null; token: string; media_ref: string; prompt: string; created_at: string };

export async function createAvatar(classId: number, token: string, prompt: string, childId: number | null = null): Promise<AvatarRow> {
  await ensureTables();
  return one<AvatarRow>(
    await db.execute(sql`INSERT INTO aik_avatars (class_id, child_id, token, prompt) VALUES (${classId}, ${childId}, ${token}, ${prompt}) RETURNING *`),
  )!;
}

export async function setAvatarMedia(id: number, mediaRef: string): Promise<void> {
  await db.execute(sql`UPDATE aik_avatars SET media_ref = ${mediaRef} WHERE id = ${id}`);
}

export async function getAvatar(id: number): Promise<AvatarRow | null> {
  await ensureTables();
  return one<AvatarRow>(await db.execute(sql`SELECT * FROM aik_avatars WHERE id = ${id}`));
}

/** Tie a made avatar to the child now using it; a picture made but never used stays unclaimed. */
export async function claimAvatar(id: number, childId: number): Promise<void> {
  await db.execute(sql`UPDATE aik_avatars SET child_id = ${childId} WHERE id = ${id}`);
}

export async function countAvatarsSince(classId: number, minutes: number): Promise<number> {
  await ensureTables();
  const r = one<{ n: number | string }>(await db.execute(sql`SELECT count(*)::int AS n FROM aik_avatars WHERE class_id = ${classId} AND created_at > now() - make_interval(mins => ${minutes})`));
  return Number(r?.n ?? 0);
}

/** Avatars a class made, newest first, for the facilitator's view. */
export async function listAvatars(classId: number, limit = 50): Promise<AvatarRow[]> {
  await ensureTables();
  return rows<AvatarRow>(await db.execute(sql`SELECT * FROM aik_avatars WHERE class_id = ${classId} AND media_ref <> '' ORDER BY id DESC LIMIT ${limit}`));
}
