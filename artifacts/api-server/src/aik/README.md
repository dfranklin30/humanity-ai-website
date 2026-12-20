# Kids AI Studio (`/aiforkids/studio`)

A guarded, facilitator-supervised space where children in grades 3–5 direct AI
through purpose-built studios. This folder is the server side; the browser
side lives in `artifacts/humanity-ai-website/src/aiforkids/studio/`.
Design rationale: the *Kids AI Studio — Platform Design Brief* and
*AI Stack and Licensing* docs in the Humanity+AI Claude project.

## Studios (modules)

| Studio | Interaction | Model tier | Output |
|---|---|---|---|
| 🎮 Game Maker | Director's Orders + helper chat | default (Claude) | single-file HTML game in a locked sandbox, run and repaired before delivery |
| 📚 Story Maker | Orders + chat | default + image + TTS | a picture book: cover, six illustrated pages with the same hero, read-aloud narration, PDF (facilitator-approved) |
| 🎨 Prompt Craft | Orders | fast | assembled prompt + image (facilitator-approved) |
| 🧭 Quest Helper | Orders + chat | default | fact list / quiz / outline with "check me" flags |
| 🎬 Video Maker | Orders | default + video model + TTS | three Sora shots cut into one movie with a title card and narration, every frame screened (facilitator-approved) |
| 🤖 Robotics Lab | Mission + chat | default | a LEGO SPIKE build mission for the class's kit (Prime or Essential): build steps, code steps with three hints and "show me", tests; progress saved per step; facilitators get the answer key |
| 📝 Homework Help | chat only | fast | Socratic tutoring, step by step, never just the answer |

Every studio runs through the same pipeline: structured input → PII catcher →
blocklist → Azure AI Content Safety + Prompt Shields → model → output screening
→ code scan (games/robots) → artifact. See `ARCHITECTURE.md` for the two-app
layout, the media store and the finished-product pipelines. Media (images, video) is held for
facilitator approval before a child sees it. Chats are turn-limited per session
and every turn is screened both ways and shown on the facilitator dashboard.

## Finish every order (autofix)

A screening hit used to end an order: the child saw "try a different idea" and
nothing was made. Now the pipeline repairs and keeps going (`autofix.ts`):

| Where it stopped | What happens now |
|---|---|
| Private details in the order | They are taken out; the order runs |
| Blocklist or Content Safety hit on the order | The order is rewritten kid-safe by the fast model (keeping the idea), screened again, and runs |
| The model's own filter, a redirect, output screening | Generated again with a gentler instruction, up to `AIK_AUTOFIX_TRIES` (default 2) |
| A refused book page or movie keyframe | Redrawn gentler once, then that one picture is skipped; the words stay |
| A refused or flagged movie shot | Refilmed gentler once, then that shot is dropped; the rest is cut |
| A game that fails its checks, a text provider hiccup | Plain build as a second chance; two quiet retries before the fallback provider |

**Always finish** (`AIK_ALWAYS_FINISH`, default on): no order waits for a
facilitator and none dies on a screening blip. After the gentle repairs, one
clearly **safe take** rewrites the order (or the reply) into a wholesome version
that keeps the hero and setting; a prompt-attack verdict on a child's words is
rewritten like any other hit. Screening that cannot be reached is retried three
times over ~7 s, then skipped with a `content_safety_skipped` flag (the PII
catcher, the blocklist and the model's own kid-safe rules still apply). Media
is delivered on arrival (`AIK_CLASS_AUTO_APPROVE`, default on). Only a child
who is hurting (care alert) gets a different path. If even the safe take does
not pass, the order ends as "try a fresh idea", never as a wait.
Set `AIK_ALWAYS_FINISH=false` to get the hold-for-facilitator behaviour back. When the
repairs run out, a class order is **held** for the facilitator, never silently
blocked, so the child's idea is not lost. Every repair is a flag
(`layer: "autofix"`, blue on the dashboard) and an audit event
(`request_autofixed`), and the child's result note says what changed. The
facilitator approval gate for generated media is unchanged. `AIK_AUTOFIX=false`
turns all of it off.

Tests: `autofix.test.ts` (unit), `autofix.e2e.ts` (mock, end to end: repaired →
done; PII → done; attack → blocked; repairs used up → held; every studio twice
from the Hub), and `soak.e2e.ts` (a real deployment: every studio, N rounds,
from a facilitator's Hub, reports what came back).

### When the video model is gone

Sora 2 on Azure was retired on 2026-11-02 and the deployment flipped to
"Disabled"; every shot failed with `400 BadRequestForDependentService`. The
pipeline now recognises that (`isDeploymentDown` in `ai.ts`), remembers it for
`AIK_VIDEO_OUTAGE_MINUTES` (default 15), and during that time Video Maker
delivers the storyboard at once with an honest note, without paying for
keyframes, a poster or nine failed submits. `/api/aik/config` shows
`capabilities.video.outage` so the Hub can say so. Even then, Video Maker
still makes a movie when pictures and ffmpeg are available: each shot's
screened keyframe is brought to life with a slow push-in, narrated and cut
behind the title card (`animateStill` in `ffmpeg.ts`; `madeWith.stills`).
The replacement camera is **Runway** (`AIK_VIDEO_PROVIDER=runway`,
`AIK_RUNWAY_API_KEY` from Key Vault): image-to-video with `gen4_turbo` from
each shot's keyframe, so the hero stays the same across shots, and `gen4.5`
text-to-video for a shot with no keyframe. Runway's own moderation refusals
(`SAFETY.*`) count as screening hits; a bad key or empty credits pause movies
the same way a dead deployment does. `fal` is also wired.

## Export: every piece as a file

`GET /api/aik/artifacts/:id/export` returns one file to keep for any kind of
piece (`export.ts`): the game (.html), the book (.pdf), a printable quest sheet
with its answer key, a robot build sheet with the code, the picture, the song,
the movie (or a printable storyboard), a chat transcript, the hero's portrait.
Every result card shows the same **Export** button, next to "The words (.txt)".
Bundles: `GET /api/aik/child/export.zip` (a child's portfolio),
`GET /api/aik/facilitator/classes/:id/export.zip` (a whole class, one folder
per child) and `GET /api/aik/hub/export.zip` (the Hub workspace); each ZIP has
an `index.txt`. The ZIP writer is in-house (store only), so no new dependency.

## The Hub (`/aiforkids/hub`)

The staff side. One signed-in place where Humanity + AI does its own AI work:
every tool as a no-code form, every result filed under a project, the eight
week modules of *Make It With AI* with their run-sheets, and the way into the
class dashboard.

A **workspace** is a class row with `kind = 'workspace'` and no children — one
per facilitator, created on first visit. Staff requests therefore run the
identical pipeline: PII catcher, blocklist, Content Safety, prompt shields,
output screening, game code scan and audit log all apply to adult work exactly
as they do to a child's. Only the limits differ:

| | Children | Staff Hub |
|---|---|---|
| Modules | all (the class code is the only key; the facilitator can close the Studio) | all |
| Orders per session | ticket limit (2 by default) | unlimited |
| Field length | 160 chars (`maxFieldChars`) | 1,200 (`staffFieldChars`) |
| Chat length | 300 chars | 4,000 (`staffChatChars`) |
| Images / video | held for facilitator approval | approved on arrival |
| Screening | full | full — identical |

Endpoints live under `/api/aik/hub` and all require a facilitator session.

**Several facilitators per class.** The adult who creates a class owns it
(`aik_classes.facilitator_id`); anyone who runs it can add more adults by their
sign-in email (`aik_class_facilitators`, `POST/DELETE
/facilitator/classes/:id/facilitators`). They need an account with facilitator
access first (🔑 People, or an admin's "Add a facilitator", which makes a
facilitator who can sign in at once). Co-facilitators see the same roster, feed,
approvals and settings; only the owner or an admin can take someone else off.

**Games.** Every game frame gets on-screen controls (a D-pad and an A button,
shown on touch screens and behind a 🎮 switch elsewhere) and joystick/gamepad
support, injected inside the sandbox by `studio/gameControls.ts`; both send the
arrow keys and Space the game already listens for. A classmate's game opened in
the Hub Arcade (or anything in the Gallery) has a "Make your own version" row
that remixes it into any room. Adventures read each page aloud in the house
ElevenLabs voice (`POST /artifacts/:id/speak-page`).
`aik_projects` groups artifacts; `aik_artifacts.project_id` is the link.
Week modules render at `/aiforkids/week/1..8` and `/aiforkids/hub/week/1..8`,
both behind the same sign-in.

## Robotics Lab: LEGO SPIKE build missions

A robot is not handed over finished. The model writes a **mission** for the
class's LEGO SPIKE set (`aik_classes.robot_kit`: `spike_prime` or
`spike_essential`, set on the class dashboard): build steps, code steps and
tests (`robotMissionPrompt` in `modes.ts`, cleaned by `cleanMission` in
`pipeline.ts`). The child does every step in the SPIKE app, which opens in its
own window beside the Studio (spike.legoeducation.com cannot be framed).

- Code steps climb a help ladder: hint 1 (which palette, by colour), hint 2
  (which block), hint 3 (the exact block), then "show me" for that step's
  blocks. `applyStepAction` holds the rules; `aik_robot_progress` stores one
  row per step (words only).
- `GET/POST /child/robots/:id/progress` (own robot only),
  `GET /facilitator/robots/:id/progress`; the class detail carries `robots`
  and the feed sends `{type:"coach"}` so the roster chip updates live.
- Facilitators and the staff Hub see the answer key; the kids' printed card
  has goals and hints 1–2, the facilitator export adds hint 3 and the program.
- In Robotics Lab "LEGO" is not screened as a brand (`screeningText`), and
  fixed-choice values are never screened anywhere: they are our own words.
- Robots made before missions keep their old view and their old change prompt.
- **"I'm stuck"** opens the helper chat on that step: the chat carries
  `coachRobot`/`coachStep`, and `robotCoachStep` loads the child's own robot,
  the step and the hints they have opened into the prompt
  (`robotCoachPrompt`). Before hint 2 the helper may not say the block; a reply
  that does (`leaksBlocks`) is rewritten once, then replaced. A test that went
  wrong ("It spun in circles") is sent to the helper straight away. Care
  checks, screening, turn limits and the feed are the same as any chat.
- **📸 Check my build** (`POST /child/robots/:id/check`, build steps only): the
  photo is made small in the browser, screened by Content Safety (fails closed
  where screening is required), looked at once by the vision model against
  that step's check question (`checkBuildPhoto`), and dropped. A person in view
  gets "try again with just your robot"; anything unreadable becomes "check it
  with your eyes". Only the verdict's words are kept on the step;
  `robotPhotoChecksPerStep` (12) caps it.

## The Remix workflow for children (`/aiforkids/studio` → Remix)

The same cycle staff have in the Hub, kid-sized: make a hero (`POST /child/heroes`),
put them in a storybook / language book / movie / game / song / picture
(`POST /child/remix/suggest` fills the room's form; the order then carries
`remixFrom`), remix any saved piece into any other room, or ask for ideas
(`POST /child/remix/ideas`). A child may remix their own pieces or anything a
classmate put in the Arcade. Each step is one Director's Order; the default is
12 per session (`defaultTicketLimit`), and classes still on the old default of 2
were moved up once (`aik_classes.limits_v`).

Pictures, clips and songs a child makes are theirs straight away: Content
Safety screened them when they were generated, and the facilitator can still
pull anything from the dashboard. Set `AIK_CLASS_AUTO_APPROVE=false` to hold
every one for a click in the Review queue again.

## Turning it on

The Studio is **off** unless `AIK_ENABLED=true`. With it off, nothing under
`/api/aik` is mounted and the pages show "The Studio isn't open right now."

Container App env vars (secrets via Key Vault `secretref`). One organizational
key per provider; children never hold licenses.

| Variable | Purpose |
|---|---|
| `AIK_ENABLED` | `true` to mount the API |
| `APP_ROLE` | `kids` on the kids Container App, `site` on the website, unset = both in one process (see `../role.ts`) |
| `KIDS_ORIGIN` | where the site redirects Studio pages (default `https://aiforkids.humanityplusai.org`) |
| `AIK_TEXT_FALLBACK_PROVIDER` | second text provider on outage/429/timeout (default: whichever other provider is configured) |
| `AIK_AZURE_USE_IDENTITY` | `true`: Azure OpenAI via the app's managed identity, no key |
| **Media store** | |
| `AIK_MEDIA_ACCOUNT`, `AIK_MEDIA_CONTAINER` | storage account + private container (default `aik-media`), written with the managed identity (Storage Blob Data Contributor) |
| `AIK_MEDIA_CONNECTION_STRING` | alternative to the account + identity. Unset both: media stays inline (local only) |
| **Finished products** | |
| `AIK_BOOK_PAGES` | pages per picture book (default 6) |
| `AIK_IMAGE_REFERENCE` | `true` (default): the cover is passed as a reference image so the hero stays consistent |
| `AIK_VIDEO_SHOTS`, `AIK_VIDEO_SHOT_SECONDS`, `AIK_VIDEO_SIZE`, `AIK_FFMPEG` | shots per movie (default 3, max 4); seconds per shot, `4`, `8` or `12` (default 8; with the 3 s title card, 3 × 8 s is a 27 s movie); output size (default `1280x720`; Sora 2 also takes `720x1280`); ffmpeg path. Each shot is billed by the second and every second is screened as a frame, so longer shots cost more and take longer. |
| `AIK_KIDS_VERIFY_GAMES` | `true` (default): children's games are run, checked and repaired before delivery |
| `AIK_BOOTSTRAP_FACILITATOR` | `email:password` — creates the first (admin) facilitator if none exist. Remove after first sign-in and change the password from the dashboard. |
| **Text (Claude)** | |
| `AIK_TEXT_PROVIDER` | `anthropic` (default when the key is set) · `azure` · `oss` |
| `AIK_ANTHROPIC_API_KEY` | key from the Humanity+AI Anthropic organization |
| `AIK_ANTHROPIC_MODEL` / `AIK_ANTHROPIC_FAST_MODEL` | default `claude-sonnet-4-5` / `claude-haiku-4-5` (fast tier: chat turns, Homework Help, Prompt Craft) |
| **Open-source text** (any OpenAI-compatible endpoint: Azure AI Foundry MaaS, Groq, Together, Fireworks, OpenRouter, self-hosted vLLM) | |
| `AIK_OSS_BASE_URL`, `AIK_OSS_API_KEY`, `AIK_OSS_MODEL` | e.g. Foundry endpoint + `Llama-4-Maverick` / `gpt-oss-120b` / `Qwen3` |
| `AIK_OSS_TEXT_PROVIDER` | which provider serves modules marked `tier: "oss"` (default `oss` when configured) |
| **Images** | |
| `AIK_IMAGE_PROVIDER` | `azure`, `oss` (Azure AI Foundry / any OpenAI-compatible images endpoint) or `fal` |
| `AIK_OSS_IMAGE_BASE_URL`, `AIK_OSS_IMAGE_API_KEY`, `AIK_OSS_IMAGE_MODEL` | open-source image model, e.g. a Foundry FLUX.1 deployment. Falls back to the `AIK_OSS_*` text endpoint and key when not set separately. |
| `AIK_AZURE_OPENAI_ENDPOINT`, `AIK_AZURE_OPENAI_API_KEY`, `AIK_AZURE_OPENAI_IMAGE_DEPLOYMENT`, (`AIK_AZURE_OPENAI_TEXT_DEPLOYMENT`, `AIK_AZURE_OPENAI_API_VERSION`) | Azure OpenAI |
| `AIK_FAL_KEY`, `AIK_FAL_IMAGE_MODEL` (default `fal-ai/flux/schnell`) | fal.ai |
| **Video** | |
| `AIK_VIDEO_PROVIDER` | `oss` (Sora 2 on Azure AI Foundry, the production setting), `fal` or `none` |
| `AIK_OSS_VIDEO_BASE_URL`, `AIK_OSS_VIDEO_API_KEY`, `AIK_OSS_VIDEO_MODEL` | Foundry `…/openai/v1` endpoint, key, and the Sora deployment name (`sora-2`). One job per shot; the wait budget is `videoTimeoutMs`, 4–8 minutes depending on shot length |
| `AIK_FAL_VIDEO_MODEL` | default `fal-ai/ltx-video` (open-source text-to-video). Verify the model id on fal.ai before enabling. |
| **Music / voice** | |
| `AIK_MUSIC_PROVIDER` | `elevenlabs`, `fal` (`AIK_FAL_MUSIC_MODEL`, default `fal-ai/stable-audio`) or `none` |
| `AIK_TTS_PROVIDER` | `azure` (Azure AI Speech) · `elevenlabs` · `none` |
| `AIK_AZURE_SPEECH_KEY`, `AIK_AZURE_SPEECH_REGION`, `AIK_AZURE_SPEECH_VOICE` | Azure AI Speech. **The same multi-service AIServices resource that serves Content Safety also serves Speech**, so "Read it to me" needs no new vendor — reuse that key and its region. Default voice `en-US-AvaMultilingualNeural`. |
| `AIK_ELEVENLABS_API_KEY`, `AIK_ELEVENLABS_VOICE_ID` | ElevenLabs alternative |
| Language Passport | Word recordings use `AIK_ELEVENLABS_VOICE_ID` with the language enforced (`eleven_flash_v2_5` + `language_code`; `eleven_v3` for Swahili), falling back to `eleven_multilingual_v2`, then to Azure Speech's native voice for that language. The API key needs Text to Speech and Voices (read) access. |
| **Screening** | |
| `AIK_CONTENT_SAFETY_ENDPOINT`, `AIK_CONTENT_SAFETY_KEY` | Azure AI Content Safety |
| `AIK_REQUIRE_CONTENT_SAFETY` | default `true` in production: fail closed |
| `AIK_MOCK_AI` | `true` returns canned results, non-production only |

Anthropic's *Guidelines for organizations serving minors* apply when Claude is
the provider: age gating, content moderation, monitoring/reporting, AI
disclosure, and a public COPPA compliance statement. The Studio implements the
first four (roster + consent gate, Content Safety + blocklist, dashboard + audit
log, disclosure text on the sign-in and chat screens); the public statement
belongs at `/aiforkids/privacy`.

## Files

- `config.ts` — env, provider selection by capability, limits
- `ai.ts` — provider adapters: Anthropic, OpenAI-compatible (OSS), Azure OpenAI, fal.ai queue, ElevenLabs
- `store.ts` — Postgres tables (`aik_*`, additive `CREATE TABLE IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`)
- `safety.ts` — PII catcher, blocklist, Content Safety + Prompt Shields, output screening, code scan, CSP hardening
- `modes.ts` — the studios: fields, personas, system prompts, output parsing
- `pipeline.ts` — request lifecycle (orders and chat turns), media approval gate, live-feed bus
- `book.ts`, `bookpdf.ts` — Story Maker's picture book: writing, illustrating, narrating, PDF
- `movie.ts`, `ffmpeg.ts` — Video Maker's movie: shots, frame screening, the cut
- `forge.ts` — plan → build → run → repair (→ critique → polish) for games; critique-and-polish for JSON studios
- `media.ts` — the blob store for generated media and the `aik://` reference scheme
- `routes.ts` — HTTP API under `/api/aik`

## Local test

```
AIK_ENABLED=true AIK_MOCK_AI=true AIK_REQUIRE_CONTENT_SAFETY=false \
AIK_BOOTSTRAP_FACILITATOR="you@example.org:a-long-test-password" \
DATABASE_URL=... SESSION_SECRET=... PORT=8080 node dist/index.mjs
```

Sign in at `/aiforkids/facilitator`, create a class, add a child with a PIN and
then have the child sign in at `/aiforkids/studio` with the class code and a nickname (no PIN).

## Privacy rules baked in

Child rows hold nickname, avatar, PIN hash, consent flag and class only. Never
add a column for a legal name, email, birth date, photo, voice or address.
Consent is recorded on the roster for your records. Every order, chat turn,
result and facilitator action is logged in `aik_audit`; a facilitator can
export or permanently delete a class from the dashboard. Children's voices are
never recorded; read-aloud is one-way.
