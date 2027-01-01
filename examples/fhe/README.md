# Add two numbers that stay encrypted

[`total.ts`](total.ts) encrypts a salary and a bonus on your computer. Lathra's public server adds the two ciphertexts, and answers whether the total is more than 5000. It opens the two results for you alone, and your salary not at all.

```sh
git clone https://github.com/nickthelegend/lathra && cd lathra
pnpm install
pnpm example:fhe
```

It needs no account and no money. Every step is printed: who did it, how many bytes it was, and how long it took. A step takes a few seconds there.

Against a server of your own: `pnpm start:encrypted` in another terminal, then `LATHRA_SERVER=http://localhost:8790 pnpm example:fhe`.

The server holds the decryption key, and our public server is run by us. [Who has which key](../../docs/FHE.md#fhe-in-code).
