#!/usr/bin/env bash
# Downloads the OMG SysML v2 Pilot Implementation (EPL-2.0) Jupyter-kernel release, which
# bundles parser, model API, standard library (incl. .index.json) and Gson as one jar.
set -euo pipefail
cd "$(dirname "$0")"
REL=${PILOT_RELEASE:-2026-09.1}; VER=${PILOT_KERNEL_VERSION:-0.63.1}
if [ -f vendor/pilot.jar ] && [ -d vendor/sysml.library ]; then exit 0; fi
mkdir -p vendor && tmp=$(mktemp -d)
curl -fsSL -o "$tmp/kernel.zip" \
  "https://github.com/Systems-Modeling/SysML-v2-Pilot-Implementation/releases/download/$REL/jupyter-sysml-kernel-$VER.zip"
unzip -q "$tmp/kernel.zip" -d "$tmp"
mv "$tmp/sysml/jupyter-sysml-kernel-$VER-all.jar" vendor/pilot.jar
rm -rf vendor/sysml.library && mv "$tmp/sysml/sysml.library" vendor/sysml.library
cp "$tmp/LICENSE" vendor/PILOT-LICENSE
rm -rf "$tmp"
