# Multi-stage build for the sync API.
#
# Builder: pinned to the same minor version as the toolchain this was
# developed against, rather than a floating `1-slim-bookworm`, so a new
# Rust release landing upstream can't change what CI and self-hosters build
# without anyone choosing that.
FROM rust:1.96-slim-bookworm AS builder

WORKDIR /build

# build-essential + cmake + perl: `aws-lc-sys` (pulled in by `reqwest` and
# `sqlx`'s rustls backend) compiles AWS-LC from source and needs a C
# toolchain and cmake; perl is its assembly codegen's own dependency.
RUN apt-get update && apt-get install -y --no-install-recommends \
        build-essential \
        cmake \
        perl \
    && rm -rf /var/lib/apt/lists/*

# Copy only what the build needs. `sqlx::migrate!` embeds `migrations/` into
# the binary at compile time, so it must be present here even though the
# runtime image below never sees it.
COPY Cargo.toml Cargo.lock ./
COPY migrations ./migrations
COPY src ./src
# The query macros check their SQL against the committed `.sqlx/` data, so
# the build needs no database. Offline is forced so a `DATABASE_URL` passed
# in as a build argument can't make it try to connect.
COPY .sqlx ./.sqlx
ENV SQLX_OFFLINE=true

RUN cargo build --release --locked

# Runtime: debian:bookworm-slim, not the builder image -- no Rust toolchain,
# no build tools, just the binary and the CA certificates it needs to talk
# to Logto over HTTPS in a non-compose deployment.
FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --no-create-home --shell /usr/sbin/nologin knorky

COPY --from=builder /build/target/release/sync-api /usr/local/bin/sync-api

USER knorky
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/sync-api"]
CMD ["serve"]
