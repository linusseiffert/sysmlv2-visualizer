#!/usr/bin/env bash
# Builds and runs the backend against ./data (local development).
set -euo pipefail
cd "$(dirname "$0")"
./build.sh >/dev/null
export DATA_DIR=${DATA_DIR:-../data} EXAMPLES_DIR=${EXAMPLES_DIR:-../examples}
exec java -Xss8m -cp build/sysmlviz.jar:vendor/pilot.jar sysmlviz.Main 2>&1 | grep --line-buffered -vE '^(SLF4J|WARNING|log4j)'
