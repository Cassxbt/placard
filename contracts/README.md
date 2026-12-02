# Placard contracts

`PayeeRegistry.sol`: a city endorses which account each printed payment code pays. Every
endorsement and revocation carries the city's ML-DSA-87 signature, verified on chain with the
`pqcVerify` precompile (`0x0a01`) against the key `pqcKeyStatus` (`0x0a02`) returns, pinned by hash.

```sh
npm install && npm run forge-std
forge test                      # 31 tests, precompiles mocked
npm run reverify                # re-checks every mined proof on diana, no wallet needed
```

Deploying and mining proofs needs a funded relay key with a registered ML-DSA-87 key in `.env`
(see `.env.example`). The city's keys are read from `PLACARD_KEYS_DIR` (default `../../build/.keys`)
and never leave the machine:

```sh
QORE_WINDOW_TXS=1 npm run window open                                    # unscoped, for the deploy
npm run deploy:testnet
QORE_WINDOW_TARGETS=<registry> QORE_WINDOW_TXS=15 npm run window open    # calls to the registry only
npm run prove -- <registry>                                              # 13 txs; writes proofs/diana.json
```

`scripts/window.ts` comes from `create-qorechain-dapp` 0.14.0 (foundry template), extended with
`QORE_WINDOW_TARGETS` to scope the window to the registry.
