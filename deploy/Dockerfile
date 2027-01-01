# Two images from one file. Build them with deploy/release.sh, which gives both the same version.
# The base images are pinned: the same commit gives the same system. Renew the digests on
# purpose, for security updates, and test again.

FROM node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS build
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/tsconfig.json backend/tsconfig.build.json ./
COPY backend/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS api
ARG RELEASE=unversioned
LABEL org.opencontainers.image.version=$RELEASE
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
FROM caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS web
ARG RELEASE=unversioned
LABEL org.opencontainers.image.version=$RELEASE
COPY deploy/Caddyfile deploy/Caddyfile.tunnel deploy/Caddyfile.direct /etc/caddy/
COPY *.html /srv/
RUN rm /srv/design-system.html
COPY admin /srv/admin
COPY assets /srv/assets
COPY css /srv/css
COPY js /srv/js
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile.tunnel", "--adapter", "caddyfile"]
