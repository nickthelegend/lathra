# The practice venue for a public server: the sequencer, its bots and the gate, in one small container. UNATTESTED: whoever
# runs this can read the orders. deploy.sh builds it from a commit; the sequencer is the program GitHub Actions built from the
# same source (scripts/lib/prebuilt.json), and the build stops if its sha256 is another one.
FROM node:22-bookworm-slim AS build
RUN npm install --global pnpm@10.29.2
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/sdk/package.json packages/sdk/
COPY apps/house/package.json apps/house/
RUN pnpm install --frozen-lockfile --filter lathra --filter @lathra/sdk --filter @lathra/house
COPY packages/sdk/src packages/sdk/src
COPY apps/house/src apps/house/src
COPY scripts scripts
# the second one, with encrypted accounts, only if deploy.sh was told to
COPY lathra-sequencer lathra-sequencer-encrypte[d] /out/
RUN node -e 'const { createHash } = require("crypto"), { existsSync, readFileSync } = require("fs"); \
      const pinned = JSON.parse(readFileSync("scripts/lib/prebuilt.json")); \
      for (const [file, of] of [["/out/lathra-sequencer", pinned.files], ["/out/lathra-sequencer-encrypted", pinned.encrypted]]) \
        if ((of === pinned.files || existsSync(file)) && createHash("sha256").update(readFileSync(file)).digest("hex") !== of?.["linux-x64"]?.sha256) throw new Error(`${file} is not the pinned one`)' \
 && chmod 755 /out/lathra-sequencer* \
 && pnpm exec esbuild scripts/online.ts --bundle --platform=node --format=esm --target=node22 --outfile=/out/online.mjs \
      --banner:js='import { createRequire } from "node:module"; const require = createRequire(import.meta.url);'

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=build /out /lathra
# the apps people hand in, and the round we recorded; compose.yaml keeps these folders
RUN mkdir /apps /rounds /payouts && chown node:node /apps /rounds /payouts
ARG LATHRA_COMMIT
ENV LATHRA_COMMIT=$LATHRA_COMMIT LATHRA_SEQUENCER_BIN=/lathra/lathra-sequencer LATHRA_PAYOUTS_DIR=/payouts LATHRA_APPS_DIR=/apps PORT=8790 NODE_OPTIONS=--max-old-space-size=140
USER node
EXPOSE 8790
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD ["node", "-e", "fetch('http://127.0.0.1:8790/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "/lathra/online.mjs"]
