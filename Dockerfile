# One image for the web app, the worker and the database migrations (docker-compose.yml).

FROM node:22-bookworm-slim AS base
# Prisma needs OpenSSL to apply migrations.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

FROM base AS build
RUN npm install -g pnpm@10.23.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml prisma.config.ts ./
COPY prisma ./prisma
RUN pnpm install --frozen-lockfile
COPY . .
# The build only checks that a database address is set; it doesn't connect.
RUN DATABASE_URL=mysql://build@127.0.0.1:3306/build pnpm build \
  && rm -rf .next/cache .next/dev \
  && CI=true pnpm prune --prod --ignore-scripts

FROM base
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/package.json /app/next.config.ts /app/prisma.config.ts /app/tsconfig.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/prisma ./prisma
COPY --from=build --chown=node:node /app/lib ./lib
COPY --from=build --chown=node:node /app/scripts ./scripts
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/agent/dist ./agent/dist
COPY --from=build --chown=node:node /app/worker/dist ./worker/dist
COPY --from=build --chown=node:node /app/.next ./.next
USER node
EXPOSE 3100
CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "3100"]
