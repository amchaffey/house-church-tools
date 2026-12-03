# One Fly machine runs the app AND Postgres 18 (data on the /data volume).
FROM oven/bun:1.4.4 AS build
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile && bun run build

FROM postgres:18-bookworm
COPY --from=build /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY --from=build /app /app
ENV NODE_ENV=production \
    PORT=8080 \
    PGDATA=/data/pgdata \
    DATABASE_URL=postgres://postgres@127.0.0.1:5432/hct
COPY deploy/entrypoint.sh /usr/local/bin/hct-entrypoint
RUN chmod +x /usr/local/bin/hct-entrypoint && chown -R postgres:postgres /app
EXPOSE 8080
ENTRYPOINT ["hct-entrypoint"]
