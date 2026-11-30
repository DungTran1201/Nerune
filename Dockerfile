# ==============================================================================
# YourCustomWaifu Multi-Stage Docker Build
# Targets:
#   - ci-runner         : Full quality gate (governance, lint, typecheck, vitest, pytest, build)
#   - ai-runtime        : Standalone Python 3.12 asyncio AI Sidecar (NDJSON v1.0)
#   - control-plane     : Production TypeScript Control Plane + Python AI Sidecar + SQLite WAL
#   - workspace-preview : Built Vue 3 Workspace + Three.js Stage static preview (Nginx)
# ==============================================================================

ARG NODE_VERSION=24
ARG PYTHON_VERSION=3.12

# ------------------------------------------------------------------------------
# 1. Node Base & Workspace Dependencies
# ------------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS node-base

ENV PNPM_HOME="/pnpm" \
    PATH="/pnpm:$PATH" \
    CI="true"

RUN npm install -g pnpm@12.23.0 && pnpm --version

WORKDIR /app

FROM node-base AS node-deps

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/platform-contracts/package.json ./packages/platform-contracts/
COPY packages/shared/package.json ./packages/shared/
COPY apps/desktop/package.json ./apps/desktop/

# Use frozen-lockfile when lockfile matches; ignore postinstall script warning from self-hosted pnpm package
RUN pnpm install --frozen-lockfile --config.strict-dep-builds=false

# ------------------------------------------------------------------------------
# 2. TypeScript / Vite Production Build
# ------------------------------------------------------------------------------
FROM node-deps AS node-build

COPY tsconfig.base.json tsconfig.json vitest.config.ts ./
COPY packages ./packages
COPY apps/desktop ./apps/desktop

RUN pnpm --filter @vrm/desktop build

# ------------------------------------------------------------------------------
# 3. Python AI Sidecar Builder (services/ai-runtime)
# ------------------------------------------------------------------------------
FROM python:${PYTHON_VERSION}-slim-bookworm AS python-builder

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /build/services/ai-runtime

COPY services/ai-runtime/pyproject.toml services/ai-runtime/README.md ./
COPY services/ai-runtime/src ./src

RUN python -m venv /opt/ycw-venv \
    && /opt/ycw-venv/bin/pip install --upgrade pip \
    && /opt/ycw-venv/bin/pip install . \
    && /opt/ycw-venv/bin/python -m compileall -q /build/services/ai-runtime/src

# ------------------------------------------------------------------------------
# 4. CI Runner Target (Full Test, Lint, Typecheck, Governance & Build Gate)
# ------------------------------------------------------------------------------
FROM python:${PYTHON_VERSION}-slim-bookworm AS ci-runner

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PNPM_HOME="/pnpm" \
    PATH="/opt/ycw-venv/bin:/pnpm:/usr/local/bin:$PATH" \
    CI="true"

# Bring in Node.js 22 & global pnpm from node-base
COPY --from=node-base /usr/local/bin/node /usr/local/bin/node
COPY --from=node-base /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -sf /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -sf /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
    && npm install -g pnpm@12.23.0 \
    && pnpm --version \
    && apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=node-deps /app/node_modules ./node_modules
COPY --from=node-deps /app/packages/platform-contracts/node_modules ./packages/platform-contracts/node_modules
COPY --from=node-deps /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=node-deps /app/apps/desktop/node_modules ./apps/desktop/node_modules

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY tsconfig.base.json tsconfig.json vitest.config.ts ./
COPY packages ./packages
COPY apps/desktop ./apps/desktop
COPY services/ai-runtime ./services/ai-runtime
COPY schemas ./schemas
COPY docs ./docs
COPY diagrams ./diagrams
COPY scripts ./scripts
COPY .agents ./.agents
COPY README.md AGENTS.md CHANGELOG.md LICENSE PACK-MANIFEST.json .prettierrc ./

RUN python -m venv /opt/ycw-venv \
    && /opt/ycw-venv/bin/pip install --no-cache-dir -e "./services/ai-runtime[dev]" pyyaml \
    && /opt/ycw-venv/bin/python -m compileall -q /app/services/ai-runtime/src

ENV YCW_PYTHON_BIN="/opt/ycw-venv/bin/python" \
    YCW_AI_RUNTIME_SRC="/app/services/ai-runtime/src"

CMD ["sh", "-c", "set -e && echo '==> [1/5] Lint' && pnpm lint && echo '==> [2/5] Typecheck' && pnpm typecheck && echo '==> [3/5] Vitest + Sidecar Integration' && pnpm vitest run --maxWorkers=2 --testTimeout=30000 && echo '==> [4/5] Python Sidecar Pytest' && /opt/ycw-venv/bin/python -m pytest services/ai-runtime/tests -v && echo '==> [5/5] Desktop Production Build' && pnpm build:desktop"]

# ------------------------------------------------------------------------------
# 5. Standalone Python AI Sidecar Target
# ------------------------------------------------------------------------------
FROM python:${PYTHON_VERSION}-slim-bookworm AS ai-runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/ycw-venv/bin:$PATH"

RUN groupadd --system --gid 1001 ycw \
    && useradd --system --uid 1001 --gid ycw --home-dir /app --shell /usr/sbin/nologin ycw

WORKDIR /app
COPY --from=python-builder /opt/ycw-venv /opt/ycw-venv
COPY --chown=ycw:ycw services/ai-runtime/src ./services/ai-runtime/src
COPY --chown=ycw:ycw services/ai-runtime/pyproject.toml services/ai-runtime/README.md ./services/ai-runtime/

ENV PYTHONPATH="/app/services/ai-runtime/src"

USER ycw

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD ["python", "-m", "ycw_runtime.main", "--health-check"]

CMD ["python", "-m", "ycw_runtime.main"]

# ------------------------------------------------------------------------------
# 6. Production Control Plane + Python AI Sidecar Runtime Target
# ------------------------------------------------------------------------------
FROM python:${PYTHON_VERSION}-slim-bookworm AS control-plane

# Bring in exact Node.js 22 runtime binary from node-base (compatible Bookworm glibc)
COPY --from=node-base /usr/local/bin/node /usr/local/bin/node

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 1001 ycw \
    && useradd --system --uid 1001 --gid ycw --home-dir /app --shell /usr/sbin/nologin ycw \
    && mkdir -p /data \
    && chown -R ycw:ycw /data

WORKDIR /app

# Copy Python sidecar venv and source
COPY --from=python-builder /opt/ycw-venv /opt/ycw-venv
COPY --chown=ycw:ycw services/ai-runtime/src ./services/ai-runtime/src

# Copy compiled Control Plane & shared workspace contracts (zero third-party npm runtime deps)
COPY --chown=ycw:ycw package.json ./
COPY --chown=ycw:ycw packages/platform-contracts/package.json ./packages/platform-contracts/
COPY --from=node-build --chown=ycw:ycw /app/packages/platform-contracts/dist ./packages/platform-contracts/dist
COPY --chown=ycw:ycw packages/shared/package.json ./packages/shared/
COPY --from=node-build --chown=ycw:ycw /app/packages/shared/dist ./packages/shared/dist
COPY --chown=ycw:ycw apps/desktop/package.json ./apps/desktop/
COPY --from=node-build --chown=ycw:ycw /app/apps/desktop/dist-electron ./apps/desktop/dist-electron

# Wire workspace package resolution inside apps/desktop/node_modules/@vrm
RUN mkdir -p /app/apps/desktop/node_modules/@vrm \
    && ln -s /app/packages/platform-contracts /app/apps/desktop/node_modules/@vrm/platform-contracts \
    && ln -s /app/packages/shared /app/apps/desktop/node_modules/@vrm/shared \
    && chown -R ycw:ycw /app/apps/desktop/node_modules

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATABASE_PATH=/data/vrm.db \
    YCW_PYTHON_BIN=/opt/ycw-venv/bin/python \
    YCW_AI_RUNTIME_SRC=/app/services/ai-runtime/src \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

VOLUME ["/data"]
EXPOSE 3000

USER ycw

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
    CMD curl -fsS "http://127.0.0.1:${PORT}/api/v1/health" >/dev/null || exit 1

CMD ["node", "apps/desktop/dist-electron/server/index.js"]

# ------------------------------------------------------------------------------
# 7. Built Workspace & Avatar Stage Static Preview Target
# ------------------------------------------------------------------------------
FROM nginx:1.27-alpine AS workspace-preview

COPY docker/nginx.workspace.conf /etc/nginx/conf.d/default.conf
COPY --from=node-build /app/apps/desktop/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1/nginx-health || exit 1
