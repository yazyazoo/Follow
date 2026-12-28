FROM node:24.18.0-bookworm-slim

ARG BRAVE_VERSION=1.101.68

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl fonts-liberation \
    && curl -fsSLo /usr/share/keyrings/brave-browser-archive-keyring.gpg \
        https://brave-browser-apt-release.s3.brave.com/brave-browser-archive-keyring.gpg \
    && curl -fsSLo /etc/apt/sources.list.d/brave-browser-release.sources \
        https://brave-browser-apt-release.s3.brave.com/brave-browser.sources \
    && apt-get update \
    && apt-get install -y --no-install-recommends "brave-browser=${BRAVE_VERSION}" \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund \
    && install -d -m 0700 -o node -g node /var/lib/follow/brave /var/lib/follow/brave/profile

COPY src ./src
COPY public ./public
COPY db/migrations ./db/migrations

ENV NODE_ENV=production
USER node
EXPOSE 3210
CMD ["node", "src/server.js"]
