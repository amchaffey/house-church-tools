# One Fly machine runs the app AND Postgres 18 (data on the /data volume).
FROM oven/bun:1.4.4 AS build
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile && bun run build

FROM postgres:18-bookworm
COPY --from=build /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY --from=build /app /app
# Short git commit of this build, shown in problem reports and /health. Deploy with: fly deploy --build-arg GIT_SHA=$(git rev-parse --short HEAD)
ARG GIT_SHA=dev
ENV GIT_SHA=$GIT_SHA \
    NODE_ENV=production \
    PORT=8080 \
    PGDATA=/data/pgdata
COPY deploy/entrypoint.sh /usr/local/bin/hct-entrypoint
# The app runs as its own OS user (and as database role hct_app, set up by the migration step); it cannot use the postgres superuser socket login.
RUN useradd --system --no-create-home --shell /usr/sbin/nologin hctapp \
    && sed -i 's/\r$//' /usr/local/bin/hct-entrypoint \
    && chmod +x /usr/local/bin/hct-entrypoint && chmod -R a+rX /app
EXPOSE 8080
ENTRYPOINT ["hct-entrypoint"]
