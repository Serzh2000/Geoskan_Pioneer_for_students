FROM node:24-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
COPY scripts/ ./scripts/
COPY static/ ./static/
RUN npm ci

COPY . .
RUN npm run build && npm prune --omit=dev --ignore-scripts
RUN mkdir -p /runtime/data \
    && cp -r dist node_modules package.json examples* python_bridge \
        pio-classic-newopt-stable-1.6.7178-1.properties /runtime/

FROM node:24-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY --from=build --chown=node:node /runtime/ ./
USER node

EXPOSE 3000

CMD ["node", "dist/server.js"]
