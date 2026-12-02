# Placard app

Vite + React, from `create-qorechain-dapp` 0.14.0 (fullstack-web template).

- **Pay:** scan or paste a code. Bare addresses and codes naming any registry but the pinned one are
  refused before any lookup. The endorsement is read on chain; payment is a native `MsgSend` that
  QoreX signs with secp256k1 and ML-DSA-87, then read back from the chain.
- **Print a code:** the QR for a terminal, with its live endorsement.
- **Judges:** every mined proof, its status re-read from diana on load.

```sh
npm install && npm run dev      # http://localhost:5173
```

It talks to diana's public endpoints directly; no proxy, no keys.
