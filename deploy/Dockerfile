# Two images from one file. Build from the repository root:
#   docker build -f deploy/Dockerfile --target api -t veyora-api .
#   docker build -f deploy/Dockerfile --target web -t veyora-web .

FROM node:22-slim AS build
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/tsconfig.json backend/tsconfig.build.json ./
COPY backend/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-slim AS api
ENV NODE_ENV=production HOST=0.0.0.0
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY backend/migrations ./migrations
USER node
EXPOSE 4000
# Node itself is process 1, so that it receives SIGTERM and finishes its work.
CMD ["node", "dist/server.js"]

# Only what customers may download. The repository also holds the backend and documents.
FROM caddy:2-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY *.html /srv/
RUN rm /srv/design-system.html
COPY admin /srv/admin
COPY assets /srv/assets
COPY css /srv/css
COPY js /srv/js
