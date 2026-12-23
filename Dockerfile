FROM node:24-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/

FROM dependencies AS build
RUN npm ci
COPY . .
RUN npm run build -w apps/api && npm run build -w apps/web

FROM dependencies AS api
ENV NODE_ENV=production
RUN npm ci --omit=dev -w apps/api -w packages/shared && npm cache clean --force
COPY packages/shared packages/shared
COPY apps/api/migrations apps/api/migrations
COPY apps/api/assets apps/api/assets
COPY --from=build /app/apps/api/dist apps/api/dist
USER node
WORKDIR /app/apps/api
CMD ["node", "--enable-source-maps", "dist/main.js"]

FROM caddy:2-alpine AS web
COPY docker/web.Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv
