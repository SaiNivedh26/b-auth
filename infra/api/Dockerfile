# Built by Cloud Build from the staged folder that infra/scripts/deploy.sh prepares (dist/ only: no source, no secrets).
FROM node:22-slim AS deps
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && mkdir -p node_modules

FROM gcr.io/distroless/nodejs22-debian12
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY server.js package.json ./
ENV NODE_ENV=production
USER nonroot
CMD ["server.js"]
