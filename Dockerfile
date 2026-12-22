# syntax=docker/dockerfile:1

# 1. Build the web app.
FROM oven/bun:1.5 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

# 2. Only what the server needs at runtime.
FROM oven/bun:1.5 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production --ignore-scripts

# 3. The image that runs.
FROM oven/bun:1.5-slim
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4620 \
    HERALD_DATA_DIR=/data \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    PATH=/home/bun/.local/bin:$PATH
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./

# Firefox for image cards and LinkedIn comments, the build that matches the Playwright package,
# with the system libraries it needs. git and gh read your work when repositories are mounted.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git \
 && bun node_modules/playwright/cli.js install --with-deps firefox \
 && chmod -R a+rX /ms-playwright \
 && rm -rf /var/lib/apt/lists/*

# Claude Code, so drafts can use your Claude subscription through CLAUDE_CODE_OAUTH_TOKEN.
# Build with --build-arg CLAUDE_CODE=0 to leave it out and use ANTHROPIC_API_KEY instead.
ARG CLAUDE_CODE=1
USER bun
RUN if [ "$CLAUDE_CODE" = "1" ]; then cd /tmp && curl -fsSL https://claude.ai/install.sh | bash; fi
USER root

COPY --from=build /app/dist ./dist
COPY drizzle ./drizzle
COPY src/core ./src/core
COPY src/server ./src/server
COPY scripts/reset-password.ts ./scripts/reset-password.ts
# The database, encryption key, images, CVs and the Firefox profile live in one volume.
RUN mkdir -p /data && chown -R bun:bun /data
USER bun
VOLUME /data
EXPOSE 4620
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD bun -e "fetch('http://localhost:'+(process.env.PORT||4620)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["bun", "src/server/main.ts"]
