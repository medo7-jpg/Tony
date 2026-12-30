FROM node:22-alpine AS builder

WORKDIR /app
COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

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
