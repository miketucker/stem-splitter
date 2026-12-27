#!/bin/sh
# Static site -> dist/ (no bundler: the app is plain HTML and ES modules).
set -eu
cd "$(dirname "$0")/.."
rm -rf dist
cp -R src dist
cp LICENSE dist/
touch dist/.nojekyll
echo "built dist/"
