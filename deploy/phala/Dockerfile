# Lathra sequencer for Phala Cloud (dstack, Intel TDX).
# Build context: the repository root.
#   docker build -f deploy/phala/Dockerfile -t lathra-sequencer .
FROM rust:1.94-bookworm AS build
WORKDIR /src
COPY crates crates
COPY fixtures/drand fixtures/drand
RUN cd crates && cargo build --release --locked -p lathra-sequencer --bin lathra-sequencer

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=build /src/target/crates/release/lathra-sequencer /usr/local/bin/lathra-sequencer
USER 65532:65532
EXPOSE 8790
ENTRYPOINT ["/usr/local/bin/lathra-sequencer"]
