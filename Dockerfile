# syntax=docker/dockerfile:1
FROM node:24-trixie-slim AS manifests
WORKDIR /home/rwkv-deepresearch
RUN npm install --global pnpm@12.30.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json ./apps/web/
COPY apps/slidepilot/package.json ./apps/slidepilot/
COPY packages/pdf/package.json ./packages/pdf/
FROM manifests AS slides
RUN pnpm --filter @rwkv-deepresearch/slidepilot install --prod --frozen-lockfile

FROM manifests AS dependencies
RUN pnpm install --frozen-lockfile

FROM dependencies AS builder
ENV NEXT_TELEMETRY_DISABLED=1
COPY tsconfig.base.json ./
COPY apps/slidepilot ./apps/slidepilot
RUN pnpm ppt:build
COPY apps/web ./apps/web
COPY packages/pdf ./packages/pdf
RUN pnpm build && test -f apps/web/.next/standalone/apps/web/server.js

# Trixie's Python 3.13 supports the same checkout and requirements as pnpm setup:search.
FROM node:24-trixie-slim AS search
ENV RWKV_SEARCH_HOME=/opt/searxng
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates git python3-venv
COPY scripts/setup-search.sh /tmp/setup-search.sh
RUN sh /tmp/setup-search.sh \
    && cd /opt/searxng/searxng \
    && ../venv/bin/python -m pip install --no-cache-dir waitress==3.0.2 \
    && ../venv/bin/python searx/version.py freeze \
    && rm -rf .git

FROM node:24-trixie-slim AS runtime
WORKDIR /home/rwkv-deepresearch
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 \
    DATA_DIR=/home/rwkv-deepresearch HOSTNAME=0.0.0.0 PORT=3000 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
# Install Chromium with the lockfile's CLI without shipping the build dependencies.
RUN --mount=type=bind,from=dependencies,source=/home/rwkv-deepresearch,target=/workspace \
    apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates fonts-noto-cjk tini curl gosu python3 \
    && node /workspace/apps/web/node_modules/playwright/cli.js install --with-deps --only-shell chromium \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /home/rwkv-deepresearch/data /home/rwkv-deepresearch/uploads

COPY --from=builder /home/rwkv-deepresearch/apps/web/.next/standalone/ ./
COPY --from=slides /home/rwkv-deepresearch/node_modules ./node_modules
COPY --from=slides /home/rwkv-deepresearch/apps/slidepilot ./apps/slidepilot
COPY --from=builder /home/rwkv-deepresearch/apps/slidepilot/dist ./apps/slidepilot/dist
COPY --chmod=755 scripts/start-web.sh ./scripts/start-web.sh

RUN useradd --system --user-group --create-home --home-dir /var/lib/searxng searxng
COPY --from=search /opt/searxng/ /opt/searxng/
COPY --from=search /opt/searxng/searxng/searx/limiter.toml /etc/searxng/limiter.toml
COPY scripts/searxng.local.yml /etc/searxng/settings.yml
COPY --chmod=755 entrypoint.sh ./
ENV SEARXNG_API_URL=http://127.0.0.1:8080
EXPOSE 3000
ENTRYPOINT ["tini", "-g", "--"]
CMD ["/home/rwkv-deepresearch/entrypoint.sh"]
