# The Oracle program on Solana

Program [`838cdWMpb2WeAT4stt7rgaBcwEcJh5ziS9P9RKLeTw7o`](https://explorer.solana.com/address/838cdWMpb2WeAT4stt7rgaBcwEcJh5ziS9P9RKLeTw7o), live on mainnet since Dec 2, 2026. It keeps one account per ticker with its newest signed numbers. The account's layout is at the top of `programs/tickerz_oracle/src/lib.rs`, and the [methodology](https://tickerz.com/methodology) says how to read one from another program.

- Only the publisher's key can write a number. Every write adds one and none can be edited. The account holds the newest 16, so older ones leave it. (The program's top comment says 16 before the newest. The code keeps 16 in all.)
- A number starts provisional. A final number can only be followed by a correction, and the correction must change the value.
- Tickerz holds the upgrade key, so it can replace this program.

## Check it against mainnet

```bash
cd solana && cargo test && cargo-build-sbf && cd ..
npx tsx solana/compare.ts solana/target/deploy/tickerz_oracle.so
```

A build carries the path of the machine that made it, so two machines rarely give the same bytes. The program on mainnet was built on a Mac. On Dec 29, 2026 a Linux build with platform tools 1.57 had the same size and 23,172 of 23,174 instructions the same, leaving out addresses and the order of functions. The two that differ hold one 128-bit constant. We read it as a type id the Rust compiler makes from the build path, and have not proved that.

What the check cannot tell: this program's data loads at address 0, so a 64-bit load of a number below 20,984 reads as an address and is left out. It compares instructions, not the text and tables they point at.

Explorers show the program as unverified. They need the exact bytes from their own container, which takes one redeploy with the upgrade key.
