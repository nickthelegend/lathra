# Lathra sequencer for Phala Cloud (dstack, Intel TDX). docs/PHALA.md says how it is deployed.
# Build context: the repository root.
#   docker build -f deploy/phala/Dockerfile -t lathra-sequencer .
# Both base images are pinned to their linux/amd64 build, the only one Phala runs.
FROM rust:1.94-bookworm@sha256:4ec71e955e6c08aeb238885083222ddff79d82eb87654a96c76e38e94da1a53b AS build
WORKDIR /src
COPY crates/Cargo.toml crates/Cargo.lock crates/
COPY crates/.cargo crates/.cargo
COPY crates/sequencer crates/sequencer
COPY crates/verifier crates/verifier
COPY fixtures/drand fixtures/drand
RUN cd crates && cargo build --release --locked -p lathra-sequencer --bin lathra-sequencer

FROM debian:bookworm-slim@sha256:89752e4ca018819124905ecbc6990f385c0e2aab3b7cf7ccb104d7ad3fc5ab5b
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=build /src/target/crates/release/lathra-sequencer /usr/local/bin/lathra-sequencer
# dstack's socket is open to every user of the machine (SocketMode=0777), so root is not needed
USER 65532:65532
EXPOSE 8790
ENTRYPOINT ["/usr/local/bin/lathra-sequencer"]
