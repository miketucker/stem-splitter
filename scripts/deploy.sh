#!/bin/sh
# Build, then commit dist/ to the gh-pages branch and push it.
set -eu
cd "$(dirname "$0")/.."
sh scripts/build.sh
idx=$(mktemp -u)
trap 'rm -f "$idx"' EXIT
GIT_INDEX_FILE="$idx" git --work-tree=dist add -A -f
tree=$(GIT_INDEX_FILE="$idx" git write-tree)
git fetch -q origin gh-pages 2>/dev/null && parent="-p $(git rev-parse FETCH_HEAD)" || parent=""
commit=$(git commit-tree "$tree" $parent -m "Deploy $(git rev-parse --short HEAD)")
git push origin "$commit:refs/heads/gh-pages"
