# syntax=docker/dockerfile:1
# Multi-platform: the build stages run on the build machine's own platform (their output, a JS
# bundle and jars, runs anywhere); only the runtime stage is per target platform (amd64, arm64)
# and it runs no commands, so cross-building needs no emulation.

# --- frontend + render package -------------------------------------------------------
FROM --platform=$BUILDPLATFORM node:26-slim AS web
WORKDIR /src
COPY package.json package-lock.json ./
COPY render/package.json render/
COPY frontend/package.json frontend/
RUN npm ci --no-audit --no-fund
COPY render render
COPY frontend frontend
RUN npm run build

# --- backend (plain javac against the OMG pilot implementation jar) -----------------
FROM --platform=$BUILDPLATFORM eclipse-temurin:21-jdk AS backend
RUN apt-get update && apt-get install -y --no-install-recommends unzip curl && rm -rf /var/lib/apt/lists/*
WORKDIR /src/backend
ARG PILOT_RELEASE=2026-09.1
ARG PILOT_KERNEL_VERSION=0.63.1
COPY backend/fetch-pilot.sh ./
RUN PILOT_RELEASE=$PILOT_RELEASE PILOT_KERNEL_VERSION=$PILOT_KERNEL_VERSION ./fetch-pilot.sh
COPY backend/build.sh ./
COPY backend/src src
RUN ./build.sh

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
COPY examples examples
COPY LICENSE NOTICE THIRD_PARTY_NOTICES.md ./
ENV PORT=8080 DATA_DIR=/data SYSML_LIBRARY=/app/vendor/sysml.library STATIC_DIR=/app/static EXAMPLES_DIR=/app/examples LINK_ROOT=/host \
    JAVA_TOOL_OPTIONS="-Xss8m -XX:MaxRAMPercentage=75"
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD curl -fs localhost:8080/api/health || exit 1
CMD ["java", "-cp", "/app/sysmlviz.jar:/app/vendor/pilot.jar", "sysmlviz.Main"]
