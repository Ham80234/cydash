# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS builder

WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*

COPY package.json tsconfig.base.json ./
COPY packages/server/package.json packages/server/
COPY packages/runner/package.json packages/runner/
COPY packages/web/package.json packages/web/

RUN npm install --no-audit --no-fund

COPY packages/ packages/
RUN npm run build

FROM node:22-bookworm-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production \
    PORT=4000 \
    HOST=0.0.0.0 \
    DB_PATH=/data/cydash.sqlite \
    ARTIFACTS_DIR=/data/artifacts

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/server/package.json ./packages/server/
COPY --from=builder /app/packages/server/dist ./packages/server/dist
COPY --from=builder /app/packages/runner/package.json ./packages/runner/
COPY --from=builder /app/packages/runner/dist ./packages/runner/dist
COPY --from=builder /app/packages/web/dist ./packages/web/dist

RUN mkdir -p /data/artifacts && chown -R node:node /data
USER node

VOLUME ["/data"]
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

CMD ["node", "packages/server/dist/index.js"]
