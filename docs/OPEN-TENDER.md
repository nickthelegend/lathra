# Nobody opens it early

A school asks for 200 chairs. It can put up 20 test XLM. Each supplier encrypts a price for the same future drand quicknet round. When the round arrives, **everyone can decrypt every correctly sealed price**, including the losing prices. The [sealed tender](../examples/tender) keeps losing offers private from the public, but its server can read them.

This is testnet software with test money and no audit. The [demo](../apps/web/src/pages/OpenTender.tsx) runs at `/demos/open-tender`. The page makes the school wallet, your wallet and two more for Bot 1 and Bot 2. All four are test wallets local to that tab. The bots choose random prices. Reloading the same tab restores the tender from Stellar. The tab keeps its public id, address labels and transaction links. A new test wallet can pay fees to open existing bids and settle. Reloading during submission skips any bids still unsent. Keep the page open through settlement. There is no background service for open tenders.

## Who can see what

* The bidder, their device and any agent given the price know it. Use a client you trust. A modified web page could collect your input. The published client sends ciphertext directly to Stellar. Lathra's session server has no role or decryption key.
* Until release, confidentiality depends on the drand threshold withholding the signature, secure local randomness and the security of the quicknet IBE scheme. A signing quorum could release early. The contract cannot detect an early leak. Ledger time can lag real time. The 30-second cutoff reduces that risk but cannot eliminate it.
* The buyer, asset, budget, deposit, SHA-256 of the UTF-8 job, round, addresses, order, timestamps and sealed bytes are public. A short job can be guessed from its hash. Confirm the job and token before bidding. The contract does not check delivery of chairs or protect against a dishonest token.
* Anybody can post the signature and openings. Somebody must actually do so before close. Censorship, congestion, a short window or a failure to relay can cost a bidder the deposit and change who wins. Bidders should check their own opening. There is no restriction to one wallet per person.

## Rules

1. The buyer authorizes `create`, transferring the positive budget into escrow. The id is the leading eight bytes of SHA-256 over the buyer's ScVal XDR and a random big-endian u64 nonce. The pinned [beacon](../contracts/beacon) supplies the current round. The future round must be within 864,000 rounds and more than 30 seconds away. Its release time is `1692803367 + 3 × (R − 1)` Unix seconds. The buyer chooses an opening window of 30 to 86,400 seconds.
2. Up to 16 distinct bidders other than the buyer authorize `bid` with the exact positive deposit. Bids close 30 seconds before release. The contract stores U, V and W in submission order. A deposit puts a cost on filling slots with ciphertext nobody can open.
3. From release until the exclusive close, call `open` with the bidder, sigma and message. The pinned beacon must have verified the exact round's BLS signature. The contract checks U, W, a positive price and the binding described below. It refuses a second opening.
4. At close anybody can call `settle`. The lowest opened price within budget wins. Equal prices favor the earlier bid, regardless of opening order. The winner receives that price, the buyer gets the unspent budget and every opened bidder gets their deposit, including those over budget. Unopened deposits go to the buyer **when there is a winner**. With no eligible price everyone gets their own funds back. An empty tender needs no publication. If the round remains unavailable, settlement can refund everyone seven days after close. A failed recipient transfer is recorded in `owed`. Anyone may call `claim(tender, recipient)` to retry payment to that same address.

## Wire format

The [SDK](../packages/sdk/src/tlock.ts) uses the 32-byte IBE payload of `tlock-js` 0.9.0 (`encryptOnG2RFC9380`, `decryptOnG2`), without an age file wrapper. The [vectors](../fixtures/drand/tender.json) came from those functions with the [recorded quicknet round 1000](../fixtures/drand/quicknet.json). The public key and U are compressed G2 points. The signature is in G1. The identity is SHA-256 of the round as a big-endian u64.

The message contains 8 bytes of positive price in stroops, big-endian, 12 bytes of random salt, then 12 leading bytes of SHA-256 over the big-endian tender id and the bidder's ScVal XDR. Copying somebody else's ciphertext cannot create an eligible bid for another address.

* U is H3(sigma, message) times the G2 generator. H3 hashes `IBE-H3`, the random 32-byte sigma and the message in order. Hash the little-endian two-byte counter starting at 1 followed by that digest. Shift the leading byte right one bit. Retry from the original digest until the big-endian value is below the scalar order.
* V is sigma XOR H2 of the pairing of the round signature with U. H2 hashes `IBE-H2` followed by the target field element in Kilic coefficient order. Encryption computes the same element using the hashed identity, public key and scalar.
* W is the message XOR SHA-256 of `IBE-H4` followed by sigma.

The [contract](../contracts/open-tender/src/lib.rs) recomputes U and W. It does not recompute V. V lets a third party recover sigma. A bidder who deliberately corrupts V could still supply the original opening themselves after release. This would open the committed price. The deposit discourages withholding, without guaranteeing public recoverability of malformed bids.

## Testnet evidence, December 30

Ours. Three Friendbot wallets ran tender `5c81d4df491c9223` on [the deployed contract](https://stellar.expert/explorer/testnet/contract/CDE4YBJZBDHRTCQXB47L7EOAHTUGFEMUTIT4A2TGZMSFCVFIOIO3FNAR). Quicknet round 35281654 unlocked both offers. The contract paid 6.5 test XLM and recorded no unpaid balances.

| Step | Stellar transaction |
|---|---|
| Upload | [`5630e0b4…9f9c`](https://stellar.expert/explorer/testnet/tx/5630e0b47b0878ed0e23ccfefeb451a6bd87500bd4dacc99a6ea060bd1d39f9c) |
| Deploy | [`9f133de5…3d57`](https://stellar.expert/explorer/testnet/tx/9f133de53d72600f9c4d0143889212e2e7827d07ccc266312a93a1e974e93d57) |
| Lock 20 test XLM | [`8ef238ff…6a6e`](https://stellar.expert/explorer/testnet/tx/8ef238ffb424cf8eafbd1c11fbe86744f4236ed3d747b8332780dd680acd6a6e) |
| Seal offer A | [`376165ce…7321`](https://stellar.expert/explorer/testnet/tx/376165ceff7b1f8d42264a593a00e29fc70864d6fd08af38b971ca6172c77321) |
| Seal offer B | [`33738aaa…302d`](https://stellar.expert/explorer/testnet/tx/33738aaa8e3209c18c527ec5ff8a7b1ce7b313d7e4529cb363258391fbea302d) |
| Verify the quicknet signature | [`03a99740…a3d0`](https://stellar.expert/explorer/testnet/tx/03a99740fa151aeb956822e419d14317e64eb8f1c0263926df8c66654f79a3d0) |
| Refuse a changed price (`WrongOpening`) | [`0de40e5f…d77e`](https://stellar.expert/explorer/testnet/tx/0de40e5f44d2e21f268dc84ac478cdd48601e1790b85776928b99b649aa6d77e) |
| Open 8 test XLM | [`84143fef…ef9d`](https://stellar.expert/explorer/testnet/tx/84143fef78d639d37d436cada36c0f84fe1b9893ce05e458954c0e5d13daef9d) |
| Open 6.5 test XLM | [`1aa98cd4…fe41`](https://stellar.expert/explorer/testnet/tx/1aa98cd44c3aad817794198e3662b5384da515f774b83e3c9a8024ebd6dcfe41) |
| Pay the winner and return deposits | [`0cea7fc1…06f6`](https://stellar.expert/explorer/testnet/tx/0cea7fc141de029ae201b974f8ef4263a4a38ca4614f551615f3ea5f6cf306f6) |

## Run it

```sh
pnpm exec tsx scripts/open-tender.ts
pnpm verify --live
```

The script funds fresh wallets with Friendbot, submits two prices, changes one opening by a stroop and sends the refused transaction to the ledger. It records the run in [testnet-runs.jsonl](../deployments/testnet-runs.jsonl) and the latest receipt in [open-tender.json](../deployments/open-tender.json). Verification checks the deployed Wasm hash, the ledger outcomes, refusal diagnostics, both decrypted prices and the paid winner.

For an independent client, use `openTender(signer, terms)`, then `sealBid(signer, id, price, deposit)` for each supplier. All amounts are bigint stroops. Read the round and deadlines with `readTender(id)`. Call `openBids(signer, id)` during the window, then `settleTender(signer, id)` at close. The [MCP tools](MCP.md) accept decimal test XLM instead.
