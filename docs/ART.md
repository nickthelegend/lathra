# Lathra art

All of Lathra's art is generated with ChatGPT's image model (OpenAI, via the Codex CLI). No stock, no Dribbble or Lapa images, no real brands or people. Files live in `apps/web/public/art/`; `manifest.json` there lists them.

## Style

3D glossy black glass and mirror chrome with electric hot-pink (#ff2d95) neon. Every square object is a transparent cutout. The shared style line, used in every prompt since the component-art round:

> Glossy black glass and mirror-polished chrome, rounded bevels, crisp controlled studio reflections, electric hot-pink #ff2d95 neon inlays and edge light with a soft magenta-to-violet (#ff5cb8 to #7a2cff) glow fade, key light from the upper left, three-quarter view from about 30 degrees above, one isolated object centred with clear margins. Square cutouts are 1024x1024 PNG on genuine transparent alpha; no backdrop, ground plane, cast shadow or checkerboard. Original artwork, no text or letters, no logos, no real brands, no real people.

The first round used a shorter version of the same line; its exact prompts are in `apps/web/public/art/PROMPTS.md`.

`kit/` is the exception: a flat 2D neon kit (line icons, two illustrated avatars, a lantern sticker, pattern, fades, banner), used only for the 28 px explorer summary icons, the two-trader illustration on /trade and backgrounds.

## Existing art

The first round's hero, rail, ticket, status and social-card images were removed on Dec 19 (replaced by `v2/`, loaded nowhere). Since v2 the screens load only `v2/*`, `mark-512.png` and `ui/divider-trace.webp`; the rows below record the earlier rounds.

| File | What | Where |
|---|---|---|
| `mark-512.png` | veiled lantern mark | logo, favicon |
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

## v2 round (Dec 19): `v2/`, generated with ChatGPT in Chrome

The v2 art keeps the pink-chrome identity but moves it from glossy toy-like neon to engineered hardware: objects read like industrial-design renders of real devices (Lithic-style dark card hero, Hyperliquid-grade terminal around them), lit from inside rather than outlined in neon.

- **Style:** premium 3D product render. Obsidian smoked glass and satin dark chrome, precise industrial-design objects with softly rounded bevels, lit from within by electric pink (light-pipe edges, a glowing core), a faint ultraviolet bounce, low-key studio light from the upper left, three-quarter view from about 30 degrees above. No faces, no cartoon proportions.
- **Palette:** pink `#ff2d95` (light source), hot highlight `#ff5cb8`, ultraviolet bounce `#7a2cff`, obsidian `#07060a` / `#100d14`, satin chrome `#c9bccf`. No cyan or teal, no titanium with ember, no copper, no flat purple, no clay (kept apart from our other projects).
- **Subjects:** the product's own metaphors made literal: an enclave monolith, sealed order slips, a lattice seal (ML-DSA), a drand orb, an oracle prism, a settlement press, a session capsule, ledgers, a quote reader.
- **Banned:** readable text, letters, digits, logos, real brands, people; never Dribbble or Lapa images as input.
- **Formats:** square objects 1024 x 1024 on true transparent alpha; scenes 1536 x 1024 on a near-black studio backdrop. Each is converted to WebP (objects 512 px, `cwebp -q 84 -alpha_q 90`; scenes 1600 px, `-q 80`), all under 300 KB.

Shared style line, appended to every object prompt:

> Premium 3D product render. Obsidian smoked glass and satin dark chrome, a precise industrial-design object with softly rounded bevels, lit from within by electric hot-pink #ff2d95 light (light-pipe edges, glowing core) with a faint ultraviolet #7a2cff bounce; low-key studio lighting, one soft key light from the upper left, crisp controlled reflections, three-quarter view from about 30 degrees above, one centred object with generous margins. Transparent background (true alpha: no backdrop, no floor, no cast shadow, no checkerboard). Square 1024x1024. No text, letters, numbers, logos, real brands or people.

Scene line, appended to every landscape prompt:

> Cinematic premium 3D render on a near-black #07060a studio backdrop, soft atmospheric electric-pink #ff2d95 and ultraviolet #7a2cff glow, obsidian smoked glass and satin dark chrome, low-key light, shallow depth of field, landscape 1536x1024. No text, letters, numbers, logos, real brands or people.


### v2 files

Every image was generated in one ChatGPT chat in Chrome (one image per message, downloaded as a blob, PNG originals kept outside the repo). Each prompt is `Create an image: <subject> <style line>`, with the scene line for `hero`, `og` and `docs-banner`. The subjects, as sent:

| File | Size | Used for | Subject |
|---|---|---|---|
| `v2/hero.webp` | 34 KB | landing hero stage | A tall obsidian smoked-glass enclave monolith standing on a low satin-chrome plinth, placed in the right third of the frame, its core glowing electric pink through a fine geometric lattice window; from the left, a loose stream of tiny scrambled glass slips and pink particles drifts into it, and from its right side it emits several perfectly straight, thin, parallel pink light beams; the left half of the frame stays dark, calm and empty for a headline. |
| `v2/og.webp` | 28 KB | nowhere since Dec 23 | Two slim obsidian glass order slips, each sealed with a round glowing pink lattice seal, float on either side of a small glowing obsidian enclave cube, all three joined by straight thin pink light beams; centred symmetric composition with calm dark space around it. |
| `v2/docs-banner.webp` | 20 KB | /docs index banner | A wide, calm panorama: a row of thin obsidian glass slabs standing in perspective like pages of a manual, each lit along its edge with a thin pink light line, fading into darkness on both sides; plenty of empty dark space in the upper half. |
| `v2/feat-tee.webp` | 27 KB | landing bento 01 | A square obsidian enclave chip with a satin dark-chrome heat spreader and fine contact edges, its core glowing electric pink through a small geometric lattice window in the top face. |
| `v2/feat-pq.webp` | 50 KB | landing bento 02 | A round satin dark-chrome seal disc, thick like a coin, its face precisely embossed with a geometric lattice of small holes through which electric-pink light shines from inside; it stands upright at a slight angle. |
| `v2/feat-beacon.webp` | 34 KB | explorer beacon card, beacon empty state | A clear smoked-glass orb resting in a slim satin dark-chrome ring stand, inside the orb a slow constellation of tiny glowing pink points of light arranged like a precise random scatter, a faint ultraviolet haze. |
| `v2/feat-oracle.webp` | 18 KB | flow step 3, chart empty state | A faceted triangular smoked-glass prism standing on one end on a thin satin-chrome base, a single thin electric-pink beam enters one face and leaves the opposite face as one precise straight line. |
| `v2/feat-settle.webp` | 31 KB | flow step 4 | A compact satin dark-chrome press device on an obsidian base, pressing two halves of a round glowing pink seal together into one; a precise mechanical, engineered object. |
| `v2/feat-deposit.webp` | 27 KB | flow step 2, wallet panel | A plain unmarked satin-chrome coin with a thin glowing pink rim sliding into the slot of a compact obsidian glass vault box whose slot glows pink. |
| `v2/feat-order.webp` | 21 KB | flow step 1, sealed book note, market panels | A slim obsidian glass order slip, folded once and sealed with a small round glowing pink lattice seal, floating at a slight angle. |
| `v2/head-explorer.webp` | 37 KB | explorer head + summary | A satin dark-chrome loupe lens hovering over a neat fanned stack of thin obsidian glass ledger tiles, each tile edge glowing pink, the lens magnifying a brighter pink glow. |
| `v2/head-session.webp` | 20 KB | session head | A sealed obsidian glass session capsule, pill-shaped, resting at a slight angle on a small satin-chrome cradle, a thin ring of pink light around its waist like a timer. |
| `v2/head-attestation.webp` | 14 KB | attestation head, status table | An upright obsidian glass certificate plate in a satin dark-chrome frame with a raised round chrome seal at its lower centre and a short ribbon of pink light hanging from the seal; the plate face is blank. |
| `v2/head-verify.webp` | 22 KB | verify head | A compact obsidian quote-reader device with a chrome-lipped slot on top and a thin smoked-glass card half inserted into it, pink light glowing from inside the slot around the card; the card is blank. |
| `v2/head-trade.webp` | 21 KB | trade market strip, 404 links | A slim obsidian glass display slab tilted toward the viewer on a chrome stand, behind its frosted glass face glowing pink candlestick bars are softly blurred by a privacy veil, nothing legible. |
| `v2/head-docs.webp` | 23 KB | docs nav, 404 links | An open book made of thin obsidian glass pages fanned from a satin-chrome spine, a soft electric-pink glow rising from between the blank pages. |
| `v2/empty-fills.webp` | 11 KB | fills tab empty | An empty shallow obsidian glass tray with a satin-chrome rim, a faint pink light line along its inner floor, nothing in it, calm and quiet. |
| `v2/empty-positions.webp` | 22 KB | positions tab empty | A satin dark-chrome balance beam resting perfectly level on a solid obsidian glass pivot, two small empty round chrome pans at its ends, a thin pink light line along the beam; sturdy object filling most of the frame. |
| `v2/empty-orders.webp` | 16 KB | open orders tab empty | A single blank obsidian glass order slip standing upright in a small satin-chrome clip stand, its sealed edge glowing faint pink, waiting. |
| `v2/empty-tape.webp` | 29 KB | batch tape empty, session txs empty | A short roll of blank smoked-glass tape coiled on a satin-chrome spool, the free end lying flat, its edge lit faint pink, nothing printed on it. |
| `v2/att-none.webp` | 20 KB | no attestation recorded | An empty satin dark-chrome display frame standing on a small obsidian plinth with no certificate inside it, only a faint pink glow filling the empty frame, waiting to be filled. |
| `v2/verify-ok.webp` | 22 KB | verifier accepted | A thin smoked-glass card held upright in a satin-chrome frame, a perfectly intact round lattice seal glowing bright pink at its centre, calm and verified. |
| `v2/verify-bad.webp` | 18 KB | verifier rejected | A thin smoked-glass card in a satin-chrome frame split cleanly along one diagonal into two slightly offset halves, a hot-pink glow leaking from the fracture line. |
| `v2/session-missing.webp` | 21 KB | session not found, no sessions | An empty satin-chrome cradle on an obsidian base where a pill-shaped capsule should lie, only a faint pink outline of light marking where the missing capsule would be. |
| `v2/lost-404.webp` | 20 KB | 404 | A small obsidian glass lantern with a domed satin-chrome hood and a handle, unlit and dark inside, standing alone, only a faint pink rim light on the hood edge. |
| `v2/setup.webp` | 31 KB | setup required (enclave), ticket blocked | An empty processor socket on a square obsidian circuit tile, satin-chrome contact pins arranged in a precise grid, a tiny pink standby light at one corner, the chip itself missing. |
| `v2/error.webp` | 26 KB | read errors, bad hash | A short braided satin-chrome cable whose plug has come out of a small obsidian port block, the plug hovering just beside the dark socket, two tiny pink sparks between them. |
| `v2/loading.webp` | 29 KB | verifier busy, no batch yet | A slim obsidian glass hourglass in a satin-chrome frame, tiny glowing pink cubes falling through its narrow neck. |
| `v2/seen-veil.webp` | 27 KB | what the network sees | An upright obsidian glass pane in a satin-chrome stand, its left half perfectly clear and its right half frosted, behind the frosted half a soft unreadable pink glow. |
| `v2/doc-architecture.webp` | 40 KB | docs: Architecture | Three thin rounded obsidian glass slabs stacked in a loose tower with gaps between them, joined by short vertical pillars of pink light, a small enclave chip glowing on the middle slab. |
| `v2/doc-sdk.webp` | 28 KB | docs: SDK | Two interlocking rounded obsidian building modules, a satin-chrome jack on one clicking into a pink-lit port on the other. |
| `v2/doc-security.webp` | 46 KB | docs: Security | A round satin dark-chrome vault door set in a square obsidian block, its locking bolts arranged in a ring and its centre wheel inlaid with a glowing pink diamond lattice, firmly shut. |
| `v2/doc-comparison.webp` | 27 KB | docs: Comparison | An obsidian balance scale with two shallow satin-chrome pans on a slender arm and a glowing pink fulcrum, one pan holding a clear glass cube and the other a glowing pink glass cube. |
| `v2/doc-testing.webp` | 50 KB | docs: Testing | A small obsidian rack holding three chrome-capped glass test vials, each filled to a different level with glowing pink liquid. |

`og-card.jpg` (Dec 23) is the picture in link previews: a 1200 x 630 screenshot of the landing. `v2/og-card.jpg`, a crop of `og`, was the one before.

## v4 (Dec 22): `v4/`

The eleven objects of /proof (`feat-*`, `error`, `seen-veil`, `verify-bad`, `setup`) and two empty states (`session-missing`, `att-none`), saved again at 1000 px from the same v2 originals so they stay sharp at 2x. The dark floor under each one is computed from the image itself: every column is mirrored about the point where the object meets the floor, then blurred and dimmed with distance. No new image was generated.

## v5 (Dec 23): `v5/`, generated with ChatGPT in Chrome

The two new demos. Only our own earlier pictures were attached as references. The short descriptions below stand for longer prompts; the style line at the top went with each.

| File | Where | What was asked for |
|---|---|---|
| `v5/scene-lantern.webp` | /demos/auction, background | The stage of a sealed auction just before it starts: one lantern, its core a glowing triangular lattice, on a low plinth of black glass before a closed curtain. The sides stay dark for words. |
| `v5/hand-rock.webp` | /demos/rps | A polite robot hand, seen exactly from the side: a closed fist. The forearm comes in from the left, with one pink ring around the wrist. |
| `v5/hand-paper.webp` | /demos/rps | The same arm, to the pixel. The hand is flat and open. |
| `v5/hand-scissors.webp` | /demos/rps | The same arm. Index and middle finger are spread. |
| `v5/hand-veiled.webp` | /demos/rps, until both hands are shown | The same arm. The hand is under a magician's black silk, and nothing of its shape shows. |

Changed by script afterwards: one broken row of the lantern's lattice was repaired from its own clean rows and the black lifted to #0b0610; the four hands share the forearm of `hand-rock`, so that they can be swapped without a jump; faint leftovers in the transparent parts were removed.

## v6 (Dec 30): `v6/`, rendered with Blender

| File | Where | What it is |
|---|---|---|
| `v6/scene-chairs.webp` | /demos/tender, background | A stack of school chairs in the place of the lantern. [`art/chairs.py`](art/chairs.py) makes it: `blender -b --factory-startup -P docs/art/chairs.py -- chairs.png 160 100`. The black was lifted to #0b0610 afterwards. |
| `v7/envelope.webp` | /demos/agents, the offers | The envelope of `v4/feat-order.webp`, cut out, 920 x 660, its edge faded. The page burns it on a canvas |
| `shots/agents.webp` | the tile of /demos/agents until Dec 31 | The page itself, step 3, without its buttons |

`v3/scene-refused.webp` came back with /cheat.

## v8 (Dec 31): `v8/`, generated with ChatGPT

The nine tiles of /demos, five of them on the landing too. Asked for as one set through the Codex CLI: the same stage, curtain, camera and light in every picture, one object on it. Only our own `v5/scene-lantern` and `v6/scene-chairs` were attached as references. They took the place of the cropped screenshots (`shots/`).

| File | Object |
|---|---|
| `v8/random.webp` | A die of black glass on one corner, its pips glowing pink |
| `v8/open-tender.webp` | A stack of pink school chairs |
| `v8/encrypted.webp` | A price chart inside a block of glass, broken up by its facets; cut a little closer afterwards |
| `v8/auction.webp` | The lantern with the glowing lattice |
| `v8/perps.webp` | A price chart, half of it behind a small curtain |
| `v8/sealed-tender.webp` | Three sealed envelopes in a rack, the middle one lifted |
| `v8/bots.webp` | Three small robots, each with a closed envelope |
| `v8/rps.webp` | Two robot hands, a fist and a flat hand |
| `v8/cheat.webp` | A closed glass box, and the crowbar that bent on it |
