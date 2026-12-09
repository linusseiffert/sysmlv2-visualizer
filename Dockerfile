# syntax=docker/dockerfile:1
# Multi-platform: the build stages run on the build machine's own platform (their output, a JS
# bundle and jars, runs anywhere); only the runtime stage is per target platform (amd64, arm64)
# and it runs no commands, so cross-building needs no emulation.
# BUILDPLATFORM is set by BuildKit (docker buildx); the legacy builder (Docker without the buildx
# plugin) leaves it empty, hence the linux/amd64 fallback.

# --- frontend + render package -------------------------------------------------------
FROM --platform=${BUILDPLATFORM:-linux/amd64} node:26-slim AS web
WORKDIR /src
COPY package.json package-lock.json ./
COPY render/package.json render/
COPY frontend/package.json frontend/
RUN npm ci --no-audit --no-fund
COPY render render
COPY frontend frontend
RUN npm run build

# --- backend (plain javac against the OMG pilot implementation jar) -----------------
FROM --platform=${BUILDPLATFORM:-linux/amd64} eclipse-temurin:21-jdk AS backend
# retries: an Ubuntu mirror in the middle of a sync serves package lists of the wrong size for a while
RUN for i in 1 2 3; do apt-get -o Acquire::Retries=5 update && break; sleep 20; done \
 && apt-get -o Acquire::Retries=5 install -y --no-install-recommends unzip curl && rm -rf /var/lib/apt/lists/*
WORKDIR /src/backend
ARG PILOT_RELEASE=2026-09.1
ARG PILOT_KERNEL_VERSION=0.63.1
COPY backend/fetch-pilot.sh ./
RUN PILOT_RELEASE=$PILOT_RELEASE PILOT_KERNEL_VERSION=$PILOT_KERNEL_VERSION ./fetch-pilot.sh
COPY backend/build.sh ./
COPY backend/src src
RUN ./build.sh

# --- Node for server-side SVG/PDF export (target platform; only its binary is copied) -----
FROM node:26-slim AS node

# --- runtime ---------------------------------------------------------------------------
FROM eclipse-temurin:21-jre
LABEL org.opencontainers.image.title="sysmlv2-visualizer" \
      org.opencontainers.image.description="Automatic diagrams for textual SysML v2 models" \
      org.opencontainers.image.source="https://github.com/linusseiffert/sysmlv2-visualizer" \
      org.opencontainers.image.licenses="GPL-3.0-or-later"
WORKDIR /app
COPY --from=backend /src/backend/vendor/pilot.jar /src/backend/vendor/PILOT-LICENSE vendor/
COPY --from=backend /src/backend/vendor/sysml.library vendor/sysml.library
COPY --from=backend /src/backend/build/sysmlviz.jar ./
COPY --from=web /src/frontend/dist static
# export: the render package (run by Node with type stripping) and its only dependency
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/lib/*-linux-gnu/libatomic.so.1* /usr/local/lib/node/
COPY --from=web /src/render/src render/src
COPY --from=web /src/render/scripts/export-cli.ts render/scripts/
COPY --from=web /src/render/package.json render/
COPY --from=web /src/node_modules/elkjs render/node_modules/elkjs
COPY examples examples
COPY LICENSE NOTICE THIRD_PARTY_NOTICES.md ./
ENV PORT=8080 DATA_DIR=/data SYSML_LIBRARY=/app/vendor/sysml.library STATIC_DIR=/app/static EXAMPLES_DIR=/app/examples LINK_ROOT=/host RENDER_CLI=/app/render/scripts/export-cli.ts LD_LIBRARY_PATH=/usr/local/lib/node \
    JAVA_TOOL_OPTIONS="-Xss8m -XX:MaxRAMPercentage=75"
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD curl -fs localhost:8080/api/health || exit 1
CMD ["java", "-cp", "/app/sysmlviz.jar:/app/vendor/pilot.jar", "sysmlviz.Main"]
