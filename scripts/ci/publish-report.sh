#!/usr/bin/env bash
# Copies a report directory to the ci-reports branch under reports/<commit>/<dest>, so the results can be read back
# without the Actions API (which this environment cannot use). Uses the workflow's GITHUB_TOKEN. Nothing secret is written.
set -euo pipefail
SRC="${1:?usage: publish-report.sh <dir> <dest>}"
DEST="${2:?usage: publish-report.sh <dir> <dest>}"
: "${GITHUB_TOKEN:?}" "${GITHUB_REPOSITORY:?}" "${GITHUB_SHA:?}"
TMP="$(mktemp -d)"
REMOTE="https://github.com/${GITHUB_REPOSITORY}.git"
AUTH="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GITHUB_TOKEN" | base64 -w0)"
if ! git -c "http.extraheader=${AUTH}" clone -q --depth 1 --branch ci-reports "$REMOTE" "$TMP/r" 2>/dev/null; then
  git init -q "$TMP/r"
  git -C "$TMP/r" checkout -q --orphan ci-reports
  git -C "$TMP/r" remote add origin "$REMOTE"
fi
mkdir -p "$TMP/r/reports/$GITHUB_SHA/$DEST"
cp -r "$SRC"/. "$TMP/r/reports/$GITHUB_SHA/$DEST/"
cd "$TMP/r"
git add -A
git -c user.name=github-actions -c user.email=github-actions@users.noreply.github.com commit -q -m "CI report $DEST for $GITHUB_SHA"
git -c "http.extraheader=${AUTH}" push -q origin HEAD:refs/heads/ci-reports
echo "published reports/$GITHUB_SHA/$DEST"
