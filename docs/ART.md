# Lathra art

All of Lathra's art is generated with ChatGPT's image model (OpenAI, via the Codex CLI). No stock, no Dribbble or Lapa images, no real brands or people. Files live in `apps/web/public/art/`; `manifest.json` there lists them.

## Style

3D glossy black glass and mirror chrome with electric hot-pink (#ff2d95) neon. Every square object is a transparent cutout. The shared style line, used in every prompt since the component-art round:

> Glossy black glass and mirror-polished chrome, rounded bevels, crisp controlled studio reflections, electric hot-pink #ff2d95 neon inlays and edge light with a soft magenta-to-violet (#ff5cb8 to #7a2cff) glow fade, key light from the upper left, three-quarter view from about 30 degrees above, one isolated object centred with clear margins. Square cutouts are 1024x1024 PNG on genuine transparent alpha; no backdrop, ground plane, cast shadow or checkerboard. Original artwork, no text or letters, no logos, no real brands, no real people.

The first round used a shorter version of the same line; its exact prompts are in `apps/web/public/art/PROMPTS.md`.

`kit/` is the exception: a flat 2D neon kit (line icons, two illustrated avatars, a lantern sticker, pattern, fades, banner), used only for the 28 px explorer summary icons, the two-trader illustration on /trade and backgrounds.

## Existing art

| File | What | Where |
|---|---|---|
| `more/hero.webp` | enclave chip, scrambled light in, straight beams out | landing hero |
| `enclave-chip.png`, `pq-seal.png`, `beacon-orb.png`, `fhe.png` | the four rails | landing bento |
| `order-ticket.png`, `perps.png` | sealed ticket, candles under a veil | /trade, landing CTA |
| `attest.png`, `empty.png` | shield with a check, idle chip | status section, default empty state |
| `mark-512.png`, `og.jpg` / `og.webp` | veiled lantern mark, social card | logo, favicon, Open Graph |
| `ui/step-*.webp` (4) | podium, coin into vault, hourglass, seal halves | landing step rail; `step-settle` also heads a settled session |
| `ui/empty-book.webp`, `ui/setup-socket.webp` | sealed ledger, empty chip socket | /trade book, every Setup required state |
| `ui/terminal-glyph.webp`, `ui/orbit-rings.webp`, `ui/divider-trace.webp` | terminal slab, bead rings, circuit trace | landing proof, beacon orbit, divider |
| `kit/*` | flat 2D kit | see above |

## More round (Dec 18): `more/`

22 cutouts, generated at 1024 x 1024 with `gpt-6.2-astra` through `assets-codex.sh`, alpha below 28 zeroed, trimmed, padded 8 %, resized to 512 x 512 and saved with `cwebp -q 82 -alpha_q 90` (21-62 KB each). They are shown by `More` in `apps/web/src/components/Art.tsx`, which holds the alt text. Each prompt below is the subject; the style line above was sent with every one.

| File | Where | Alt |
|---|---|---|
| `more/explorer-head.webp` | `pages/Explorer.tsx` Explorer page-head, right side next to `<Stamp />` (new) | A chrome loupe over a stack of glass ledger tiles |
| `more/session-open.webp` | `pages/Detail.tsx` SessionDetail page-head, beside the status chip when status is open (new) | A session medallion with its timer ring lit |
| `more/session-refund.webp` | `pages/Detail.tsx` SessionDetail page-head when status is refunded (settled reuses existing `ui/step-settle.webp`) | A coin returning out of a vault: refunded |
| `more/attestation-head.webp` | `pages/Detail.tsx` AttestationDetail page-head (new) | A glass certificate plate with a chrome emblem |
| `more/quote-drop.webp` | `pages/Explorer.tsx` VerifyQuote tray, beside the "Paste a hex quote, or upload" label (new) | A glass card going into a reader slot |
| `more/verify-rejected.webp` | `pages/Explorer.tsx` VerifyQuote REJECTED banner, right side (keeps the ✕ glyph; hidden under 760 px) | A cracked glass card: the quote was rejected |
| `more/error-unplugged.webp` | `components/Ui.tsx` ErrorState (every "Could not read this from the chain") (new) | A cable pulled out of its port |
| `more/lantern-404.webp` | `main.tsx` NotFound, replaces the 2D kit lantern sticker | An unlit lantern under a veil |
| `more/empty-sessions.webp` | `Explorer.tsx` "No sessions yet" + `Detail.tsx` "No recorded transactions for this session" (via an `art` prop on `Empty`) | An empty tray with two vacant seats |
| `more/empty-position.webp` | `Trade.tsx` "No open position" | A level balance with nothing on it |
| `more/empty-fills.webp` | `Trade.tsx` "No fills yet" and "No open orders" | An empty glass inbox tray |
| `more/empty-batches.webp` | `Trade.tsx` "No batches yet" (batch tape tab) | A gavel at rest: no batch has cleared |
| `more/empty-beacon.webp` | `Explorer.tsx` Beacon tray "No round posted yet" | A dark relay dish waiting for a round |
| `more/oracle-prism.webp` | `Trade.tsx` chart "Not enough oracle history yet" empty state | A prism passing one pink beam: the price feed |
| `more/wallet-card.webp` | `Trade.tsx` "Your testnet wallet" tray, 32 px in the tray head like the Order tray (new; decorative, alt "") | A slim glass burner wallet |
| `more/market-invite.webp` | `Trade.tsx` "Open a private market" tray, 32 px in the tray head (new; decorative, alt ""; shows once the sequencer is attested) | Two tickets linked: a two-trader market |
| `more/seen-veil.webp` | `Trade.tsx` "What the network sees" tab (`Seen`), beside the intro line (new) | A pane half clear, half frosted |
| `more/doc-architecture.webp` | `Docs.tsx` top-of-article spot for /docs/architecture (new, per-page map) | Three stacked layers with an enclave chip in the middle |
| `more/doc-sdk.webp` | `Docs.tsx` spot for /docs/sdk | Two modules plugging together |
| `more/doc-security.webp` | `Docs.tsx` spot for /docs/security | A shut vault door with a lattice wheel |
| `more/doc-comparison.webp` | `Docs.tsx` spot for /docs/comparison | A balance weighing a clear cube against a pink one |
| `more/doc-testing.webp` | `Docs.tsx` spot for /docs/testing | Three test vials at different levels |

### Prompts

#### more/explorer-head.webp

transparent 1024x1024 PNG cutout: a mirror-chrome magnifying loupe hovering at an angle over a small fanned stack of three thin black-glass ledger tiles, each tile edge lit hot pink, the lens showing a brighter pink glow through it

#### more/session-open.webp

transparent 1024x1024 PNG cutout: a round black-glass session medallion with a raised chrome rim, two small chrome pins set opposite each other on its face and a hot-pink timer ring glowing around its edge, partly lit as if counting down

#### more/session-refund.webp

transparent 1024x1024 PNG cutout: a single plain unmarked chrome coin with a pink rim rising back out of the glowing slot of a compact black-glass vault box, a curved ribbon of pink light arcing upward and back, a refund

#### more/attestation-head.webp

transparent 1024x1024 PNG cutout: an upright black-glass certificate plate in a rounded chrome frame, a raised circular chrome emblem with concentric bevels in its lower half and a short hot-pink light ribbon hanging from the emblem, the plate face blank and unprinted

#### more/quote-drop.webp

transparent 1024x1024 PNG cutout: a low black-glass reader slab with a chrome-lipped slot on top and a thin smoked-glass card half inserted into the slot, pink light glowing from inside the slot around the card, the card blank

#### more/verify-rejected.webp

transparent 1024x1024 PNG cutout: a thin smoked-glass card in a chrome frame split by one clean diagonal crack, the two halves slightly offset, a hot-pink glow leaking from the fracture line, a rejected credential

#### more/error-unplugged.webp

transparent 1024x1024 PNG cutout: a short braided chrome cable whose plug has come out of a small black-glass port block, the plug hovering a little away from the dark socket, two tiny pink sparks between them, the port light dim

#### more/lantern-404.webp

transparent 1024x1024 PNG cutout: a small chrome-and-black-glass lantern with a domed hood and a smoked-glass veil draped over one side, its inside dark and unlit, only a faint pink rim glow on the hood edge, lost and empty

#### more/empty-sessions.webp

transparent 1024x1024 PNG cutout: a shallow empty black-glass tray with two vacant round coin recesses lined in chrome, one faint pink standby light at the tray edge, nothing inside, waiting for a session

#### more/empty-position.webp

transparent 1024x1024 PNG cutout: a compact black-glass seesaw balance seen from about 35 degrees above, a chunky rounded chrome beam resting perfectly level on a solid wedge-shaped black-glass pivot, two small empty round chrome pans at its ends, a thin pink light line along the beam; the object is sturdy and fills most of the square

#### more/empty-fills.webp

transparent 1024x1024 PNG cutout: an empty open black-glass inbox tray with a polished chrome lip and a faint pink glow along its inner floor seam, nothing in it

#### more/empty-batches.webp

transparent 1024x1024 PNG cutout: a mirror-chrome gavel lying at rest beside a round black-glass sound block whose rim glows faint pink, not striking, a clearing waiting to happen

#### more/empty-beacon.webp

transparent 1024x1024 PNG cutout: a small round chrome radio dish on a rounded black-glass pedestal, the dish tilted up toward the sky and dark, its feed horn tipped with a tiny unlit glass bulb showing only a faint pink standby glow, no signal rings

#### more/oracle-prism.webp

transparent 1024x1024 PNG cutout: a faceted triangular chrome-and-smoked-glass prism, a single thin hot-pink beam enters one face and leaves the other as one precise straight line, a price feed refracted

#### more/wallet-card.webp

transparent 1024x1024 PNG cutout: a slim black-glass wallet card with rounded corners and a small chrome clasp, a soft hot-pink edge glow like a gentle flame along one edge, a disposable burner wallet, face blank

#### more/market-invite.webp

transparent 1024x1024 PNG cutout: two slim smoked-glass tickets with chrome edges floating side by side, joined by a short glowing hot-pink chain of light links between them, an invitation to a private two-person market, tickets blank

#### more/seen-veil.webp

transparent 1024x1024 PNG cutout: an upright black-glass pane in a chrome stand, its left half perfectly clear and its right half frosted, behind the frosted half a soft blur of pink light that cannot be read, what an outsider can and cannot see

#### more/doc-architecture.webp

transparent 1024x1024 PNG cutout: three thin rounded black-glass slabs stacked in a loose tower with gaps between them, connected by short vertical pillars of hot-pink light, a small enclave chip glowing on the middle slab, a system layout

#### more/doc-sdk.webp

transparent 1024x1024 PNG cutout: two interlocking rounded black-glass building modules, a chrome jack plug on one clicking into a pink-lit port on the other, a developer kit

#### more/doc-security.webp

transparent 1024x1024 PNG cutout: a round mirror-chrome vault door set in a black-glass block, its locking bolts arranged in a ring and its centre wheel inlaid with a glowing pink diamond lattice, firmly shut

#### more/doc-comparison.webp

transparent 1024x1024 PNG cutout: a black-glass balance scale with two shallow mirror-chrome pans hanging from a slender arm, a hot-pink glowing fulcrum, the pans holding two different small glass cubes, one clear and one pink, weighing alternatives

#### more/doc-testing.webp

transparent 1024x1024 PNG cutout: a small black-glass rack holding three chrome-capped glass test vials, each vial filled to a different level with glowing hot-pink liquid, a lab test bench in miniature
