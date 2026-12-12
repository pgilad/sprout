# syntax=docker/dockerfile:1

FROM --platform=$BUILDPLATFORM node:26.14.0-trixie-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 AS web-build
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY web/ ./
RUN npm run build

FROM rust:1.100.1-trixie@sha256:df62ac7989cb1de3fe91497ed50fdb5148534baafcb75bdabef0a5f7b965f7a2 AS server-build
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY migrations/ ./migrations/
COPY src/ ./src/
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    CARGO_PROFILE_RELEASE_STRIP=symbols cargo build --locked --release \
    && mkdir /data

FROM gcr.io/distroless/cc-debian13:nonroot@sha256:147226966a55b5d45e282d5c504872f2b0abcc2ef2a3a7eba44f8e175f872bdd
WORKDIR /app
COPY --from=server-build /app/target/release/sprout-journal /usr/local/bin/sprout-journal
# The server resolves the web build relative to the compile-time project path.
COPY --from=web-build /app/web/build ./web/build/
COPY --from=server-build --chown=65532:65532 /data/ /var/lib/sprout-journal/

ENV SPROUT_ADDR=0.0.0.0:3000 \
    SPROUT_DB=/var/lib/sprout-journal/journal.sqlite3
USER 65532:65532
EXPOSE 3000
# Use the signal that starts the server's graceful shutdown.
STOPSIGNAL SIGINT
ENTRYPOINT ["/usr/local/bin/sprout-journal"]
