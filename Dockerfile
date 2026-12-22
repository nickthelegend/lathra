# The practice venue in one container: sequencer, house bot and web app.
# UNATTESTED: whoever runs this container can read the orders. The attested
# sequencer is built from deploy/phala/Dockerfile and needs an Intel TDX machine.
#   docker compose up --build      then open http://localhost:5180/trade
FROM rust:1.94-bookworm AS sequencer
WORKDIR /src
COPY crates crates
COPY fixtures fixtures
RUN cd crates && cargo build --locked --profile practice -p lathra-sequencer --bin lathra-sequencer \
      --no-default-features --features practice --target-dir /out

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
 && corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/sdk/package.json packages/sdk/
COPY apps/web/package.json apps/web/
COPY apps/house/package.json apps/house/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build
COPY --from=sequencer /out/practice/lathra-sequencer /usr/local/bin/lathra-sequencer
ENV LATHRA_SEQUENCER_BIN=/usr/local/bin/lathra-sequencer LATHRA_WEB=preview
EXPOSE 5180 8790
CMD ["node_modules/.bin/tsx", "scripts/start.ts"]
