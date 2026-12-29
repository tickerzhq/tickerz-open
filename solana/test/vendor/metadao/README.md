# MetaDAO's conditional vault, for tests only

`conditional_vault.so` is the program at [`VLTX1ishMBbcX3rdBWGssxawAo1Q2X2qxYFYqiGodVg`](https://explorer.solana.com/address/VLTX1ishMBbcX3rdBWGssxawAo1Q2X2qxYFYqiGodVg), read from Solana mainnet on Dec 29, 2026. sha256 `bd19fac056e9d777ec0a4eb93d658293a31a7f4a2a701cda6eafb515009a1b89`. The tests settle markets on it, so they run on the code that would hold the money.

It is MetaDAO LLC's work ([source](https://github.com/metaDAOproject/programs)), under the Business Source License 1.1 in `LICENSE`, which allows copying and use that is not production. It is not under this repository's license. Nothing here ships it or runs it outside a test.

MetaDAO can upgrade the program. `npm run vault` in `solana/` compares this file with mainnet. When it says the two differ, read what changed in `resolve_question` before you replace the file.
