# Placard app

Vite + React, from `create-qorechain-dapp` 0.14.0 (fullstack-web template). Five pages, on hash routes so any
static host serves them:

- **Overview (`#/`):** the attack and the fix, with the signed text walked through line by line.
- **Verify & pay (`#/pay`):** scan or paste a code. Bare addresses, and codes naming any registry but the pinned
  one, are refused before any lookup. The endorsement is read on chain and checked again right before payment.
  Payment is a native `MsgSend` that QoreX signs with secp256k1 and ML-DSA-87, then read back from the chain.
  `#/pay?code=…` opens with a code already checked.
- **Registry (`#/registry`):** every terminal's standing and the Endorsed and Revoked history, read from pinned
  transaction receipts plus a scan of recent blocks (diana caps log queries at 10,000 blocks).
- **Print a code (`#/print`):** the QR sticker for a terminal, with its live endorsement.
- **Proof (`#/proof`):** every mined transaction re-checked from diana, both keys' status, and the forgery lab.

```sh
npm install && npm run dev      # http://localhost:5173
```

It talks to diana's public endpoints directly: no proxy, no keys.
