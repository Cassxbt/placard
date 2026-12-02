# Placard

[![CI](https://github.com/Cassxbt/placard/actions/workflows/ci.yml/badge.svg)](https://github.com/Cassxbt/placard/actions/workflows/ci.yml)
![forge tests](https://img.shields.io/badge/forge_tests-31_passing-2fd08c)
![reverify](https://img.shields.io/badge/reverify-16%2F16_on_diana-2fd08c)
![network](https://img.shields.io/badge/QoreChain-diana_testnet-7c5cff)
![licence](https://img.shields.io/badge/licence-Apache--2.0-blue)

Printed payment codes the city stands behind.

[![Placard demo video, 2:43](docs/cover.png)](https://youtu.be/wWusNny8Lu4)

> A scammer's sticker can cover a parking meter's QR code. It cannot make the city vouch for the scammer.

Scammers print their own payment QR codes and paste them over parking meters, shop counters and charge points. A QR code cannot say who put it there, so the payer's phone pays whoever printed last. Placard moves the answer onto QoreChain. A Placard code holds only a registry address and a terminal id. Who that terminal pays is stored in `PayeeRegistry`, and every change to it carries the city's **ML-DSA-87** signature, verified on chain by QoreChain's `pqcVerify` precompile against the key its PQC registry holds for the city. The payer's app checks that endorsement before QoreX opens, then pays the endorsed account with a hybrid secp256k1 + ML-DSA-87 transfer.

| | |
|---|---|
| **Live app** | https://placard-city.vercel.app |
| **Judge path, no wallet** | https://placard-city.vercel.app/#/proof |
| **Category** | Quantum Pass, QoreChain testnet `qorechain-diana` (EVM chain id 9800) |
| **Registry** | [`0x291a798FeA2915744Df024449981f1A6cC27FAF9`](https://explore.qore.network/tx/0xec33f82bbe0cf7318999435f8f8ae24022db9b729093a88d2175aa657cfb5d2f?network=testnet) (deploy tx, block 11,154,554) |
| **Accepted** | City endorses `lot-a.meter-12`: [`0xa8465d0f…`](https://explore.qore.network/tx/0xa8465d0fd40ba5df47813f975ff2b3355e580da9846b3e883ff8e67fea52d572?network=testnet) |
| **Refused** | A valid secp256k1 signature from the city's own classical key: [`0x754890c8…`](https://explore.qore.network/tx/0x754890c813f52991dd0b59727f68c88b6d1431fef2d167c179edcde05d881b2a?network=testnet) reverts `BadPqcSignature` |
| **QoreX payment** | Hybrid-signed `MsgSend` from a QoreX wallet, `pqc_hybrid_verify status=verified`: [`9165F721…`](https://explore.qore.network/tx/9165F721D2C706652226C81B2B10B23101D695105B0500EEF5FEDE3DE1279734?network=testnet); the one recorded in the demo video: [`0735F502…`](https://explore.qore.network/tx/0735F5028D2F1B21ED49B44D3054C8015AED32EF5C7CAF1F535010056F8F9DAB?network=testnet) (block 11,169,012) |
| **Demo video** | [youtu.be/wWusNny8Lu4](https://youtu.be/wWusNny8Lu4) (2:43): the sticker scam, the city-signed registry, a live QoreX payment, every attack refused, and the forgery lab |
| **Built by** | `cassxbt` |

## The fastest way to judge Placard needs no wallet

Open [`/#/proof`](https://placard-city.vercel.app/#/proof). Every row is a transaction mined on diana. The page re-reads each one from the chain when it loads: its status, that it called the pinned registry, and the exact custom error a refusal reverted with (replayed with `eth_call` at the block before). A failed read shows as unknown, never as proven. Its forgery lab takes the city's real ML-DSA-87 signature out of the mined endorsement and checks it twice, in the browser with `@qorechain/pqc` and on chain with `pqcVerify`. Flip one bit and both refuse it. Sign the same text with a fresh ML-DSA-87 key and the browser confirms the signature is valid for that key, while `pqcVerify` refuses it as the city's.

The same checks from a terminal:

```sh
git clone https://github.com/Cassxbt/placard && cd placard/contracts && npm install
npx tsx scripts/reverify.ts      # 16 checks against diana, no keys, exits non-zero on any mismatch
```

| Claim | Number | Checked by |
|---|---|---|
| Foundry tests, precompiles mocked | 31 passing | `forge test` |
| EVM transactions mined against the registry | 13 (4 accepted, 9 refused) | `reverify.ts`, `/#/proof` |
| Refusals that reverted with the claimed error | 9 of 9 | `reverify.ts` decodes each revert |
| QoreX hybrid-signed payments to the endorsed payee | 1 in the evidence set, plus a second recorded live in the demo video (`0735F502…`); both ML-DSA-87 `verified` by the chain | `reverify.ts`, `/#/proof` |
| City key | ML-DSA-87, 2,592 bytes, possession proven, matches the hash pinned at deploy | `reverify.ts`, `/#/proof` |
| Payee key | ML-DSA-87, 2,592 bytes, possession proven | `reverify.ts`, `/#/proof` |
| Total live checks | 16 of 16 | `reverify.ts` |

## How a payment is refused

A payment happens only if it clears every gate.

| Gate | Where | What is refused |
|---|---|---|
| 0. The code names the pinned registry | app, [`placard.ts:88`](app/src/placard.ts#L88) | A bare `qor1…`/`0x…` address, or a code naming any registry the city does not run. Anyone can deploy their own registry and endorse themselves in it; the app trusts one. |
| 1. The terminal is endorsed | `lookup`, [`PayeeRegistry.sol:126`](contracts/src/PayeeRegistry.sol#L126) | Unknown, revoked and expired terminals. |
| 2. The endorsement is the city's ML-DSA-87 signature | `_verifyAuthority`, [`PayeeRegistry.sol:236-251`](contracts/src/PayeeRegistry.sol#L236-L251) | Forged signatures, a stranger's valid ML-DSA-87 signature, the city's classical signature, a key whose possession was never proven, and any key other than the one whose hash was pinned at deploy. |
| 3. The signature is valid once, for the state it shows | `revision`, [`PayeeRegistry.sol:98`](contracts/src/PayeeRegistry.sol#L98), [`:232`](contracts/src/PayeeRegistry.sol#L232) | Replays, and a signed endorsement that was never sent and is relayed after a revocation. |
| 4. Nothing changed since the scan | app, [`pages.tsx:311`](app/src/pages.tsx#L311); `payEndorsed`, [`PayeeRegistry.sol:119`](contracts/src/PayeeRegistry.sol#L119) | A terminal re-pointed between the scan and the payment. |
| 5. The chain confirms the transfer | app, [`qorex.ts:66`](app/src/qorex.ts#L66) | A receipt whose sender, payee or amount differ, or that carries no chain-verified ML-DSA-87 signature. |

```mermaid
flowchart LR
  subgraph City["City (authority)"]
    T["endorsementText()<br/>exact text, built on chain"] --> S["ML-DSA-87 signature<br/>qorechain-msg-v1 domain"]
  end
  subgraph Diana["QoreChain diana · EVM 9800"]
    R["PayeeRegistry.endorse()"]
    K["0x0a02 pqcKeyStatus<br/>key, possession, pinned hash"]
    V["0x0a01 pqcVerify"]
    R --> K --> V
    V -- "true + revision" --> E["Endorsed(merchantId, payee)"]
    V -- false --> X["revert BadPqcSignature"]
  end
  subgraph Payer["Payer's phone"]
    Q["scan placard:v1:registry:terminal"] --> P{"pinned registry?<br/>endorsed?"}
    P -- no --> N["Do not pay"]
    P -- yes --> M["QoreX signAndBroadcast<br/>hybrid MsgSend"]
  end
  S --> R
  E -. lookup .-> P
  M --> D["pqc_hybrid_verify: verified"]
```

## What the city signs

The registry builds the text itself, so the city signs exactly what QoreX shows it and nothing a relayer could alter. This is the text behind the accepted endorsement above, read with `endorsementText` at the block before it. It shows revision 3 because an earlier evidence run had already endorsed and revoked this terminal:

```text
Placard v1
action=ENDORSE
chain=qorechain-diana
evm_chain_id=9800
registry=0x291a798fea2915744df024449981f1a6cc27faf9
merchant_id=lot-a.meter-12
revision=3
payee_qor=qor143pnyr2p7fytsf2svz8axeexw39hs0lkzadcvt
payee_evm=0xac43320d41f248b82550608fd36726744b783ff6
replaces_qor=qor143pnyr2p7fytsf2svz8axeexw39hs0lkzadcvt
expires_utc=2027-12-02
expiry_unix=1827764958
label=Lot A meter 12
```

The signature covers `"qorechain-msg-v1|qorechain-diana|"` followed by this text (QoreChain message signing v1). Every field is bound: action, both chain ids, the registry address, the terminal, the revision, the payee in both address forms, the payee it replaces, and the term. Terminal ids are limited to `[a-z0-9._-]` and labels to printable ASCII without `|`, `"`, `\` or surrounding spaces, so neither can smuggle a fake line into what the clerk reads ([`:278`](contracts/src/PayeeRegistry.sol#L278), [`:290`](contracts/src/PayeeRegistry.sol#L290)). The `qor1` form is encoded in Solidity ([`:199`](contracts/src/PayeeRegistry.sol#L199)) because diana's bech32 precompile is not active; it matches the reference encoder in tests. Endorsements expire within two years ([`:153`](contracts/src/PayeeRegistry.sol#L153)).

## Evidence

All on diana. Explorer links open the testnet view.

| # | What was tried | Result | Tx |
|---|---|---|---|
| 1 | Genuine endorsement by the city | accepted | [`0xa8465d0f…`](https://explore.qore.network/tx/0xa8465d0fd40ba5df47813f975ff2b3355e580da9846b3e883ff8e67fea52d572?network=testnet) |
| 2 | Replay of the same endorsement | `BadPqcSignature` | [`0x8b695cc7…`](https://explore.qore.network/tx/0x8b695cc7f9b62f1f6c1c286ba0275e1f239822c3bd55d3aca52224ab7e290de1?network=testnet) |
| 3 | City's valid signature for the payee, resubmitted naming the attacker | `BadPqcSignature` | [`0x9e284c11…`](https://explore.qore.network/tx/0x9e284c1197b8bd71207f84cb41f5f3b3e4740591a5462aabf76d8e2fc38ee4cc?network=testnet) |
| 4 | Forged signature (random bytes) | `BadPqcSignature` | [`0x02aeb5ec…`](https://explore.qore.network/tx/0x02aeb5ec0ab5d04107d6962443cf7f8b52ddeaa6929a66f00b9615889487387e?network=testnet) |
| 5 | Valid secp256k1 signature from the city's classical key | `BadPqcSignature` | [`0x754890c8…`](https://explore.qore.network/tx/0x754890c813f52991dd0b59727f68c88b6d1431fef2d167c179edcde05d881b2a?network=testnet) |
| 6 | Endorsement with a spoofed line in the label | `BadLabel` | [`0x901d079a…`](https://explore.qore.network/tx/0x901d079aa8ffea3743897522ddf1732eec18acd2e7ce7ae511cedd3b092b1b85?network=testnet) |
| 7 | Payment through the registry to the endorsed payee | accepted | [`0x7bda4e1c…`](https://explore.qore.network/tx/0x7bda4e1c3cf92319f28f5c26bf1d0fec15c35ab67806e5be0b30d47184dca937?network=testnet) |
| 8 | Payment naming a payee the terminal does not pay | `PayeeChanged` | [`0x02103b0f…`](https://explore.qore.network/tx/0x02103b0fbe075869f1ea0f1717fa9f02795a6c04d06f58479795dc5761c250a6?network=testnet) |
| 9 | Revocation by the city | accepted | [`0x55371c34…`](https://explore.qore.network/tx/0x55371c34f316d233cb24050378002fdf689091510df9c7707ef0360daa3a0ec4?network=testnet) |
| 10 | Valid endorsement signed before the revocation, relayed after it | `BadPqcSignature` | [`0x4e40786f…`](https://explore.qore.network/tx/0x4e40786f2c121da7db1042e27f3fd7d719b3ff7e4ddf2ef3d4e577fe620edef7?network=testnet) |
| 11 | Payment to the revoked terminal | `EndorsementRevoked` | [`0x51ff2713…`](https://explore.qore.network/tx/0x51ff27134279f3eea01f77a39f6f7ab482db726fc7780de3f0f0a6563d3725b4?network=testnet) |
| 12 | Payment to a terminal the city never endorsed | `NotEndorsed` | [`0xe19c56d1…`](https://explore.qore.network/tx/0xe19c56d175b08c56c080b234ea93b5fb8c0ba1fa050b38e7fdcb06fe83363a43?network=testnet) |
| 13 | Endorsement that stays live for the demo | accepted | [`0xa2bd2931…`](https://explore.qore.network/tx/0xa2bd2931eb0b251b98660ef5f8134682d309edf643c02005f0a693c7a867cca9?network=testnet) |
| 14 | QoreX wallet pays the endorsed payee, hybrid `MsgSend` | accepted, ML-DSA-87 `verified` | [`9165F721…`](https://explore.qore.network/tx/9165F721D2C706652226C81B2B10B23101D695105B0500EEF5FEDE3DE1279734?network=testnet) |

Refusals were sent with an explicit gas limit so they mine as reverts instead of being dropped at estimation. Each is signed against the terminal's current revision, so the only thing wrong with it is the attack it names. The relay sent them through an EVM authorization window scoped to the registry alone. Raw records: [`contracts/proofs/diana.json`](contracts/proofs/diana.json).

## QoreChain integration

**Quantum Pass requirements**

| Requirement | How Placard meets it |
|---|---|
| Built with `create-qorechain-dapp` | `contracts/` from the `foundry` template (its `scripts/window.ts` opens the EVM window), `app/` from `fullstack-web`; `create-qorechain-dapp` 0.14.0 pinned in [`package.json`](package.json) and [`app/package.json`](app/package.json) |
| Connects QoreX | [`qorex.ts`](app/src/qorex.ts) uses `@qorechain/qorex-types`: `getQorexNative`, `hasCapability`, `qorexSignAndBroadcast` |
| Deployed on testnet | `PayeeRegistry` at `0x291a798F…FAF9` on diana |
| One hybrid-signed transaction | Evidence row 14: QoreX `MsgSend`, chain event `pqc_hybrid_verify status=verified algorithm_id=dilithium5` |

**Post-quantum features used, and where**

| Feature | Use | Code |
|---|---|---|
| `pqcVerify` precompile `0x0a01` | Verifies the city's ML-DSA-87 signature over the endorsement text, on chain | [`PayeeRegistry.sol:249`](contracts/src/PayeeRegistry.sol#L249) |
| `pqcKeyStatus` precompile `0x0a02` | Fetches the city's key; requires `registered`, ML-DSA-87, 2,592 bytes, `possessionProven`, and the pinned hash. Fails closed on a short or missing answer | [`PayeeRegistry.sol:237-245`](contracts/src/PayeeRegistry.sol#L237-L245) |
| PQC key registry with proof of possession | City, relay and payee keys all registered from `@qorechain/sdk` | [`window.ts:136`](contracts/scripts/window.ts#L136) (`npm run window register`) |
| Message signing v1 domain | `qorechain-msg-v1|qorechain-diana|` + text, the format QoreX `signArbitrary` produces | [`PayeeRegistry.sol:248`](contracts/src/PayeeRegistry.sol#L248), [`prove.ts`](contracts/scripts/prove.ts) |
| Hybrid secp256k1 + ML-DSA-87 transactions | The QoreX payment, and the relay's native transactions (window opening, funding) signed with `EthNativeSigner` in hybrid mode; key registrations are classical by design | [`qorex.ts:30`](app/src/qorex.ts#L30), [`window.ts`](contracts/scripts/window.ts) |
| EVM authorization window, scoped | `allowed_targets` limited to the registry for every proof transaction | [`scripts/window.ts`](contracts/scripts/window.ts) |
| `@qorechain/pqc` | Browser-side ML-DSA-87 verify, keygen and sign in the forgery lab | [`Judges.tsx`](app/src/Judges.tsx) |

**Take each QoreChain piece away, and this is what breaks**

| Remove | What breaks |
|---|---|
| `pqcVerify` (`0x0a01`) | The registry can no longer check the city's ML-DSA-87 signature on chain. An endorsement becomes only as trustworthy as whoever relays it, so a leaked relay key could point any terminal at a scammer. |
| `pqcKeyStatus` (`0x0a02`) and the PQC key registry | The registry cannot fetch the city's key from the chain or confirm it is registered, ML-DSA-87 and possession-proven. It would have to accept a key from the caller, and the hash pinned at deploy would have nothing to check against. |
| QoreX hybrid signing | The payment falls back to secp256k1 alone: the payee would be chosen under a post-quantum key and paid with a classical one. |
| Message signing v1 (`qorechain-msg-v1`) | The city would need a bespoke signer. With it, the readable text a city operator approves in QoreX is byte for byte the text the registry verifies. |
| Scoped EVM window | The relay's EVM calls run inside an authorization window limited to the registry. Without the scope, a leaked relay key could call any contract; with it, it can only call the registry, where every change still needs the city's signature. |
| `@qorechain/pqc` | The forgery lab loses its second, independent verifier: a judge would see only the chain's answer, not the browser's and the chain's side by side. |

## Why post-quantum

The sticker attack is classical; the pinned registry stops it today. The quantum risk is the city's key. One authority vouches for every terminal for years. Once a quantum computer can recover a secp256k1 private key from its public half, whoever holds the city's classical key could redirect every terminal at once, without printing anything. Placard's registry accepts only the city's ML-DSA-87 signature from the exact key it pinned: evidence row 5 is a perfectly valid signature from the city's own secp256k1 key, refused on chain. QoreChain's own account of its August incident put it plainly: the signatures worked; the missing piece was authorization. Placard binds both.

## Run it

```sh
# contracts: 31 tests, the precompiles mocked
cd contracts && npm install && npm run forge-std && forge test

# re-check every published claim against diana (no keys)
npx tsx scripts/reverify.ts

# app
cd ../app && npm install && npm run dev      # http://localhost:5173
```

Deploying your own registry and mining fresh evidence is described in [`contracts/README.md`](contracts/README.md).

`contracts/` and `app/` were scaffolded with QoreChain's starter, `create-qorechain-dapp` 0.14.0, from its `foundry` and `fullstack-web` templates, and keep its layout. To scaffold the same way:

```sh
npx create-qorechain-dapp@0.14.0 contracts --template foundry --network testnet
npx create-qorechain-dapp@0.14.0 app --template fullstack-web --network testnet
```

Compiler: `solc` 0.8.28, optimizer on (200 runs), `evm_version = "cancun"` ([`contracts/foundry.toml`](contracts/foundry.toml)).

## Testnet addresses

| Role | Address |
|---|---|
| `PayeeRegistry` | `0x291a798FeA2915744Df024449981f1A6cC27FAF9` |
| City (authority), ML-DSA-87 key pinned | `qor17qr0djn7ee0lg88sffdzj2cygp2gttc6fpfhmk` (`0xf006F6cA7eCE5Ff41Cf04a5A292b04405485aF1A`) |
| Relay (deployer, sends the evidence) | `qor1ma9er53g9l78kgpdvjay3fk5ug7vmyumvxe92k` (`0xDF4b91d2282FfC7b202D64BA48a6D4E23ccD939B`) |
| Endorsed payee for `lot-b.meter-7` | `qor143pnyr2p7fytsf2svz8axeexw39hs0lkzadcvt` (`0xac43320d41f248b82550608Fd36726744b783Ff6`) |
| QoreX payer (evidence row 14) | `qor1uzd9ntrepfpsv9l3gwxtqlhkk2f7y4kdj23270` |

## Repository

| Path | What it is |
|---|---|
| [`contracts/src/PayeeRegistry.sol`](contracts/src/PayeeRegistry.sol) | The registry: endorse, revoke, `payEndorsed`, free `checkEndorse`/`checkRevoke` dry runs, the signed texts |
| [`contracts/test/PayeeRegistry.t.sol`](contracts/test/PayeeRegistry.t.sol) | 31 tests, including stale-signature, replay, rotated-key and precompile-outage cases |
| [`contracts/scripts/prove.ts`](contracts/scripts/prove.ts) | Mines the evidence set |
| [`contracts/scripts/reverify.ts`](contracts/scripts/reverify.ts) | Re-checks the evidence from chain, no keys |
| [`contracts/proofs/diana.json`](contracts/proofs/diana.json) | Every evidence transaction and its expected outcome |
| [`app/`](app/) | Overview, Verify & pay, Registry, Print a code, Proof |
| [`AI_USAGE.md`](AI_USAGE.md) | How AI agents built and reviewed Placard, and what the developer did |

## Limits, stated plainly

- **Scans outside the app.** A phone camera that opens a link directly skips Placard's check. Placard protects payers who scan with it.
- **The native payment gate is in the app.** QoreX pays on QoreChain's native lane, where a contract cannot intercept a `MsgSend`. The app checks the endorsement on chain and re-checks it immediately before QoreX opens. `payEndorsed` enforces the same gate on chain for EVM payers (rows 7, 8, 11, 12).
- **Testnet only.** `pqcVerify` and `pqcKeyStatus` are active on diana, not on mainnet; there every check fails closed.
- **One key per registry.** The city's key hash is fixed at deploy. A rotated or compromised ML-DSA-87 key means deploying a new registry.
- **One signature per revision.** If the city ever signed two different endorsements for the same revision, whichever is relayed first wins. A city should never hand out competing signatures for the same revision.
- **The demo city is a development account.** Its endorsements were signed from the command line with `@qorechain/sdk` under the same message-signing domain QoreX's `signArbitrary` uses. A city operator would sign in QoreX.

## Prior art

Merchant-signed invoices verified with `pqcVerify` exist in this fest ([Tillmark](https://build.qorechain.io/p/tillmark)), as do post-quantum signed payment requests ([Bervis](https://build.qorechain.io/p/bervis)) and receipts ([Chit](https://build.qorechain.io/p/chit)). Payout-redirect fraud is also the target of [PayeeProof](https://build.qorechain.io/p/payeeproof) (an AI agent checking a subcontractor's wallet before paying) and [Truebill](https://build.qorechain.io/p/truebill) (invoices payable only to the on-chain address). Placard's difference is who signs and what is signed: a third-party authority vouching for a static, printed code at a public terminal, so a payer can tell the city's sticker from a stranger's.

## Credits

Built on QoreChain's [`@qorechain/sdk`](https://www.npmjs.com/package/@qorechain/sdk), [`@qorechain/evm`](https://www.npmjs.com/package/@qorechain/evm), [`@qorechain/pqc`](https://www.npmjs.com/package/@qorechain/pqc), [`@qorechain/qorex-types`](https://www.npmjs.com/package/@qorechain/qorex-types) and [`create-qorechain-dapp`](https://www.npmjs.com/package/create-qorechain-dapp); [viem](https://viem.sh), [CosmJS](https://github.com/cosmos/cosmjs) and [`cosmjs-types`](https://github.com/confio/cosmjs-types); [React](https://react.dev), [Vite](https://vite.dev), [Motion](https://motion.dev) and [`qrcode`](https://github.com/soldair/node-qrcode); [Foundry](https://getfoundry.sh) and [`forge-std`](https://github.com/foundry-rs/forge-std); the [Overpass](https://fonts.google.com/specimen/Overpass) typeface. AI assistance is documented in [`AI_USAGE.md`](AI_USAGE.md).

## Licence

[Apache-2.0](LICENSE).
