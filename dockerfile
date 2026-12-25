# Tomato Live — single-process Node API + background worker (spec §2: Dockerfile optional).
# Before first boot against a fresh database, apply migrations once:
#   DATABASE_URL=... npm run migrate        (uses tsx; run locally or in CI)
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY scripts/fix-esm-specifiers.cjs ./scripts/fix-esm-specifiers.cjs
RUN npm run build && npm prune --omit=dev

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY migrations ./migrations
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1
CMD ["node", "dist/server.js"]