FROM node:22-alpine AS builder

WORKDIR /app
COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build
# The checked-in snapshot has metadata but no SQL. Rebuild a complete baseline from the authoritative schema.
RUN npm run db:generate:baseline

# ── Production image ──────────────────────────
FROM node:22-alpine AS production

WORKDIR /app

# Only production deps
COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/db-migrations ./db-migrations

ENV NODE_ENV=production
USER node

EXPOSE 3000

CMD ["node", "dist/index.js"]
