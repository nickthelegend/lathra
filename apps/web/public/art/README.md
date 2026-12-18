# Art

3D pink-chrome renders generated with ChatGPT's image model (via the Codex CLI); the exact prompts are in
PROMPTS.md. Pngquant-compressed. Shown by `src/components/Art.tsx`; `manifest.json` lists what is here.

| File | Size | Object | Where it shows |
|---|---|---|---|
| `hero.webp` | 1536 x 1024 | enclave chip, scrambled light in, straight beams out | landing hero |
| `enclave-chip.png` | 1024 x 1024 | the TDX enclave as a chip | TEE rail |
| `pq-seal.png` | 1024 x 1024 | post-quantum seal | post-quantum rail |
| `beacon-orb.png` | 1024 x 1024 | drand beacon orb | beacon rail |
| `fhe.png` | 1024 x 1024 | glass cube with a pink lattice | FHE rail |
| `order-ticket.png` | 1024 x 1024 | sealed order ticket | /trade order ticket, flow |
| `perps.png` | 1024 x 1024 | candles under a privacy veil | /trade, perps call to action |
| `attest.png` | 1024 x 1024 | shield with a check | "verified on chain" status |
| `empty.png` | 1024 x 1024 | idle chip | empty states |
| `mark-512.png` | 512 x 512 | veiled lantern | logo mark, favicon |
| `og.jpg`, `og.webp` | 1536 x 1024 | social card | Open Graph / Twitter image |

## Component art (redo round, `ui/`)

| File | Size | Subject | Used on |
|---|---|---|---|
| `ui/step-open.webp` | 320 x 320 | podium switching on | landing step rail, 01 Open |
| `ui/step-deposit.webp` | 320 x 320 | coin into a vault | landing step rail, 02 Deposit |
| `ui/step-batch.webp` | 320 x 320 | hourglass of pink cubes | landing step rail, 03 Batch |
| `ui/step-settle.webp` | 320 x 320 | two seal halves pressed together | landing step rail, 04 Settle |
| `ui/empty-book.webp` | 320 x 320 | sealed ledger box | /trade order-book column |
| `ui/setup-socket.webp` | 320 x 320 | empty chip socket | every Setup required state |
| `ui/terminal-glyph.webp` | 320 x 320 | floating terminal slab | landing proof terminal |
| `ui/orbit-rings.webp` | 640 x 640 | three bead rings, top-down | beacon orbit (landing, explorer) |
| `ui/divider-trace.webp` | 1536 wide | circuit trace strip | landing section divider |

## More art (Dec 18, `more/`)

22 more 512 x 512 WebP cutouts in the same style, shown by `More` in `src/components/Art.tsx`: page-head objects (explorer, session open/refunded, attestation), the verify box and its rejected result, the error state, the 404 lantern, per-case empty states (sessions, beacon, position, fills/orders, batches, oracle history), the wallet and open-market trays, the "What the network sees" tab, and one spot per docs page. Full list, placements, alt text and prompts: `docs/ART.md`.

`kit/` holds compressed copies of the approved 2D kit (pattern, bg-fade, x-banner, icons, lantern sticker, two avatars). The avatars are illustrations, never traders. Prompts: `PROMPTS.md`.
