#!/usr/bin/env bash
# Compiles the backend with plain javac (all dependencies come from the pilot jar).
set -euo pipefail
cd "$(dirname "$0")"
./fetch-pilot.sh
rm -rf build && mkdir -p build/classes
javac --release 21 -encoding UTF-8 -Xlint:-options -cp vendor/pilot.jar -d build/classes $(find src/main/java -name '*.java')
cp -r src/main/resources/. build/classes/
jar --create --file build/sysmlviz.jar -C build/classes .
echo "built backend/build/sysmlviz.jar"
