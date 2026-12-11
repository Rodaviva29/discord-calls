FROM node:22-bookworm-slim AS build

WORKDIR /app

# Native deps (@discordjs/opus, sodium-native) need a toolchain to build
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:22-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production

COPY --from=build /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY scripts ./scripts

# Persisted data (mounted as volumes in docker-compose.yml)
RUN mkdir -p /app/recordings /app/data /app/src/config/guilds \
    && chown -R node:node /app

EXPOSE 3000
USER node

CMD ["node", "src/index.js"]
