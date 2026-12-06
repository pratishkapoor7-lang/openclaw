#!/usr/bin/env bash
# Alert when the repo's git data plus working tree exceed LIMIT_MB (default 500).
set -euo pipefail
repo="${1:-.}"; limit="${LIMIT_MB:-500}"
mb=$(du -sm "$repo" | cut -f1)
if [ "$mb" -gt "$limit" ]; then
  echo "ALERT: $repo is ${mb}MB (limit ${limit}MB). Possible leaked data or large files."
  git -C "$repo" count-objects -vH || true
  exit 1
fi
echo "OK: $repo is ${mb}MB (limit ${limit}MB)."
