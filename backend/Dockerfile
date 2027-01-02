FROM scratch AS frontend-assets
COPY frontend/ /

FROM node:22-alpine AS deps

ENV NODE_ENV=production
WORKDIR /app

COPY backend/package*.json ./backend/
WORKDIR /app/backend
RUN npm ci --omit=dev && npm cache clean --force

FROM node:22-alpine AS console
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci && npm cache clean --force
COPY backend/ ./
COPY --from=frontend-assets / /app/frontend/
CMD ["node", "test/ui-server.js"]

FROM node:22-alpine AS runtime
WORKDIR /app/backend
ENV NODE_ENV=production
COPY --from=deps /app/backend/node_modules ./node_modules
COPY backend/ ./
COPY --from=frontend-assets / /app/frontend/
EXPOSE 3000
CMD ["node", "--experimental-sqlite", "server.js"]
