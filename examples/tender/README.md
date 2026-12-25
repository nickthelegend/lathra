# A sealed tender

Somebody has a job to give. Everybody who wants it asks a price, sealed. The lowest price gets the job and is paid at the end, in one
transaction, out of the stake of whoever gave it. The other prices are never told, not even to them.

The rules are the part of [`src/lib.rs`](src/lib.rs) above the tests, about 40 lines. The two tests run without a server:

```sh
cargo test
```

Build it, hand it in, and play a round with four throwaway wallets on testnet:

```sh
rustup target add wasm32-unknown-unknown
CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$HOME=~" cargo build --release --target wasm32-unknown-unknown
npm install --no-save @stellar/stellar-sdk https://github.com/nickthelegend/lathra/releases/download/v0.4.0/lathra-sdk-0.4.0.tgz
npx lathra deploy target/wasm32-unknown-unknown/release/tender.wasm
node play.mjs tender@…
```

The highest price that can be asked is the stake. The winner's price can be read on Stellar afterwards, because the payout is public.
Whoever runs a server without a secure machine can read every price. That goes for Lathra's public server, too.
