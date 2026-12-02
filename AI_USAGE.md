# AI usage

Placard was designed and built by `cassxbt`. AI tools worked under the developer's direction as an implementation pair and as adversarial reviewers. The developer:

- made every product, design and security decision;
- decided which review findings to act on;
- approved every change that reached the repository, the chain or the public site.

AI output was treated as a draft to be checked, never as an answer. Every claim in this repository is backed by a test, by the live chain, or by `contracts/scripts/reverify.ts`.

## Roles

| Role | Who | What they did |
|---|---|---|
| Lead engineer | `cassxbt` | Chose the problem and the design. Settled every open design and security question. Directed the implementation and set the quality bar. Tested the live app by hand. Approved every commit, deployment and on-chain action. Signed the QoreX payment. |
| Implementation pair | Claude Opus 5.5 in Claude Code | Drafted code, tests, scripts and documentation to the developer's decisions. Reproduced each review finding before fixing it. |
| Adversarial reviewers | Claude Sonnet 5.5 agents; "Neon", an independent agent (Gemini in Google Antigravity) | Tried to break the contract, the app and the docs at each milestone, and checked their claims against the live chain. Neon ran in a separate toolchain and context, so it saw only the code and written reports. |

## How the developer ran the build

- **Problem and design.** Chose, from the candidate problems, to fix payment-code swapping at public terminals, with a third party (the city) vouching for each printed code on chain. Picked the name.
- **Security rules.** Approved the design's core rules:
  - Pin the city's ML-DSA-87 key by hash at deployment.
  - Trust exactly one registry in the payer's app.
  - Make payers name the payee they were shown.
  - Accept each signature once, against the terminal's current state.
- **Review discipline.** Set up two independent review lines from two vendors. Required every finding to be reproduced against the code or the chain before anyone acted on it, and rejected findings that did not hold.
- **Quality bar.**
  - Rejected the first interface as not good enough and required a complete, multi-page product.
  - Tested the deployed site by hand and reported a scrolling fault on desktop Chrome, fixed in `317d1ac`.
- **On-chain operations.**
  - Approved funding, each deployment and each evidence run.
  - Signed the QoreX payment personally: no agent held the wallet.
- **Repository hygiene.**
  - Set the commit rules.
  - Kept the repository private until a final secret sweep.
  - Required that every published number be re-checkable.

## The build loop

Every milestone ran the same loop:

1. **Pre-flight on the real chain.** Before product code: scaffold with `create-qorechain-dapp`, register an ML-DSA-87 key, send a hybrid-signed transaction, open an EVM window, deploy. The precompiles' behaviour was measured live, not assumed.
2. **Build with tests as the loop condition.** The contract and its tests were written together. A milestone was done when the tests and a live check on diana agreed.
3. **Adversarial review.** Reviewers attacked the result, and the developer decided what to fix.
4. **Fix, prove, publish.** Each fix gets a test and, when it touched the contract, a redeployment and fresh on-chain evidence. `reverify.ts` and the `/#/proof` page re-check everything from the chain, with no keys.

## What the review loop caught

AI reviewers found these. Each was reproduced before it was fixed, and every fix landed before submission. Each fix can be checked in the git history or on chain.

| Finding | Reviewer | Fix | Where |
|---|---|---|---|
| An endorsement the city signed but never sent stayed valid until expiry, so anyone holding it could undo a later revocation | Sonnet | Every signed text names the terminal's next revision, so a signature is valid once, against the state it shows. Four regression tests; proof 10 is this attack refused on chain. | `b145680` |
| `payEndorsed` paid whoever was endorsed when the transaction executed, not the payee the payer saw | Sonnet | The payer passes the payee it was shown; a change reverts `PayeeChanged` (proof 8) | `b145680` |
| A line break in a label could fake a line in the wallet's approval sheet | Neon | Strict character rules for terminal ids and labels; the text views refuse bad input (proof 6) | `aebe406`, `b145680` |
| The bech32 precompile is not active on diana, so the signed text could only show `0x` addresses | Neon | A Solidity `qor1` encoder, tested against the reference implementation | `aebe406` |
| The demo's "scammer" sticker used the deployer's own address | Neon | A separate address that never signed anything | `57e0b90` |
| The payment's amount was parsed through floating point, and the endorsement could change between check and pay | Neon | Exact integer parsing, plus a re-check right before QoreX opens | `57e0b90` |
| The payment confirmation trusted a transfer event without the chain's ML-DSA-87 verdict | Neon | It now requires `pqc_hybrid_verify status=verified` and matches the sender, payee and amount | `57e0b90` |
| Explorer links opened mainnet in a clean browser | Neon | Links open the testnet view | `57e0b90` |
| Two proof transactions failed for more than one reason, so they did not isolate the attack they named | Neon | Refusals re-signed against the current revision, and the evidence set mined again | `57e0b90` |
| The payee account had no ML-DSA-87 key | Neon | Registered with proof of possession | on chain |
| diana's nodes refuse log queries over 10,000 blocks, so the Registry page would have stopped working hours after deployment | Neon | Events read from pinned transaction receipts, plus a scan of recent blocks | `16f889b` |
| The Pay page clipped its pay button on a 375-pixel phone; a green verdict stayed on screen after the code was edited | Neon | Layout fixed; editing a code withdraws its verdict | `16f889b` |
| `reverify.ts` did not check two things the README said it checked | Neon | It now checks each transaction's target contract, the key size and the payee's key | `d93c5d3` |

Some findings were rejected because they did not hold:

- A warning about a "legacy 96-byte precompile guard" came from a reviewer's own earlier draft spec, not from this code.
- A blanket warning against `@qorechain/qorex-types` applied only to its `signArbitrary` typing, which Placard does not call. Its `qorexSignAndBroadcast` helper is used as published.

## Constraints found while building

- The bech32 precompile (`0x0400`) is not active on diana. Only `0x0901`, `0x0C01`, `0x0a01` and `0x0a02` are.
- QoreX's default (coin-118) accounts cannot send on the EVM lane, so the payer pays with a native `MsgSend` signed hybrid.
- `pqcSign` is deterministic by default (`{ hedged: true }` selects randomized signing). The stale-signature proof signs against the live revision just before the revocation, so it shows the revocation alone invalidated an otherwise valid endorsement.
- diana's RPC nodes cap `eth_getLogs` at 10,000 blocks.

## What AI drafted, and how it was checked

| Work | Drafted by | Checked by |
|---|---|---|
| `PayeeRegistry.sol` | Implementation pair, to the developer's design | 31 Foundry tests; a live check that a real ML-DSA-87 signature passes `pqcVerify` and fails with one byte flipped; 13 mined transactions; adversarial review |
| Solidity bech32 encoder and UTC date formatter | Implementation pair | Reference bech32 vectors; leap-year and month-end cases; independent differential checks by Neon |
| `prove.ts`, `reverify.ts` | Implementation pair | `reverify.ts` re-derives every revert reason from the chain: 16 of 16 checks |
| The app (five pages) | Implementation pair, to the developer's design brief | The developer's own testing of the live site; browser runs at desktop and phone widths; every verdict checked against chain state |
| README, this file | Implementation pair, edited by the developer | Every number and line reference checked against the code and the chain; reviewed by Neon |

## Safeguards

- Keys never entered the repository or an AI tool's output. Development keys live outside the repository. The full git history was swept for them, by value, before the first push and again before the repository went public.
- AI tools could not approve wallet prompts. The developer signed the QoreX payment.
- A claim that could not be re-checked was not published.

## Verify it yourself

```sh
cd contracts && forge test          # 31 tests
cd contracts && npm run reverify    # 16 checks against diana, no keys
cd app && npm run build
```
