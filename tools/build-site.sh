#!/usr/bin/env bash
# Copies the files the web app needs into _site, ready for any static web host.
#   bash tools/build-site.sh
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf _site
mkdir _site
cp -r index.html style.css src vendor LICENSE.txt THIRD-PARTY-NOTICES.txt _site/
# A fork publishes its own copy, so its notices must point at its own source code.
if [ -n "${GITHUB_REPOSITORY:-}" ]; then
  sed -i "s#davidpyo/dart-auto-shot-plotter#$GITHUB_REPOSITORY#g" _site/THIRD-PARTY-NOTICES.txt
fi
echo "Site is in _site ($(du -sh _site | cut -f1))"
