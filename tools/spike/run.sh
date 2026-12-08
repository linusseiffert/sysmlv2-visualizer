#!/usr/bin/env bash
# Phase-0 spike: downloads the OMG SysML v2 Pilot Implementation (EPL-2.0) Jupyter kernel
# release, which bundles the parser + standard library as one jar, then parses an example model.
set -euo pipefail
cd "$(dirname "$0")"
REL=2026-09.1; VER=0.63.1
mkdir -p vendor
if [ ! -f vendor/sysml/jupyter-sysml-kernel-$VER-all.jar ]; then
  curl -fL -o vendor/kernel.zip \
    "https://github.com/Systems-Modeling/SysML-v2-Pilot-Implementation/releases/download/$REL/jupyter-sysml-kernel-$VER.zip"
  (cd vendor && unzip -oq kernel.zip)
fi
JAR=vendor/sysml/jupyter-sysml-kernel-$VER-all.jar
LIB="$PWD/vendor/sysml/sysml.library"
# The release ships without the precomputed library name index; without it every
# name lookup scans the whole standard library (seconds per small model).
if [ ! -f "$LIB/.index.json" ]; then
  java -cp "$JAR" org.omg.sysml.interactive.SysMLInteractiveLibraryIndexGenerator "$LIB/" 2>&1 | grep -vE '^(SLF4J|WARNING|log4j)' | tail -3
fi
javac -cp "$JAR" -d vendor/classes ParseSpike.java
java -cp "$JAR:vendor/classes" ParseSpike vendor/sysml/sysml.library "${@:-../../examples/vehicle/vehicle.sysml}" 2>&1 | grep -vE '^(SLF4J|WARNING|log4j)'
