# Stage 1: Build Vite frontend (dist/) and bundled ESM Express server (dist-server/server.mjs)
FROM node:22-slim AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi

COPY . .

RUN npm run build && npm run build:server

# Stage 2: Minimal production runtime with Node 22-slim + FFmpeg
FROM node:22-slim AS runner

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev --no-audit --no-fund; else npm install --omit=dev --no-audit --no-fund; fi \
  && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server
COPY --from=builder /app/data ./data

RUN mkdir -p /app/data/brand-assets /tmp/pulsecut \
  && chown -R node:node /app /tmp/pulsecut

USER node

EXPOSE 8080

CMD ["node", "dist-server/server.mjs"]
