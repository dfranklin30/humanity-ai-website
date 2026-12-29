#!/bin/bash
# Build and run the AI for Kids hub locally in MOCK mode (no AI keys needed).
#
#   ./scripts/local-kids.sh            build everything, then start on http://localhost:5055
#   ./scripts/local-kids.sh --no-build just start (use after a server-only change you built yourself)
#
# Needs: Node 24, pnpm (corepack), a local Postgres with a database the
# DATABASE_URL below can reach. See CONTRIBUTING.md for the one-time setup.
set -euo pipefail
cd "$(dirname "$0")/.."

export PORT="${PORT:-5055}"
export DATABASE_URL="${DATABASE_URL:-postgres://aik@127.0.0.1:5432/aik}"
# First facilitator account, created on startup if none exists. Change it if you like.
export AIK_BOOTSTRAP_FACILITATOR="${AIK_BOOTSTRAP_FACILITATOR:-facilitator@example.com:letmein123}"

if [ "${1:-}" != "--no-build" ]; then
  echo "==> shared libs"
  pnpm exec tsc --build
  echo "==> website bundle"
  BASE_PATH=/ pnpm --filter @workspace/humanity-ai-website run build
  echo "==> API server"
  pnpm --filter @workspace/api-server run build
  rm -rf artifacts/api-server/dist/public
  cp -r artifacts/humanity-ai-website/dist/public artifacts/api-server/dist/public
fi

echo "==> database tables"
pnpm --filter @workspace/db push

echo
echo "AI for Kids hub (mock AI) -> http://localhost:$PORT/aiforkids/hub"
echo "Facilitator sign-in:        ${AIK_BOOTSTRAP_FACILITATOR%%:*}  (password after the colon in AIK_BOOTSTRAP_FACILITATOR)"
echo

cd artifacts/api-server
APP_ROLE=kids NODE_ENV=development APP_ENV=development \
AIK_ENABLED=true AIK_MOCK_AI=true AIK_REQUIRE_CONTENT_SAFETY=false AIK_CLASS_AUTO_APPROVE=true \
SESSION_SECRET=local-test-only-not-a-secret \
KIDS_ORIGIN="http://localhost:$PORT" APP_URL="http://localhost:$PORT" AIK_PUBLIC_URL="http://localhost:$PORT" \
exec node --enable-source-maps ./dist/index.mjs
