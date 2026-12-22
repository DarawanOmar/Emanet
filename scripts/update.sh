#!/usr/bin/env bash
# Updates Emanet on a PM2 server, all in one (README.md, "Update"):
#
#   bash scripts/update.sh
#
# Gets the newest version, installs, updates the database, builds, reloads and
# checks that the app answers. It stops at the first problem, before the
# reload, and is safe to run again.
set -euo pipefail

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

# In a function, so bash has read all of it before git replaces this file.
main() {
  cd "$(git rev-parse --show-toplevel)"
  [ -f ecosystem.config.cjs ] || fail "Run this inside the Emanet folder."
  [ -f .env ] || fail "There is no .env here. Is this the folder Emanet runs from?"
  local tool
  for tool in pnpm pm2 curl; do
    command -v "$tool" >/dev/null || fail "$tool isn't installed, or not for this user."
  done

  say "1/5 Getting the newest version"
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    git status --short --untracked-files=no
    fail "These files were changed on this server. Nothing was updated: undo or save the changes first."
  fi
  local before
  before=$(git rev-parse --short HEAD)
  git fetch origin main
  if git merge-base --is-ancestor HEAD FETCH_HEAD; then
    git merge --ff-only --quiet FETCH_HEAD
  elif ! git merge-base HEAD FETCH_HEAD >/dev/null; then
    # The repository was published again with a new history. The old one stays in a branch.
    git branch "before-update-$(date +%Y%m%d-%H%M%S)"
    git reset --hard --quiet FETCH_HEAD
  else
    fail "This server has commits that GitHub doesn't. Nothing was updated."
  fi
  echo "$before -> $(git log -1 --format='%h %s')"

  say "2/5 Installing packages"
  pnpm install --frozen-lockfile

  say "3/5 Updating the database"
  pnpm db:deploy

  say "4/5 Building"
  pnpm build

  say "5/5 Reloading"
  pm2 reload ecosystem.config.cjs

  local try
  for try in $(seq 30); do
    if curl -fsS --max-time 5 http://127.0.0.1:3100/api/health 2>/dev/null; then
      say "Done: Emanet is updated and running."
      exit 0
    fi
    sleep 2
  done
  curl -sS --max-time 5 http://127.0.0.1:3100/api/health || true
  fail "Updated, but the health check doesn't pass. Look at: pm2 logs --lines 50"
}

main "$@"
