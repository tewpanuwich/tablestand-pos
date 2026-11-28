# Tablestand POS — production image (Next.js standalone).
# glibc (bookworm) rather than Alpine so the prebuilt argon2 binary works on both x86 and Arm (e.g. Oracle's free Arm server).
FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# The web app + API.
FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
RUN groupadd --system app && useradd --system --gid app app
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
# Migrations are read at runtime (they run automatically on start-up).
COPY --from=build --chown=app:app /app/db ./db
USER app
EXPOSE 3000
CMD ["node", "server.js"]

# Admin commands (create owners, issue temporary PINs). Run with: docker compose run --rm admin <command>
FROM deps AS tools
COPY . .
ENTRYPOINT ["npx", "tsx", "scripts/admin.ts"]
