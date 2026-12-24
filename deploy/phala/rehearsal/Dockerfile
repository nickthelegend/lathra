# CI only, never deployed: the same sequencer with the `--rehearsal` switch compiled in, the practice
# build that stands beside it, and lathra-verifier. It starts from the shipped image's own build stage, so only the switch differs:
#   docker build -f deploy/phala/Dockerfile --target build -t lathra-build .
#   docker build -t lathra-rehearsal deploy/phala/rehearsal
FROM lathra-build AS build
RUN cd crates && cargo build --release --locked -p lathra-sequencer --bin lathra-sequencer --no-default-features --features practice \
  && cp /src/target/crates/release/lathra-sequencer /lathra-practice \
  && cargo build --release --locked -p lathra-sequencer --bin lathra-sequencer --no-default-features --features rehearsal \
  && cargo build --release --locked -p lathra-verifier

FROM debian:bookworm-slim@sha256:89752e4ca018819124905ecbc6990f385c0e2aab3b7cf7ccb104d7ad3fc5ab5b
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=build /src/target/crates/release/lathra-sequencer /src/target/crates/release/lathra-verifier /lathra-practice /usr/local/bin/
USER 65532:65532
ENTRYPOINT ["/usr/local/bin/lathra-sequencer", "--rehearsal"]
