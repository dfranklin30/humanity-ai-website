# Building the AI for Kids hub with us

Welcome. This repo is the whole of humanityplusai.org, and the part you are
here for is the **AI for Kids hub**: the kids' Studio rooms, the facilitator
Hub and the class dashboard at https://aiforkids.humanityplusai.org.

This page gets you from nothing to a running copy on your own laptop, in
**mock mode** (canned AI answers, so you need no API keys and nothing you do
can cost money or reach a child). It then explains how changes get reviewed
and shipped.

## 1. The one rule

**Merging to `main` deploys to production** within about ten minutes
(GitHub Actions builds the Docker image and updates the Azure Container Apps
`humanity-ai` and `aiforkids`). Real children and facilitators use that site.

So: never push to `main`. Work on a branch, open a pull request, and Danielle
merges it. `main` is protected to enforce this.

## 2. One-time setup (about 20 minutes)

You need a Mac or Linux machine (Windows works under WSL2).

```bash
# 1. Git, Node 24 and pnpm
#    macOS: brew install git node@24    (or use nvm: nvm install 24)
node -v            # must print v24.x
corepack enable    # gives you pnpm at the version this repo pins (pnpm 12)

# 2. PostgreSQL (any version 15+)
#    macOS: brew install postgresql@17 && brew services start postgresql@17
#    Ubuntu: sudo apt install postgresql && sudo systemctl start postgresql
createuser aik
createdb -O aik aik

# 3. ffmpeg (optional: only Video Maker's final cut needs it)
#    macOS: brew install ffmpeg

# 4. The code
git clone https://github.com/dfranklin30/humanity-ai-website.git
cd humanity-ai-website
pnpm install
```

If your Postgres is somewhere else, set `DATABASE_URL` before step 3 below,
for example `export DATABASE_URL=postgres://aik@127.0.0.1:5432/aik`.

## 3. Run the hub locally

```bash
./scripts/local-kids.sh
```

That builds the shared libraries, the website bundle and the API server,
creates the database tables, and starts the kids app in mock mode on
http://localhost:5055. The first run takes a few minutes; later runs are
faster.

Then:

- Open http://localhost:5055/aiforkids/hub and sign in as
  `facilitator@example.com` with password `letmein123` (the script creates
  this account on first start; see `AIK_BOOTSTRAP_FACILITATOR` in the script
  to change it).
- In the Hub, open **Classes**, make a class, and note its class code.
- Open http://localhost:5055/aiforkids/studio in a private window and join
  as a child with that class code to see the kids' side.

After you change code, stop the server (Ctrl-C) and run the script again.
There is no hot reload on purpose: the server serves the built website
exactly the way production does, so what you see is what ships.
`./scripts/local-kids.sh --no-build` skips the build when you only changed
the database or the environment.

Mock mode cheats you should know: in an order, the token `[[unsafe]]` stands
in for a content-safety hit and `[[jailbreak]]` for a prompt attack, so you
can exercise the screening and hold-for-facilitator paths without real
models. `AIK_MOCK_AI` is ignored in production builds.

### Working against real AI models (optional)

Mock mode covers almost all UI and pipeline work. If a change needs a real
model answer, ask Danielle for a scoped Anthropic key and set
`AIK_MOCK_AI=false AIK_ANTHROPIC_API_KEY=...` when running the script. Never
commit a key, never put one in `.claude/launch.json`, and never use
production's keys (they live only in Azure Key Vault).

## 4. Where things live

| Path | What it is |
|---|---|
| `artifacts/humanity-ai-website/src/aiforkids/` | Kids hub front end (React + Vite + Tailwind). `studio/` is the rooms, `pages/` the Hub and dashboard, `content/` the week modules |
| `artifacts/api-server/src/aik/` | Kids hub back end (Express 5). `routes.ts` is the API, `pipeline.ts` the order pipeline, `modes.ts` the per-room prompts, `safety.ts` screening, `config.ts` every `AIK_*` setting |
| `artifacts/api-server/src/aik/ARCHITECTURE.md` and `README.md` | Read these first. The two-app layout, the guardrails, the Remix workflow, every room |
| `lib/db/src/schema/` | Database schema (Drizzle). All kids tables start with `aik_` |
| `artifacts/api-server/src/*.ts` (not `aik/`) | The main website: blog, events, donations, newsletter. Usually not your concern |
| `artifacts/humanity-ai-mobile/`, `artifacts/mockup-sandbox/` | Mobile app and a scratch sandbox. Not deployed by the workflow; leave alone |
| `deploy/AZURE_RUNBOOK.md` | How production is hosted. Danielle runs this; you do not need Azure access |
| `.github/workflows/deploy-azure.yml` | The deploy. Runs on every push to `main` except docs-only changes |

The same Docker image runs as two apps: `APP_ROLE=site` is the marketing
site, `APP_ROLE=kids` is the hub. The local script runs the `kids` role.

## 5. Making a change

```bash
git checkout main && git pull
git checkout -b feature/short-name-YYYYMMDD     # e.g. feature/quest-answers-20270105
# ... edit, run ./scripts/local-kids.sh, click through what you changed ...
pnpm run typecheck                              # must pass
pnpm --filter @workspace/api-server test        # server unit tests (needs Postgres)
git add -A && git commit -m "Room name: what changed and why"
git push -u origin HEAD
gh pr create --fill                             # or open the PR on GitHub
```

Pull request expectations:

- **Small and single-purpose.** One room or one behaviour per PR.
- **Say how you tested it.** "Ran locally in mock mode, made a class, joined
  as a child, ordered a game" is perfect. A screenshot of the UI helps.
- **Kids' safety is not negotiable.** Anything a child types goes through the
  pipeline (PII catcher, blocklist, Content Safety, output screening). Do not
  add a route that bypasses it, do not loosen a screen, do not add a
  third-party script to the kids host, and do not log a child's words. If a
  change touches `safety.ts`, `pipeline.ts`, `autofix.ts` or the game sandbox, say so
  in the PR title.
- **Voice is ElevenLabs.** Read-aloud and narration use the house ElevenLabs
  voice; do not add browser speech synthesis.
- **Robotics is LEGO SPIKE only.** No micro:bit work.
- **No new dependencies without asking.** `pnpm-workspace.yaml` enforces a
  one-day minimum release age on packages for supply-chain safety; leave that
  alone.
- **Danielle merges.** She reviews, may ask for changes, and merges when
  ready. The deploy is automatic from there; watch the Actions tab if you want
  to see it land.

## 6. Using Claude Code or another AI assistant

Most of this codebase was written with Claude Code, and you are welcome to do
the same. Two habits keep it safe:

- Point it at `artifacts/api-server/src/aik/ARCHITECTURE.md` and this file
  before asking for anything.
- Let it build and run the local script, but **you** open the pull request
  and **you** read the diff before pushing. Treat "merge" as a word only
  Danielle says.

## 7. Getting help

- Questions, ideas, and "is anyone already doing X": open a GitHub issue or
  message Danielle (danielle@humanityplusai.org).
- Facilitator how-to video (what the Hub looks like in use):
  https://drive.google.com/file/d/1SMYHbXuDpSs4XY5RU9Fg2liPIXxRIpx0/view
- The live hub: https://aiforkids.humanityplusai.org/aiforkids/hub
